import type { EngineDefinition } from '../../data/engines/types';
import { AFR_STOICH_DIESEL } from '../constants';
import { mgFromDuration } from '../engine/injection';
import { LiveTable } from '../maps/lookup';

export interface EcuInputs {
  rpm: number;
  /** 0..100 % */
  pedal: number;
  coolantC: number;
  /** measured fresh air per cylinder per cycle (mg), like an air-mass meter */
  airMgPerCyl: number;
  /** intake manifold pressure, bar abs */
  mapBarAbs: number;
  egtC: number;
  fuelEnable: boolean;
  cranking: boolean;
}

/** Which limiter defines the current fuel quantity. */
export type FuelLimiter = 'none' | 'idle' | 'driver' | 'torque' | 'smoke' | 'governor' | 'cranking' | 'protect' | 'off';

/** Live maps of the diesel ECU (edited from the tune screen). */
export class DieselMaps {
  readonly demand: LiveTable;
  readonly torque: LiveTable;
  readonly smoke: LiveTable;
  readonly duration: LiveTable;
  readonly soi: LiveTable;
  readonly pilot: LiveTable;
  readonly boostTarget: LiveTable;
  readonly vtg: LiveTable;
  readonly boostLimit: LiveTable;
  readonly egr: LiveTable;
  readonly glow: LiveTable;
  readonly startMg: LiveTable;
  readonly idle: LiveTable;
  readonly byId: Map<string, LiveTable>;

  constructor(def: EngineDefinition) {
    const t = def.ecu.tables;
    const mk = (id: string) => {
      const d = t[id];
      if (!d) throw new Error(`Tabelle ${id} fehlt in ${def.id}`);
      return new LiveTable(d.x, d.y, d.v);
    };
    this.demand = mk('fuel.demand');
    this.torque = mk('fuel.torque');
    this.smoke = mk('fuel.smoke');
    this.duration = mk('fuel.duration');
    this.soi = mk('timing.soi');
    this.pilot = mk('timing.pilot');
    this.boostTarget = mk('boost.target');
    this.vtg = mk('boost.vtg');
    this.boostLimit = mk('boost.limit');
    this.egr = mk('egr.rate');
    this.glow = mk('start.glow');
    this.startMg = mk('start.mg');
    this.idle = mk('idle.target');
    this.byId = new Map([
      ['fuel.demand', this.demand], ['fuel.torque', this.torque], ['fuel.smoke', this.smoke],
      ['fuel.duration', this.duration], ['timing.soi', this.soi], ['timing.pilot', this.pilot],
      ['boost.target', this.boostTarget], ['boost.vtg', this.vtg], ['boost.limit', this.boostLimit],
      ['egr.rate', this.egr], ['start.glow', this.glow], ['start.mg', this.startMg], ['idle.target', this.idle],
    ]);
  }

  /** overwrite one table in place (no allocation in the physics loop afterwards) */
  set(id: string, values: ArrayLike<number>): boolean {
    const t = this.byId.get(id);
    if (!t || t.v.length !== values.length) return false;
    t.set(values);
    return true;
  }
}

/**
 * Diesel ECU (EDC-like, simplified): driver demand → limiters → protections → mg/stroke,
 * PD duration → delivered quantity, SOI, pilot, boost target, VTG pre-control, EGR,
 * idle PI governor, full-load governor, glow control. All maps are live.
 */
export class DieselEcu {
  private readonly def: EngineDefinition;
  readonly maps: DieselMaps;
  /** commanded quantity after all limiters (mg/stroke) */
  mgCommand = 0;
  /** delivered quantity from the PD duration (mg/stroke) */
  mgActual = 0;
  durationDeg = 0;
  soiBtdc = 0;
  /** temporary SOI offset used by Quick tune (°) */
  soiTrim = 0;
  pilotSepDeg = 8;
  boostTargetBar = 1;
  boostLimitBar = 2.5;
  /** VTG pre-control 0 = closed … 1 = open (turbo convention) */
  vtgPilot = 0.6;
  egr = 0;
  idleTarget = 880;
  limiter: FuelLimiter = 'off';
  governorActive = false;
  /** effective minimum lambda of the smoke limiter at the current point */
  smokeLambdaMin = 1.2;
  boostProtect = false;
  egtProtect = false;
  injectorLimit = false;
  private boostOverTime = 0;
  private boostOkTime = 0;
  private idleI = 4;
  private rpmFilt = 0;

  constructor(def: EngineDefinition) {
    this.def = def;
    this.maps = new DieselMaps(def);
  }

  reset(): void {
    this.idleI = 4;
    this.mgCommand = 0;
    this.mgActual = 0;
    this.boostProtect = false;
    this.egtProtect = false;
    this.boostOverTime = 0;
    this.boostOkTime = 0;
  }

