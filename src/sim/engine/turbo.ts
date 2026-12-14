import type { EngineDefinition, TurboSpec } from '../../data/engines/types';
import { AMB, CP_AIR, CP_EXH, R_AIR } from '../constants';

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * Charging system: VTG turbocharger + intercooler + manifolds (0D, quasi-steady with lags).
 * Optional (Phase 4a, 4.0 TDI):
 *  - second VTG charger in register (sequential) arrangement. `registerCmd` 0…1 opens first the
 *    exhaust valve (pre-spin of the second shaft), above 0.4 also the compressor valve.
 *  - electric compressor (48 V) in series before the turbos, `eBoostCmd` 0…1 = motor power share.
 * Shaft dynamics are integrated as kinetic energy to stay robust at zero speed.
 * Without turbo2/eBooster the maths is exactly the single-turbo model of phases 1–3b.
 */
export class TurboSystem {
  private readonly def: TurboSpec;
  private readonly def2: TurboSpec | null;
  private readonly eDef: EngineDefinition['eBooster'] | null;
  private readonly flowRef: number;
  private readonly pemLimitPa: number;
  /** naturally aspirated (Builder): air filter + intake losses only, exhaust back-pressure from the pipes */
  private readonly na: boolean;
  /** shaft kinetic energy (J) */
  private energy = 0;
  private energy2 = 0;
  private energyE = 0;
  rpm = 0;
  /** second (register) turbo shaft rpm, 0 without */
  rpm2 = 0;
  /** electric compressor rpm and actual motor power share (0…1), 0 without */
  eRpm = 0;
  ePowerRel = 0;
  /** commands from the ECU (smoothed here, valves/motor have inertia) */
  registerCmd = 0;
  eBoostCmd = 0;
  /** smoothed register valve position 0…1 */
  register = 0;
  /** intake manifold (after intercooler) pressure Pa, temperature K */
  pIm = AMB.p;
  tIm = AMB.t + 5;
  /** exhaust manifold pressure Pa, gas temperature K */
  pEm = AMB.p;
  tEm = AMB.t;
  /** 0 = vanes closed (max boost), 1 = open */
  vtg = 0.6;
  private vtgI = 0;
  /** filtered boost rise rate (bar/s) for the D part of the VTG controller */
  private dBoost = 0;
  private pImPrev = AMB.p;
  compressorPr = 1;
  turbinePower = 0;
  compressorPower = 0;
  massFlowAir = 0;
  boostTargetPa = AMB.p;
  // --- petrol (Phase 4b): throttle between charge pipe and manifold, blow-off valve ---
  private readonly thr: { areaMax: number; volume: number; bov: boolean } | null;
  /** throttle opening 0…1 (from the ECU) */
  throttle = 1;
  /** charge pressure before the throttle (Pa); diesels: = pIm */
  pCh = AMB.p;
  /** air through the throttle (kg/s) */
  throttleFlow = 0;
  /** blow-off valve opening 0…1 and the air it dumps (kg/s) – the "pssh" */
  bovOpen = 0;
  bovFlow = 0;
  /** damage model: turbine/compressor efficiency factor and bearing friction factor */
  damageEff = 1;
  damageFriction = 1;
  /** PI part of the VTG position (what the controller adds to the pre-control) */
  get vtgTrim(): number {
    return this.vtgI;
  }

  constructor(def: EngineDefinition) {
    this.def = def.turbo;
    this.def2 = def.turbo2 ?? null;
    this.eDef = def.eBooster ?? null;
    this.flowRef = def.turbo.flowRef ?? 0.13;
    this.pemLimitPa = (def.turbo.pemLimitBar ?? 3.0) * 1e5;
    this.na = def.aspiration === 'na';
    const ps = def.petrol;
    this.thr = ps ? { areaMax: (Math.PI / 4) * ps.throttleDiameter * ps.throttleDiameter, volume: ps.manifoldVolume, bov: ps.bov } : null;
  }

  reset(tAmbient: number): void {
    this.energy = 0;
    this.energy2 = 0;
    this.energyE = 0;
    this.rpm = 0;
    this.rpm2 = 0;
    this.eRpm = 0;
    this.ePowerRel = 0;
    this.register = 0;
    this.pIm = AMB.p;
    this.pCh = AMB.p;
    this.throttleFlow = 0;
    this.bovOpen = 0;
    this.bovFlow = 0;
    this.tIm = tAmbient;
    this.pEm = AMB.p;
    this.tEm = tAmbient;
    this.vtg = 0.6;
    this.vtgI = 0;
    this.dBoost = 0;
    this.pImPrev = AMB.p;
  }

