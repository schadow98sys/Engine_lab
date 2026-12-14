import type { EngineDefinition } from '../../data/engines/types';
import { AMB, AFR_STOICH_DIESEL, AFR_STOICH_PETROL, LHV_DIESEL, LHV_PETROL, R_AIR } from '../constants';
import { CombustionPlan, ignitionDelayMs } from './combustion';
import { degPerMs as degPerMsOf } from './injection';
import type { CrankGeometry } from './geometry';

/** Inputs a cylinder needs from the rest of the engine for one step. */
export interface CylinderContext {
  rpm: number;
  /** intake manifold pressure (Pa) / temperature (K) */
  pIm: number;
  tIm: number;
  /** exhaust manifold pressure (Pa) */
  pEm: number;
  ve: number;
  /** delivered fuel mg/stroke, commanded quantity (for pressure), SOI in ° BTDC, sampled at IVC */
  mg: number;
  mgCommand: number;
  soiBtdc: number;
  /** pilot separation in °CA, 0 = no pilot */
  pilotSepDeg: number;
  /** EGR mass fraction 0..0.5 */
  egr: number;
  /** injection pressure the injector sees (bar), from the ECU (PD/VP pump model or CR rail) */
  injPressureBar: number;
  wallTempK: number;
  /** below this compression temperature the fuel does not ignite */
  misfireTempK: number;
  /** -1..1 random number for cycle-to-cycle variation */
  noise: number;
  // --- petrol (Phase 4b) ---
  /** spark advance from the ECU (° BTDC), before the per-cylinder knock retard */
  ignBtdc: number;
  /** knock control retard per cylinder (°) */
  knockRetard: Float64Array;
  /** fuel octane (ROZ) */
  ron: number;
  /** coil had enough dwell for a spark */
  sparkOk: boolean;
}

/** Result of one completed combustion cycle, reported at exhaust valve opening. */
export interface CycleReport {
  cylinder: number;
  pEvoBar: number;
  pMaxBar: number;
  /** max pressure rise rate caused by combustion (bar/°) – drives diesel knock noise */
  combustionRateMax: number;
  mg: number;
  lambda: number;
  misfire: boolean;
  /** gas temperature entering the exhaust manifold (K) */
  tExhK: number;
  injPressureBar: number;
  egr: number;
  /** petrol: knock intensity of this cycle (0 = none, ~0.1 light, >0.5 heavy) */
  knock: number;
  /** petrol: fuel energy share still unburnt when the exhaust valve opens (late timing → pops) */
  afterburn: number;
  /** petrol: spark advance actually used (° BTDC) */
  ignBtdc: number;
}

const PSI_TDC_OFFSET = 720; // helper for wrap

function gammaOf(tK: number): number {
  const g = 1.392 - 8.13e-5 * tK;
  return g < 1.26 ? 1.26 : g > 1.39 ? 1.39 : g;
}

/**
 * One cylinder of a 4-stroke engine, single-zone thermodynamics during the closed
 * part of the cycle (IVC → EVO), relaxation towards manifold pressures while the
 * valves are open. Local angle φ: 0 = firing TDC. Cycle angle ψ: 0 = IVC.
 */
export class Cylinder {
  readonly index: number;
  /** crank angle of this cylinder's firing TDC within the 720° cycle */
  readonly tdcOffset: number;
  private readonly geo: CrankGeometry;
  private readonly def: EngineDefinition;
  private readonly ivc: number;
  private readonly evoPsi: number;
  private readonly tdcPsi: number;
  private readonly exhaustStrokeEndPhi: number;
  /** fixed per-cylinder fuel trim (injector tolerance) */
  private readonly trim: number;
  private readonly petrol: boolean;
  private readonly afrStoich: number;
  private readonly lhv: number;
  /** knock (Livengood-Wu integral) state of the current cycle */
  private knockInt = 0;
  private knockI = 0;
  private pIvc = AMB.p;
  private tIvc = 300;
  /** petrol: exhaust port heat loss factor and the trapped mass where it reaches the full-load value */
  private portLoss = 0.87;
  private mPortRef = 1e-3;
  private ignUsed = 0;

