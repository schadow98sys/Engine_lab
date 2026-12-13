import type { EngineDefinition } from '../../data/engines/types';
import { AFR_STOICH_DIESEL, LHV_DIESEL, P_AMB, R_AIR } from '../constants';
import { CombustionPlan, ignitionDelayMs } from './combustion';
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
  /** commanded fuel mg/stroke and SOI in ° BTDC, sampled at IVC */
  mgCommand: number;
  soiBtdc: number;
  wallTempK: number;
  /** below this compression temperature the fuel does not ignite */
  misfireTempK: number;
  /** -1..1 random number for cycle-to-cycle variation */
  noise: number;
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

  p = P_AMB;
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
  /** last finished cycle (valid if hasReport) */
  readonly report: CycleReport;
  hasReport = false;

  constructor(def: EngineDefinition, geo: CrankGeometry, index: number, tdcOffset: number, trim: number) {
    this.def = def;
    this.geo = geo;
    this.index = index;
    this.tdcOffset = tdcOffset;
    this.trim = trim;
    this.ivc = def.valveTiming.ivc;
    this.tdcPsi = PSI_TDC_OFFSET - this.ivc;
    this.evoPsi = this.tdcPsi + def.valveTiming.evo;
    this.exhaustStrokeEndPhi = 360;
    this.report = {
      cylinder: index, pEvoBar: 1, pMaxBar: 1, combustionRateMax: 0, mg: 0, lambda: 99,
      misfire: false, tExhK: 300, injPressureBar: 0,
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
    this.mAir = (ctx.ve * ctx.pIm * vd) / (R_AIR * ctx.tIm);
    const xr = Math.min(0.08, Math.max(0.02, 0.03 * (ctx.pEm / ctx.pIm)));
    const mRes = this.mAir * xr;
    this.m = this.mAir + mRes;
    this.t = (this.mAir * ctx.tIm + mRes * 800) / this.m + 15;
    const v = geo.volume(this.ivc);
    this.p = (this.m * R_AIR * this.t) / v;
    this.closed = true;
    this.qPrev = 0;
    this.pMax = this.p;
    this.rateMax = 0;

    const plan = this.plan;
    plan.reset();
    const mg = Math.max(0, ctx.mgCommand * this.trim * (1 + 0.012 * ctx.noise));
    this.mFuel = mg * 1e-6;
    if (mg <= 0.05) return;

    const inj = def.injection;
    const lambda = this.mAir / (AFR_STOICH_DIESEL * this.mFuel);
    const eta = lambda >= 1.4 ? 0.985 : Math.max(0.8, 0.985 - (1.4 - lambda) * 0.25);
    const usePilot = inj.pilotMg > 0 && ctx.rpm < inj.pilotMaxRpm && mg > inj.pilotMg + 0.5;
    const pilotMg = usePilot ? inj.pilotMg : 0;
    const mainMg = mg - pilotMg;
    const pInj = Math.min(inj.pressureMax, inj.pressureBase + inj.pressurePerRpm * ctx.rpm + inj.pressurePerMg * mg);
    this.injPressure = pInj;
    const rate = inj.flowCoeff * Math.sqrt(pInj); // mg per ms
    const degPerMs = Math.max(0.3, ctx.rpm * 0.006);
    plan.active = true;
    plan.qPilot = pilotMg * 1e-6 * LHV_DIESEL * eta;
    plan.qMain = mainMg * 1e-6 * LHV_DIESEL * eta;
    plan.soiMain = this.tdcPsi - ctx.soiBtdc;
    plan.soiPilot = usePilot ? plan.soiMain - inj.pilotSeparationDeg : -1;
    plan.injDurationDeg = (mainMg / rate) * degPerMs;
    plan.pilotDuration = Math.max(5, 0.5 * degPerMs);
    plan.premixDuration = Math.max(5, 0.6 * degPerMs);
    plan.diffusionDuration = plan.injDurationDeg + 2.2 * degPerMs + 10;
  }

  private ignite(isPilot: boolean, ctx: CylinderContext): void {
    const plan = this.plan;
    const pBar = this.p / 1e5;
    // Only the main injection decides about a misfire; a pilot into cold air simply ignites late.
    if (!isPilot && this.t < ctx.misfireTempK) {
      plan.misfire = true;
      return;
    }
    const degPerMs = Math.max(0.3, ctx.rpm * 0.006);
    let tauMs = ignitionDelayMs(pBar, this.t);
    if (isPilot) {
      plan.socPilot = plan.soiPilot + tauMs * degPerMs;
    } else {
      const pilotBurning = plan.socPilot >= 0;
      if (pilotBurning) tauMs *= 0.5;
      const tauDeg = tauMs * degPerMs;
      plan.socMain = plan.soiMain + tauDeg;
      const frac = Math.min(1, tauDeg / Math.max(0.5, plan.injDurationDeg));
      let b = 0.85 * frac;
      if (pilotBurning) b *= 0.6;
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
    const v0 = geo.volume(this.phiOf(a));
    const v1 = geo.volume(this.phiOf(b));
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
    if (p < 1000) p = 1000;
    this.p = p;
    this.t = (p * v1) / (this.m * R_AIR);
    if (p > this.pMax) this.pMax = p;
    const dpsi = b - a;
    if (dpsi > 1e-6 && dQ > 0) {
      const rate = ((g - 1) * dQ) / (v1 * dpsi) / 1e5;
      if (rate > this.rateMax) this.rateMax = rate;
    }
  }

  private exhaustValveOpens(ctx: CylinderContext): void {
    this.closed = false;
    const plan = this.plan;
    const g = gammaOf(this.t);
    const pr = Math.min(1, ctx.pEm / this.p);
    const tExh = this.t * Math.pow(pr, (g - 1) / g) * 1.12;
    const r = this.report;
    r.pEvoBar = this.p / 1e5;
    r.pMaxBar = this.pMax / 1e5;
    r.combustionRateMax = this.rateMax;
    r.mg = this.mFuel * 1e6;
    r.lambda = this.mFuel > 0 ? this.mAir / (AFR_STOICH_DIESEL * this.mFuel) : 99;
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
    return (this.p - P_AMB) * this.geo.pistonArea * this.geo.leverArm(phi);
  }
}