  /**
   * @param mAir engine air mass flow kg/s
   * @param mFuel fuel mass flow kg/s
   * @param tExhIn gas temperature leaving the cylinders (K)
   * @param boostTargetBarAbs ECU boost target
   * @param vtgPilot ECU pre-control position (0 closed … 1 open) from the VTG map
   */
  step(dt: number, mAir: number, mFuel: number, tExhIn: number, boostTargetBarAbs: number, tAmbient: number, vtgPilot: number): void {
    const d = this.def;
    const d2 = this.def2;
    const fr = this.flowRef;
    this.massFlowAir = mAir;

    // --- electric compressor (series, before the turbos; bypass valve open when off) ---
    if (this.na) {
      this.stepNa(dt, mAir, mFuel, tExhIn, tAmbient);
      return;
    }
    let prE = 1;
    let tIn = tAmbient;
    const e = this.eDef;
    if (e) {
      const cmd = clamp01(this.eBoostCmd);
      // motor current ramps in ~30 ms
      this.ePowerRel += (cmd - this.ePowerRel) * Math.min(1, dt / 0.03);
      const omE = (this.eRpm * Math.PI) / 30;
      let pCompE = 0;
      if (this.ePowerRel > 0.05) {
        const nE = this.eRpm / e.refRpm;
        prE = 1 + e.prCoeff * nE * nE;
        const prExpE = Math.pow(prE, 0.2857) - 1;
        pCompE = (mAir * CP_AIR * tAmbient * prExpE) / e.efficiency;
        tIn = tAmbient * (1 + prExpE / e.efficiency);
      }
      const omMax = (e.maxRpm * Math.PI) / 30;
      const fricE = (0.08 * e.powerW) / (omMax * omMax);
      // motor power falls off above max speed (speed controller)
      const pMotor = this.ePowerRel * e.powerW * 0.9 * (this.eRpm > e.maxRpm ? 0 : 1);
      this.energyE += (pMotor - pCompE - fricE * omE * omE) * dt;
      if (this.energyE < 0) this.energyE = 0;
      this.eRpm = (Math.sqrt((2 * this.energyE) / e.inertia) * 30) / Math.PI;
    }

    // --- register valve (second turbo) ---
    let regT = 0; // turbine side
    let regC = 0; // compressor side
    if (d2) {
      this.register += (clamp01(this.registerCmd) - this.register) * Math.min(1, dt / 0.15);
      regT = this.register;
      regC = clamp01((this.register - 0.4) / 0.6);
    }

    // --- compressor(s) ---
    const nRel = this.rpm / d.refRpm;
    const pr1 = 1 + d.prCoeff * nRel * nRel;
    let prT = pr1;
    let pr2 = 1;
    if (d2) {
      const n2 = this.rpm2 / d2.refRpm;
      pr2 = 1 + d2.prCoeff * n2 * n2;
      // parallel compressors behind check valves: the weaker one is limited by the stronger
      prT = pr1 * (1 - 0.5 * regC) + pr2 * 0.5 * regC;
    }
    const pr = prT * prE;
    this.compressorPr = pr;
    const icLoss = 0.035e5 * Math.min(1, (mAir / fr) ** 2);
    const pBoost = Math.max(AMB.p * 0.97, AMB.p * pr - icLoss - 0.01e5 * (mAir / fr));
    let mComp = mAir;
    const th = this.thr;
    if (th) {
      // --- petrol: charge pipe → throttle (compressible orifice) → manifold (filling/emptying) ---
      if (th.bov) {
        const dp = this.pCh - this.pIm;
        // diverter valve: manifold vacuum opens it when the throttle shuts on boost
        if (dp > 0.3e5 && this.throttle < 0.6) this.bovOpen += (1 - this.bovOpen) * Math.min(1, dt / 0.012);
        else if (dp < 0.08e5 || this.throttle > 0.7) this.bovOpen += (0 - this.bovOpen) * Math.min(1, dt / 0.04);
      }
      const chTarget = AMB.p + (pBoost - AMB.p) * (1 - 0.85 * this.bovOpen);
      this.bovFlow = this.bovOpen * 0.0009 * Math.sqrt(Math.max(0, this.pCh - AMB.p));
      this.pCh += (chTarget - this.pCh) * Math.min(1, dt / 0.04);
      const thrOpen = clamp01(this.throttle);
      const area = th.areaMax * (1 - Math.cos((thrOpen * Math.PI) / 2)) + 2.5e-6;
      const up = this.pCh >= this.pIm ? this.pCh : this.pIm;
      const dn = this.pCh >= this.pIm ? this.pIm : this.pCh;
      const prT = dn / up;
      const psi = prT < 0.528 ? 0.6847 : Math.sqrt(7 * (Math.pow(prT, 1.4286) - Math.pow(prT, 1.7143)));
      const mThr = ((0.82 * area * up) / Math.sqrt(R_AIR * this.tIm)) * psi * (this.pCh >= this.pIm ? 1 : -1);
      this.throttleFlow = mThr;
      this.pIm += ((R_AIR * this.tIm) / th.volume) * (mThr - mAir) * dt;
      if (this.pIm < 0.08e5) this.pIm = 0.08e5;
      mComp = Math.max(0, mThr) + this.bovFlow;
    } else {
      this.pIm += (pBoost - this.pIm) * Math.min(1, dt / 0.05);
      this.pCh = this.pIm;
    }
    const dmg = this.damageEff < 1 ? 0.5 + 0.5 * this.damageEff : 1;
    const effC = d.compressorEff * dmg;
    const prExp1 = Math.pow(pr1, 0.2857) - 1;
    const share1 = 1 - 0.5 * regC;
    let tComp = tIn * (1 + prExp1 / effC);
    let pComp1 = (share1 * mComp * CP_AIR * tIn * prExp1) / effC;
    let pComp2 = 0;
    if (d2) {
      const effC2 = d2.compressorEff * dmg;
      const prExp2 = Math.pow(pr2, 0.2857) - 1;
      pComp2 = (0.5 * regC * mAir * CP_AIR * tIn * prExp2) / effC2;
      // pre-spin (compressor valve still closed): the second compressor blows through its
      // recirculation valve; that flow rises with its speed and keeps the shaft from running away
      if (regC < 1) {
        const mRec = 0.25 * fr * (this.rpm2 / d2.refRpm) * (1 - regC);
        pComp2 += (mRec * CP_AIR * tIn * prExp2) / effC2;
      }
      tComp = tComp * share1 + tIn * (1 + prExp2 / effC2) * (1 - share1);
    }
    const tIat = tComp - d.intercoolerEff * (tComp - tAmbient);
    this.tIm += (tIat - this.tIm) * Math.min(1, dt / 2.0);
    this.compressorPower = pComp1 + pComp2;

    // --- exhaust manifold + turbine(s) (nozzle equation) ---
    const mExh = mAir + mFuel;
    this.tEm += (tExhIn - this.tEm) * Math.min(1, dt / 0.05);
    // VTG: one variable nozzle. Wastegate: fixed turbine + bypass that carries no turbine work.
    const area1 = d.areaClosed + (d.areaOpen - d.areaClosed) * this.vtg;
    const area2 = d2 ? regT * (d2.areaClosed + (d2.areaOpen - d2.areaClosed) * this.vtg) : 0;
    const area = area1 + area2;
    const turbArea1 = d.wastegate ? d.areaClosed : area1;
    const pOut = AMB.p + 0.12e5 * Math.min(1.5, (mExh / fr) ** 2);
    const k = (mExh * Math.sqrt(R_AIR * this.tEm)) / area;
    const pEmTarget = Math.sqrt(pOut * pOut + k * k);
    this.pEm += (pEmTarget - this.pEm) * Math.min(1, dt / 0.02);
    const prTurb = pOut / this.pEm;
    const expansion = 1 - Math.pow(prTurb, 0.248);
    const f1 = turbArea1 / area;
    const etaT = d.turbineEffPeak * (0.75 + 0.25 * Math.min(1, this.rpm / (d.maxRpm * 0.372))) * this.damageEff;
    const pTurb1 = f1 * mExh * CP_EXH * this.tEm * etaT * expansion;
    let pTurb2 = 0;
    if (d2) {
      const etaT2 = d2.turbineEffPeak * (0.75 + 0.25 * Math.min(1, this.rpm2 / (d2.maxRpm * 0.372))) * this.damageEff;
      pTurb2 = (area2 / area) * mExh * CP_EXH * this.tEm * etaT2 * expansion;
    }
    this.turbinePower = pTurb1 + pTurb2;

    // --- shaft(s) ---
    const omega = (this.rpm * Math.PI) / 30;
    this.energy += (pTurb1 - pComp1 - d.friction * this.damageFriction * omega * omega) * dt;
    if (this.energy < 0) this.energy = 0;
    const om = Math.sqrt((2 * this.energy) / d.inertia);
    // the shaft CAN overspeed (damage model); numerical cap far above the burst speed
    const cap = d.maxRpm * 1.3;
    this.rpm = Math.min(cap, (om * 30) / Math.PI);
    if (this.rpm >= cap) this.energy = 0.5 * d.inertia * ((cap * Math.PI) / 30) ** 2;
    if (d2) {
      const omega2 = (this.rpm2 * Math.PI) / 30;
      this.energy2 += (pTurb2 - pComp2 - d2.friction * this.damageFriction * omega2 * omega2) * dt;
      if (this.energy2 < 0) this.energy2 = 0;
      const cap2 = d2.maxRpm * 1.3;
      this.rpm2 = Math.min(cap2, (Math.sqrt((2 * this.energy2) / d2.inertia) * 30) / Math.PI);
      if (this.rpm2 >= cap2) this.energy2 = 0.5 * d2.inertia * ((cap2 * Math.PI) / 30) ** 2;
    }

    // --- VTG controller: feed-forward position + PI trim, exhaust back-pressure limit ---
    this.boostTargetPa = boostTargetBarAbs * 1e5;
    // petrol: the boost sensor sits before the throttle (charge pressure)
    const pCtl = this.pCh;
    const errBar = (this.boostTargetPa - pCtl) / 1e5;
    const iOld = this.vtgI;
    this.vtgI += d.vtgKi * errBar * dt;
    if (this.vtgI > 0.3) this.vtgI = 0.3;
    if (this.vtgI < -0.3) this.vtgI = -0.3;
    let vtg = vtgPilot - (d.vtgKp * errBar + this.vtgI);
    // wastegate: no wind-up while it is already shut and the turbo is still spooling
    // (otherwise the boost overshoots far once it gets there)
    if (d.wastegate && vtg < 0 && errBar > 0) {
      this.vtgI = iOld;
      vtg = vtgPilot - (d.vtgKp * errBar + this.vtgI);
    }
    if (d.vtgKd) {
      // D part on the measured boost: opens the vanes while the pressure is still rising fast
      // (big twin-turbo systems store a lot of shaft energy and would overshoot otherwise)
      const rate = dt > 0 ? (pCtl - this.pImPrev) / 1e5 / dt : 0;
      this.dBoost += (rate - this.dBoost) * Math.min(1, dt / 0.03);
      vtg += d.vtgKd * this.dBoost;
    }
    this.pImPrev = pCtl;
    const pemExcess = (this.pEm - this.pemLimitPa) / 1e5;
    if (pemExcess > 0) vtg += pemExcess * 1.5;
    if (pCtl > this.boostTargetPa + 0.25e5) vtg = 1;
    this.vtg += (clamp01(vtg) - this.vtg) * Math.min(1, dt / 0.08);
  }