  p = AMB.p;
  t = 300;
  m = 0;
  closed = false;
  readonly plan = new CombustionPlan();
  private qPrev = 0;
  private mAir = 0;
  private mFuel = 0;
  private pMax = 0;
  private rateMax = 0;
  private injPressure = 0;
  /** EGR fraction of the current cycle (slows the combustion down) */
  private egr = 0;
  /** damage model: fraction of trapped mass lost per cycle (leak), extra clearance volume (m³), burning fraction */
  leak = 0;
  extraVolume = 0;
  burn = 1;
  private leakPerDeg = 0;
  /** last finished cycle (valid if hasReport) */
  readonly report: CycleReport;
  hasReport = false;

  constructor(def: EngineDefinition, geo: CrankGeometry, index: number, tdcOffset: number, trim: number) {
    this.def = def;
    this.geo = geo;
    this.index = index;
    this.tdcOffset = tdcOffset;
    this.trim = trim;
    this.petrol = def.fuel === 'petrol';
    this.afrStoich = this.petrol ? AFR_STOICH_PETROL : AFR_STOICH_DIESEL;
    this.lhv = this.petrol ? LHV_PETROL : LHV_DIESEL;
    this.mPortRef = geo.displacement * 2.0;
    this.ivc = def.valveTiming.ivc;
    this.tdcPsi = PSI_TDC_OFFSET - this.ivc;
    this.evoPsi = this.tdcPsi + def.valveTiming.evo;
    this.exhaustStrokeEndPhi = 360;
    this.report = {
      cylinder: index, pEvoBar: 1, pMaxBar: 1, combustionRateMax: 0, mg: 0, lambda: 99,
      misfire: false, tExhK: 300, injPressureBar: 0, egr: 0, knock: 0, afterburn: 0, ignBtdc: 0,
    };
  }

  /** ψ (deg after IVC) from local φ */
  psiOf(phi: number): number {
    let s = phi - this.ivc;
    if (s < 0) s += 720;
    return s;
  }

  phiOf(psi: number): number {
    let f = psi + this.ivc;
    if (f >= 720) f -= 720;
    return f;
  }

  localPhi(crankDeg: number): number {
    let f = crankDeg - this.tdcOffset;
    f %= 720;
    if (f < 0) f += 720;
    return f;
  }

  /**
   * Advance from crank angle a to b (degrees, b may be > 720 by wrap handled by caller
   * through local angles). dtSec is the real time of this step.
   */
  step(phiOld: number, phiNew: number, dtSec: number, ctx: CylinderContext): void {
    const psiOld = this.psiOf(phiOld);
    const psiNew = this.psiOf(phiNew);
    let span = phiNew - phiOld;
    if (span < 0) span += 720;
    const dtPerDeg = span > 1e-9 ? dtSec / span : 0;
    let from = psiOld;
    if (psiNew < psiOld) {
      // passed IVC: start a new closed cycle
      this.startCycle(ctx);
      from = 0;
    }
    if (this.closed) {
      const to = psiNew < this.evoPsi ? psiNew : this.evoPsi;
      if (to > from) this.integrateClosed(from, to, (to - from) * dtPerDeg, ctx);
      if (psiNew < this.evoPsi) return;
      this.exhaustValveOpens(ctx);
      from = this.evoPsi;
    }
    if (psiNew > from) this.relaxOpen(from, psiNew, ctx);
  }