  glowTimeFor(coolantC: number): number {
    return Math.max(0, this.maps.glow.lookup(coolantC));
  }

  step(dt: number, inp: EcuInputs): void {
    const def = this.def;
    const m = this.maps;
    this.idleTarget = m.idle.lookup(inp.coolantC);

    // --- protections (latched with hysteresis) ---
    this.boostLimitBar = m.boostLimit.lookup(inp.rpm);
    if (inp.mapBarAbs > this.boostLimitBar) {
      this.boostOverTime += dt;
      this.boostOkTime = 0;
      if (this.boostOverTime > 0.5) this.boostProtect = true;
    } else {
      this.boostOverTime = 0;
      if (inp.mapBarAbs < this.boostLimitBar - 0.1) this.boostOkTime += dt;
      if (this.boostOkTime > 1) this.boostProtect = false;
    }
    if (inp.egtC > 850) this.egtProtect = true;
    else if (inp.egtC < 820) this.egtProtect = false;

    let mg = 0;
    let lim: FuelLimiter = 'off';
    if (!inp.fuelEnable) {
      this.idleI = 4;
      this.rpmFilt = inp.rpm;
    } else if (inp.cranking) {
      mg = m.startMg.lookup(inp.coolantC);
      lim = 'cranking';
    } else {
      // idle governor (PI) on a low-passed speed (crank speed ripples within each cycle)
      this.rpmFilt += (inp.rpm - this.rpmFilt) * Math.min(1, dt / 0.04);
      const err = this.idleTarget - this.rpmFilt;
      this.idleI += 0.01 * err * dt;
      if (this.idleI < 0) this.idleI = 0;
      if (this.idleI > 12) this.idleI = 12;
      let mgIdle = 0.012 * err + this.idleI;
      if (mgIdle < 0) mgIdle = 0;
      if (mgIdle > 20) mgIdle = 20;

      const mgDriver = m.demand.lookup(inp.rpm, inp.pedal);
      if (mgDriver > mgIdle) {
        mg = mgDriver;
        lim = 'driver';
      } else {
        mg = mgIdle;
        lim = 'idle';
      }
      const mgTorque = m.torque.lookup(inp.rpm);
      if (mg > mgTorque) {
        mg = mgTorque;
        lim = 'torque';
      }
      const mgSmoke = m.smoke.lookup(inp.rpm, inp.airMgPerCyl);
      this.smokeLambdaMin = mgSmoke > 0.1 ? inp.airMgPerCyl / (AFR_STOICH_DIESEL * mgSmoke) : 99;
      if (mg > mgSmoke && mg > 6) {
        mg = Math.max(6, mgSmoke);
        lim = 'smoke';
      }
      // protections take fuel away like a real ECU (no damage model before phase 3)
      let protect = 1;
      if (this.boostProtect) protect = 0.7;
      if (this.egtProtect) protect = Math.min(protect, Math.max(0.55, 1 - (inp.egtC - 820) / 120));
      if (protect < 1 && mg > 8) {
        mg = Math.max(8, mg * protect);
        lim = 'protect';
      }
      const g = def.governor;
      const gov = Math.min(1, Math.max(0, (g.endRpm - inp.rpm) / (g.endRpm - g.startRpm)));
      this.governorActive = gov < 1 && mg > 0;
      if (gov < 1) {
        mg *= gov;
        if (this.governorActive) lim = 'governor';
      }
    }
    this.mgCommand = mg;
    this.limiter = lim;

    // --- PD element: duration from the map → delivered quantity ---
    if (mg > 0) {
      this.durationDeg = lim === 'cranking' ? 0 : Math.max(0, m.duration.lookup(inp.rpm, mg));
      let act = lim === 'cranking' ? mg : mgFromDuration(def.injection, inp.rpm, mg, this.durationDeg);
      this.injectorLimit = act > def.injection.maxMg;
      if (act > def.injection.maxMg) act = def.injection.maxMg;
      this.mgActual = act;
    } else {
      this.durationDeg = 0;
      this.mgActual = 0;
      this.injectorLimit = false;
    }

    const soiCold = Math.max(0, 80 - inp.coolantC) * def.ecu.soiColdAdvancePerK;
    this.soiBtdc = m.soi.lookup(inp.rpm, mg) + soiCold + this.soiTrim;
    this.pilotSepDeg = Math.max(0, m.pilot.lookup(inp.rpm, mg));
    this.boostTargetBar = m.boostTarget.lookup(inp.rpm, mg);
    this.vtgPilot = 1 - Math.min(100, Math.max(0, m.vtg.lookup(inp.rpm, mg))) / 100;
    // EGR only with a warm-ish, running engine
    const egrPct = inp.fuelEnable && !inp.cranking && inp.coolantC > 15 ? m.egr.lookup(inp.rpm, mg) : 0;
    this.egr = Math.min(0.5, Math.max(0, egrPct / 100));
  }
}
