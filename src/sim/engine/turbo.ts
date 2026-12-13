import type { EngineDefinition } from '../../data/engines/types';
import { CP_AIR, CP_EXH, P_AMB, R_AIR, T_AMB } from '../constants';

/**
 * VTG turbocharger + intercooler + manifolds (0D, quasi-steady with lags).
 * Shaft dynamics are integrated as kinetic energy to stay robust at zero speed.
 */
export class TurboSystem {
  private readonly def: EngineDefinition['turbo'];
  /** shaft kinetic energy (J) */
  private energy = 0;
  rpm = 0;
  /** intake manifold (after intercooler) pressure Pa, temperature K */
  pIm = P_AMB;
  tIm = T_AMB + 5;
  /** exhaust manifold pressure Pa, gas temperature K */
  pEm = P_AMB;
  tEm = T_AMB;
  /** 0 = vanes closed (max boost), 1 = open */
  vtg = 0.6;
  private vtgI = 0;
  compressorPr = 1;
  turbinePower = 0;
  compressorPower = 0;
  massFlowAir = 0;
  boostTargetPa = P_AMB;
  /** PI part of the VTG position (what the controller adds to the pre-control) */
  get vtgTrim(): number {
    return this.vtgI;
  }

  constructor(def: EngineDefinition) {
    this.def = def.turbo;
  }

  reset(tAmbient: number): void {
    this.energy = 0;
    this.rpm = 0;
    this.pIm = P_AMB;
    this.tIm = tAmbient;
    this.pEm = P_AMB;
    this.tEm = tAmbient;
    this.vtg = 0.6;
    this.vtgI = 0;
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
    this.massFlowAir = mAir;
    // --- compressor ---
    const nRel = this.rpm / d.refRpm;
    const pr = 1 + d.prCoeff * nRel * nRel;
    this.compressorPr = pr;
    const icLoss = 0.035e5 * Math.min(1, (mAir / 0.13) ** 2);
    const pBoost = Math.max(P_AMB * 0.97, P_AMB * pr - icLoss - 0.01e5 * (mAir / 0.13));
    this.pIm += (pBoost - this.pIm) * Math.min(1, dt / 0.05);
    const prExp = Math.pow(pr, 0.2857) - 1;
    const tComp = tAmbient * (1 + prExp / d.compressorEff);
    const tIat = tComp - d.intercoolerEff * (tComp - tAmbient);
    this.tIm += (tIat - this.tIm) * Math.min(1, dt / 2.0);
    this.compressorPower = (mAir * CP_AIR * tAmbient * prExp) / d.compressorEff;

    // --- exhaust manifold + turbine (nozzle equation) ---
    const mExh = mAir + mFuel;
    this.tEm += (tExhIn - this.tEm) * Math.min(1, dt / 0.05);
    const area = d.areaClosed + (d.areaOpen - d.areaClosed) * this.vtg;
    const pOut = P_AMB + 0.12e5 * Math.min(1.5, (mExh / 0.13) ** 2);
    const k = (mExh * Math.sqrt(R_AIR * this.tEm)) / area;
    const pEmTarget = Math.sqrt(pOut * pOut + k * k);
    this.pEm += (pEmTarget - this.pEm) * Math.min(1, dt / 0.02);
    const prT = pOut / this.pEm;
    const etaT = d.turbineEffPeak * (0.75 + 0.25 * Math.min(1, this.rpm / 80000));
    this.turbinePower = mExh * CP_EXH * this.tEm * etaT * (1 - Math.pow(prT, 0.248));

    // --- shaft ---
    const omega = (this.rpm * Math.PI) / 30;
    this.energy += (this.turbinePower - this.compressorPower - d.friction * omega * omega) * dt;
    if (this.energy < 0) this.energy = 0;
    const om = Math.sqrt((2 * this.energy) / d.inertia);
    this.rpm = Math.min(d.maxRpm, (om * 30) / Math.PI);
    if (this.rpm >= d.maxRpm) this.energy = 0.5 * d.inertia * ((d.maxRpm * Math.PI) / 30) ** 2;

    // --- VTG controller: feed-forward position + PI trim, exhaust back-pressure limit ---
    this.boostTargetPa = boostTargetBarAbs * 1e5;
    const errBar = (this.boostTargetPa - this.pIm) / 1e5;
    this.vtgI += d.vtgKi * errBar * dt;
    if (this.vtgI > 0.3) this.vtgI = 0.3;
    if (this.vtgI < -0.3) this.vtgI = -0.3;
    let vtg = vtgPilot - (d.vtgKp * errBar + this.vtgI);
    const pemExcess = (this.pEm - 3.0e5) / 1e5;
    if (pemExcess > 0) vtg += pemExcess * 1.5;
    if (this.pIm > this.boostTargetPa + 0.25e5) vtg = 1;
    this.vtg += ((vtg < 0 ? 0 : vtg > 1 ? 1 : vtg) - this.vtg) * Math.min(1, dt / 0.08);
  }
}