  private startCycle(ctx: CylinderContext): void {
    const geo = this.geo;
    const def = this.def;
    const vd = geo.displacement;
    // EGR: recirculated exhaust (after the cooler, ~120 °C) replaces part of the fresh air
    const egr = ctx.egr;
    this.egr = egr;
    const tCharge = ctx.tIm * (1 - egr) + 400 * egr;
    const mCharge = (ctx.ve * ctx.pIm * vd) / (R_AIR * tCharge);
    this.mAir = mCharge * (1 - egr);
    // residual gas: grows with the pressure ratio exhaust/intake (throttled petrol: up to ~20 %)
    const xr = this.petrol
      ? Math.min(0.22, Math.max(0.03, 0.045 * (ctx.pEm / ctx.pIm)))
      : Math.min(0.08, Math.max(0.02, 0.03 * (ctx.pEm / ctx.pIm)));
    const mRes = mCharge * xr;
    this.m = mCharge + mRes;
    this.t = (mCharge * tCharge + mRes * 800) / this.m + 15;
    const v = geo.volume(this.ivc) + this.extraVolume;
    this.p = (this.m * R_AIR * this.t) / v;
    // leak spread over the closed part of the cycle (~IVC → EVO)
    this.leakPerDeg = this.leak > 0 ? -Math.log(1 - this.leak) / Math.max(60, this.evoPsi) : 0;
    this.closed = true;
    this.qPrev = 0;
    this.pMax = this.p;
    this.rateMax = 0;

    const plan = this.plan;
    plan.reset();
    const mgInj = Math.max(0, ctx.mg * this.trim * (1 + 0.012 * ctx.noise));
    this.mFuel = mgInj * 1e-6;
    // holed piston: the fuel is injected but hardly burns (it leaves as smoke)
    const mg = mgInj * this.burn;
    this.knockInt = 0;
    this.knockI = 0;
    this.pIvc = this.p;
    this.tIvc = this.t;
    if (mg <= 0.05) return;
    if (this.petrol) {
      this.startPetrol(ctx, mg, xr);
      return;
    }

    const inj = def.injection;
    const lambda = this.mAir / (AFR_STOICH_DIESEL * this.mFuel);
    // combustion efficiency drops when rich (smoke) – unburnt fuel leaves as soot
    const eta = lambda >= 1.4 ? 0.985 : lambda >= 1.0 ? 0.985 - (1.4 - lambda) * 0.25 : Math.max(0.45, 0.885 - (1 - lambda) * 0.9);
    const usePilot = inj.pilotMg > 0 && ctx.pilotSepDeg > 0.2 && ctx.rpm < inj.pilotMaxRpm && mg > inj.pilotMg + 0.5;
    const pilotMg = usePilot ? inj.pilotMg : 0;
    const mainMg = mg - pilotMg;
    const pInj = ctx.injPressureBar > 50 ? ctx.injPressureBar : 50;
    this.injPressure = pInj;
    const rate = inj.flowCoeff * Math.sqrt(pInj); // mg per ms
    const degPerMs = degPerMsOf(ctx.rpm);
    const slow = 1 + 1.0 * egr;
    plan.active = true;
    plan.qPilot = pilotMg * 1e-6 * LHV_DIESEL * eta;
    plan.qMain = mainMg * 1e-6 * LHV_DIESEL * eta;
    plan.soiMain = this.tdcPsi - ctx.soiBtdc;
    plan.soiPilot = usePilot ? plan.soiMain - ctx.pilotSepDeg : -1;
    plan.injDurationDeg = (mainMg / rate) * degPerMs;
    plan.pilotDuration = Math.max(5, 0.5 * degPerMs);
    plan.premixDuration = Math.max(5, 0.6 * degPerMs) * slow;
    plan.diffusionDuration = (plan.injDurationDeg + 2.2 * degPerMs + 10) * (1 + 0.8 * egr);
  }

  /**
   * Spark-ignition cycle: premixed charge, spark at ign° BTDC, Wiebe burn whose duration depends on
   * speed (turbulence), density, mixture and residual gas. No ignition delay chemistry like the diesel.
   */
  private startPetrol(ctx: CylinderContext, mg: number, xr: number): void {
    const ps = this.def.petrol!;
    const plan = this.plan;
    const mFuel = mg * 1e-6;
    const lambda = this.mAir / (AFR_STOICH_PETROL * mFuel);
    // rich: not enough oxygen, part of the fuel only reaches CO (≈ 30 % of its heating value)
    const eta = lambda >= 1 ? 0.975 : 0.975 * (lambda + 0.3 * (1 - lambda));
    const lean = lambda > 1.3 ? (lambda - 1.3) / 0.35 : 0;
    // misfire: no spark, mixture outside the flammability limits, ragged lean burn
    if (!ctx.sparkOk || lambda < 0.5 || lambda > 1.65 || (lean > 0 && ctx.noise > 1 - lean)) {
      plan.active = true;
      plan.misfire = true;
      return;
    }
    const ign = ctx.ignBtdc - ctx.knockRetard[this.index];
    this.ignUsed = ign;
    const rpm = ctx.rpm < 600 ? 600 : ctx.rpm;
    const dl = lambda - 0.92;
    const coldC = 60 - (ctx.wallTempK - 273.15 - 110);
    let dur = ps.burnDeg * Math.pow(rpm / 2000, 0.15) * Math.pow(Math.max(0.2, this.pIvc / 1e5), -0.12) *
      (1 + 2.2 * dl * dl) * (1 + 1.5 * Math.max(0, xr - 0.05)) * (1 + 0.004 * Math.max(0, coldC));
    // spark after TDC: the flame grows into an expanding, cooling charge and slows down a lot →
    // a big part still burns when the exhaust valve opens (hot EGT, pops in the exhaust)
    if (ign < 0) dur *= 1 + 0.04 * Math.pow(-ign, 1.3);
    dur *= 1 + 0.08 * ctx.noise;
    plan.active = true;
    plan.spark = true;
    plan.qPilot = 0;
    plan.qMain = mFuel * this.lhv * eta;
    plan.soiMain = this.tdcPsi - ign;
    plan.soiPilot = -1;
    plan.injDurationDeg = 0;
    plan.premixFraction = 1;
    plan.premixDuration = dur;
    plan.diffusionDuration = dur;
  }