  /** naturally aspirated: no shaft, no boost control; same throttle/manifold model as the turbo petrol */
  private stepNa(dt: number, mAir: number, mFuel: number, tExhIn: number, tAmbient: number): void {
    const fr = this.flowRef;
    this.compressorPr = 1;
    this.compressorPower = 0;
    this.turbinePower = 0;
    this.rpm = 0;
    this.vtg = 1;
    this.boostTargetPa = AMB.p;
    // air filter + intake tract: ~25 mbar at the nominal flow
    const pIn = AMB.p - 0.025e5 * Math.min(2, (mAir / fr) ** 2);
    // intake air warms up a little in the manifold
    this.tIm += (tAmbient + 6 - this.tIm) * Math.min(1, dt / 2.0);
    const th = this.thr;
    if (th) {
      this.pCh = pIn;
      this.bovOpen = 0;
      this.bovFlow = 0;
      const thrOpen = clamp01(this.throttle);
      const area = th.areaMax * (1 - Math.cos((thrOpen * Math.PI) / 2)) + 2.5e-6;
      const up = this.pCh >= this.pIm ? this.pCh : this.pIm;
      const dn = this.pCh >= this.pIm ? this.pIm : this.pCh;
      const prT = dn / up;
      const psi = prT < 0.528 ? 0.6847 : Math.sqrt(7 * (Math.pow(prT, 1.4286) - Math.pow(prT, 1.7143)));
      const mThr = ((0.82 * area * up) / Math.sqrt(R_AIR * this.tIm)) * psi * (this.pCh >= this.pIm ? 1 : -1);
      this.throttleFlow = mThr;
      this.pIm += ((R_AIR * this.tIm) / th.volume) * (mThr - mAir) * dt;
      if (this.pIm < 0.08e5) this.pIm = 0.08e5;
    } else {
      this.pIm += (pIn - this.pIm) * Math.min(1, dt / 0.03);
      this.pCh = this.pIm;
    }
    this.massFlowAir = mAir;
    // exhaust manifold: only the pipes + silencer push back
    const mExh = mAir + mFuel;
    this.tEm += (tExhIn - this.tEm) * Math.min(1, dt / 0.05);
    const pOut = AMB.p + 0.15e5 * Math.min(1.5, (mExh / fr) ** 2);
    this.pEm += (pOut - this.pEm) * Math.min(1, dt / 0.02);
  }
}