  private ignite(isPilot: boolean, ctx: CylinderContext): void {
    const plan = this.plan;
    if (plan.spark) {
      // flame kernel: ~0.25 ms + a few degrees before the burn is measurable
      plan.socMain = plan.soiMain + 3 + 0.25 * degPerMsOf(ctx.rpm);
      plan.premixFraction = 1;
      return;
    }
    const pBar = this.p / 1e5;
    // Only the main injection decides about a misfire; a pilot into cold air simply ignites late.
    if (!isPilot && this.t < ctx.misfireTempK) {
      plan.misfire = true;
      return;
    }
    const degPerMs = degPerMsOf(ctx.rpm);
    // less oxygen with EGR → longer ignition delay
    let tauMs = ignitionDelayMs(pBar, this.t) * (1 + 1.2 * this.egr);
    if (isPilot) {
      plan.socPilot = plan.soiPilot + tauMs * degPerMs;
    } else {
      const pilotBurning = plan.socPilot >= 0;
      if (pilotBurning) tauMs *= 0.5;
      const tauDeg = tauMs * degPerMs;
      plan.socMain = plan.soiMain + tauDeg;
      const frac = Math.min(1, tauDeg / Math.max(0.5, plan.injDurationDeg));
      let b = 0.85 * frac;
      // two pilot injections (common rail) pre-heat more evenly → even less premixed burn
      if (pilotBurning) b *= (this.def.injection.pilots ?? 1) >= 2 ? 0.45 : 0.6;
      plan.premixFraction = b < 0.08 ? 0.08 : b > 0.75 ? 0.75 : b;
    }
  }

  private integrateClosed(a: number, b: number, dt: number, ctx: CylinderContext): void {
    const plan = this.plan;
    if (plan.active && !plan.misfire) {
      if (plan.soiPilot >= 0 && plan.socPilot < 0 && a <= plan.soiPilot && b > plan.soiPilot) this.ignite(true, ctx);
      if (plan.socMain < 0 && a <= plan.soiMain && b > plan.soiMain) this.ignite(false, ctx);
    }
    const geo = this.geo;
    const v0 = geo.volume(this.phiOf(a)) + this.extraVolume;
    const v1 = geo.volume(this.phiOf(b)) + this.extraVolume;
    const q = plan.released(b);
    const dQ = q - this.qPrev;
    this.qPrev = q;
    // Woschni-style wall heat transfer
    const sp = 2 * geo.stroke * (ctx.rpm / 60);
    const w = 2.28 * sp + (dQ > 0 ? 3 : 0);
    const h = 3.26 * Math.pow(geo.bore, -0.2) * Math.pow(this.p / 1000, 0.8) * Math.pow(this.t, -0.55) * Math.pow(Math.max(0.1, w), 0.8);
    const qWall = h * geo.wallArea(this.phiOf(b)) * (this.t - ctx.wallTempK) * dt;
    const g = gammaOf(this.t);
    let p = this.p + ((g - 1) * (dQ - qWall) - g * this.p * (v1 - v0)) / v1;
    // numerical guard rails (no damage model yet): the solver must never run away
    if (p < 1000) p = 1000;
    if (p > 400e5) p = 400e5;
    this.p = p;
    let t = (p * v1) / (this.m * R_AIR);
    if (t > 3500) {
      t = 3500;
      this.p = (this.m * R_AIR * t) / v1;
    }
    this.t = t;
    if (plan.spark && plan.knockPsi < 0 && plan.socMain >= 0) this.knockStep(b, dt, ctx);
    if (this.leakPerDeg > 0 && this.p > ctx.pIm) {
      // blow-by / gasket leak: mass escapes, temperature stays → pressure drops with it
      const f = Math.exp(-this.leakPerDeg * (b - a));
      this.m *= f;
      this.p *= f;
    }
    if (this.p > this.pMax) this.pMax = this.p;
    const dpsi = b - a;
    if (dpsi > 1e-6 && dQ > 0) {
      const rate = ((g - 1) * dQ) / (v1 * dpsi) / 1e5;
      if (rate > this.rateMax) this.rateMax = rate;
    }
  }

  /**
   * End-gas autoignition (Livengood-Wu integral with the Douaud-Eyzat delay): the unburnt mixture
   * is compressed by the piston and the flame. If it self-ignites before the flame arrives, the rest
   * burns at once → pressure spike + ringing = knock. Intensity grows with the unburnt share and pressure.
   */
  private knockStep(psi: number, dt: number, ctx: CylinderContext): void {
    const xb = this.plan.burnt(psi);
    if (xb > 0.97) return;
    const pAtm = this.p / 101325;
    const tu = this.tIvc * Math.pow(this.p / this.pIvc, 0.26);
    const tauS = 0.01768 * Math.pow(ctx.ron / 100, 3.402) * Math.pow(pAtm, -1.7) * Math.exp(3800 / tu) * this.def.petrol!.knockFactor;
    this.knockInt += dt / tauS;
    if (this.knockInt >= 1 && xb > 0.02) {
      this.plan.knockPsi = psi;
      this.knockI = (1 - xb) * (this.p / 1e5) / 40;
    }
  }

  private exhaustValveOpens(ctx: CylinderContext): void {
    this.closed = false;
    const plan = this.plan;
    const g = gammaOf(this.t);
    const pr = Math.min(1, ctx.pEm / this.p);
    // petrol: the hot blowdown mixes with the cooler displaced gas earlier (calibrated to ~950 °C at full load)
    // petrol: the exhaust port takes relatively more heat at small gas flows (part load)
    if (this.petrol) this.portLoss = 0.5 + 0.37 * Math.pow(Math.min(1, this.m / this.mPortRef), 0.8);
    let tExh = this.t * Math.pow(pr, (g - 1) / g) * (this.petrol ? this.portLoss : 1.12);
    const r = this.report;
    let afterburn = 0;
    if (this.petrol && plan.active && !plan.misfire && plan.socMain >= 0) {
      afterburn = 1 - plan.burnt(this.evoPsi);
      // what still burns in the manifold heats the exhaust (late timing = hot EGT, pops)
      if (afterburn > 0) tExh += (afterburn * plan.qMain * 0.6) / (this.m * 1150);
    }
    // overrun/motoring: expanded cold air is warmed back up by the port and manifold walls
    if (tExh < ctx.wallTempK) tExh = ctx.wallTempK;
    r.knock = this.knockI;
    r.afterburn = afterburn;
    r.ignBtdc = this.ignUsed;
    r.egr = this.egr;
    r.pEvoBar = this.p / 1e5;
    r.pMaxBar = this.pMax / 1e5;
    r.combustionRateMax = this.rateMax;
    r.mg = this.mFuel * 1e6;
    r.lambda = this.mFuel > 0 ? this.mAir / (this.afrStoich * this.mFuel) : 99;
    r.misfire = plan.misfire || (plan.active && plan.socMain < 0);
    r.tExhK = tExh;
    r.injPressureBar = plan.active ? this.injPressure : 0;
    this.hasReport = true;
  }

  private relaxOpen(a: number, b: number, ctx: CylinderContext): void {
    const phi = this.phiOf(b);
    const exhaustStroke = phi >= this.def.valveTiming.evo && phi < this.exhaustStrokeEndPhi;
    const target = exhaustStroke ? ctx.pEm : ctx.pIm * 0.98;
    const tau = exhaustStroke ? 20 : 12;
    this.p += (target - this.p) * (1 - Math.exp(-(b - a) / tau));
  }

  /** gas torque contribution at local angle φ (N·m) */
  torque(phi: number): number {
    return (this.p - AMB.p) * this.geo.pistonArea * this.geo.leverArm(phi);
  }
}
