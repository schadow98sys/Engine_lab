import type { EngineDefinition } from '../../data/engines/types';
import { AFR_STOICH_PETROL, R_AIR } from '../constants';
import type { CycleReport } from '../engine/cylinder';
import { LiveTable } from '../maps/lookup';
import type { EcuInputs, EngineEcu, FuelLimiter } from './ecu';

/** Live maps of the petrol ECU (edited from the tune screen). */
export class PetrolMaps {
  readonly ve: LiveTable;
  readonly lambda: LiveTable;
  readonly warmup: LiveTable;
  readonly crank: LiveTable;
  readonly accel: LiveTable;
  readonly ign: LiveTable;
  readonly ignIat: LiveTable;
  readonly knockThr: LiveTable;
  readonly dwell: LiveTable;
  readonly ignOverrun: LiveTable;
  readonly boostTarget: LiveTable;
  readonly wg: LiveTable;
  readonly boostLimit: LiveTable;
  readonly idle: LiveTable;
  readonly idleThrottle: LiveTable;
  readonly throttle: LiveTable;
  readonly revLimit: LiveTable;
  readonly overrun: LiveTable;
  readonly byId: Map<string, LiveTable>;

  constructor(def: EngineDefinition) {
    const t = def.ecu.tables;
    this.byId = new Map();
    const mk = (id: string) => {
      const d = t[id];
      if (!d) throw new Error(`Tabelle ${id} fehlt in ${def.id}`);
      const lt = new LiveTable(d.x, d.y, d.v);
      this.byId.set(id, lt);
      return lt;
    };
    this.ve = mk('fuel.ve');
    this.lambda = mk('fuel.lambda');
    this.warmup = mk('fuel.warmup');
    this.crank = mk('fuel.crank');
    this.accel = mk('fuel.accel');
    this.ign = mk('ign.base');
    this.ignIat = mk('ign.iat');
    this.knockThr = mk('ign.knock');
    this.dwell = mk('ign.dwell');
    this.ignOverrun = mk('ign.overrun');
    this.boostTarget = mk('boost.target');
    this.wg = mk('boost.wg');
    this.boostLimit = mk('boost.limit');
    this.idle = mk('idle.target');
    this.idleThrottle = mk('idle.throttle');
    this.throttle = mk('drive.throttle');
    this.revLimit = mk('limit.rev');
    this.overrun = mk('limit.overrun');
  }

  set(id: string, values: ArrayLike<number>): boolean {
    const t = this.byId.get(id);
    if (!t || t.v.length !== values.length) return false;
    t.set(values);
    return true;
  }
}

/** knock control: retard step per detected knock, max retard, hold before recovery, recovery rate */
const KR_STEP = 3;
const KR_MAX = 15;
const KR_HOLD_S = 0.6;
const KR_RECOVER = 1.5; // °/s
/** sensor: knock intensity → signal units (threshold table ≈ 1.0) */
// threshold 1.0 ≙ knock intensity 0.0625 – below the piston damage onset (0.08)
const KNOCK_GAIN = 16;

/**
 * Petrol ECU (Motronic-like, simplified):
 * - E-gas: pedal → throttle map + idle PI on the throttle,
 * - speed-density fuel: VE table · MAP · Vd / (R · IAT), lambda target, warm-up, accel enrichment,
 *   closed-loop lambda trim at stoichiometric part load,
 * - spark: base map + IAT trim, per-cylinder knock control (retard + slow recovery), dwell check,
 * - boost target + wastegate pre-control, overboost protection, rev limiter (fuel cut), overrun cut,
 * - fuel system: port injection (fixed pressure) or DI (rail pressure from a cam-driven pump).
 * Diesel-only outputs (pilot, EGR, rail map, register, e-booster) stay neutral.
 */
export class PetrolEcu implements EngineEcu {
  private readonly def: EngineDefinition;
  readonly maps: PetrolMaps;
  mgCommand = 0;
  mgActual = 0;
  durationDeg = 0;
  /** spark advance (° BTDC) incl. quick-tune trim, before knock retard */
  soiBtdc = 0;
  soiTrim = 0;
  pilotSepDeg = 0;
  boostTargetBar = 1;
  boostLimitBar = 2.5;
  vtgPilot = 1;
  egr = 0;
  limiter: FuelLimiter = 'off';
  governorActive = false;
  smokeLambdaMin = 99;
  boostProtect = false;
  egtProtect = false;
  injectorLimit = false;
  /** fuel pressure at the injector (bar): port = regulator, DI = rail */
  injPressureBar = 0;
  /** DI rail target (bar), 0 for port injection */
  railTargetBar = 0;
  registerCmd = 0;
  eBoostCmd = 0;
  // --- petrol outputs ---
  throttle = 0;
  lambdaTarget = 1;
  /** closed-loop lambda trim (fraction, +0.05 = 5 % more fuel) */
  clTrim = 0;
  clActive = false;
  injDutyPct = 0;
  /** injector pulse width (ms) */
  pulseMs = 0;
  readonly knockRetard: Float64Array;
  private readonly knockHold: Float64Array;
  /** counts every detected knock event (sound + UI) */
  knockEvents = 0;
  /** last knock sensor signal / threshold (for the tile) */
  knockSignal = 0;
  knockThreshold = 1;
  sparkOk = true;
  dwellMs = 3;
  revCut = false;
  overrunCut = false;
  idleTarget = 800;
  /** wastegate duty pre-control (% closed) */
  wgDutyPct = 0;
  private idleI = 0;
  private rpmFilt = 0;
  private mapPrev = 1;
  private dMapFilt = 0;
  private boostOverT = 0;
  private overrunT = 0;
  private runT = 0;
  private rpmRate = 0;
  private boostOkT = 0;
  private readonly vdCyl: number;

  constructor(def: EngineDefinition) {
    this.def = def;
    this.maps = new PetrolMaps(def);
    this.knockRetard = new Float64Array(def.cylinders);
    this.knockHold = new Float64Array(def.cylinders);
    this.vdCyl = (Math.PI / 4) * def.bore * def.bore * def.stroke;
  }

  reset(): void {
    this.mgCommand = 0;
    this.mgActual = 0;
    this.idleI = 0;
    this.clTrim = 0;
    this.knockRetard.fill(0);
    this.knockHold.fill(0);
    this.boostProtect = false;
    this.boostOverT = 0;
    this.boostOkT = 0;
    this.revCut = false;
    this.overrunCut = false;
    this.overrunT = 0;
    this.runT = 0;
    this.injPressureBar = 0;
    this.throttle = 0;
  }

  /** petrol engines have no glow plugs */
  glowTimeFor(): number {
    return 0;
  }

  /** knock sensor: one evaluation per combustion of each cylinder */
  onCycle(cyl: number, r: CycleReport): void {
    const signal = r.knock * KNOCK_GAIN;
    this.knockSignal = signal > this.knockSignal ? signal : this.knockSignal * 0.9 + signal * 0.1;
    if (signal > this.knockThreshold) {
      this.knockRetard[cyl] = Math.min(KR_MAX, this.knockRetard[cyl] + KR_STEP);
      this.knockHold[cyl] = KR_HOLD_S;
      this.knockEvents++;
    }
  }

  step(dt: number, inp: EcuInputs): void {
    const def = this.def;
    const ps = def.petrol!;
    const m = this.maps;
    const rpm = inp.rpm;
    this.idleTarget = m.idle.lookup(inp.coolantC);
    this.knockThreshold = m.knockThr.lookup(rpm);
    this.knockSignal *= Math.max(0, 1 - dt / 0.4);
    for (let i = 0; i < this.knockRetard.length; i++) {
      if (this.knockHold[i] > 0) this.knockHold[i] -= dt;
      else if (this.knockRetard[i] > 0) this.knockRetard[i] = Math.max(0, this.knockRetard[i] - KR_RECOVER * dt);
    }

    // --- protections ---
    this.boostLimitBar = m.boostLimit.lookup(rpm);
    if (inp.mapBarAbs > this.boostLimitBar) {
      this.boostOverT += dt;
      this.boostOkT = 0;
      if (this.boostOverT > 0.3) this.boostProtect = true;
    } else {
      this.boostOverT = 0;
      if (inp.mapBarAbs < this.boostLimitBar - 0.1) this.boostOkT += dt;
      if (this.boostOkT > 1) this.boostProtect = false;
    }

    // --- throttle: e-gas map + idle controller ---
    const running = inp.fuelEnable && !inp.cranking;
    const rpmOld = this.rpmFilt;
    this.rpmFilt += (rpm - this.rpmFilt) * Math.min(1, dt / 0.05);
    if (dt > 0) this.rpmRate += ((this.rpmFilt - rpmOld) / dt - this.rpmRate) * Math.min(1, dt / 0.1);
    const idleBase = m.idleThrottle.lookup(inp.coolantC) / 100;
    let thr: number;
    if (!inp.fuelEnable) {
      this.idleI = 0;
      this.rpmFilt = rpm;
      thr = idleBase;
    } else if (inp.cranking) {
      thr = idleBase * 1.3;
    } else {
      const err = this.idleTarget - this.rpmFilt;
      // never shut the throttle completely at idle (the engine would starve after the flare);
      // after the start keep the base opening: the flare is caught with the spark, the manifold stays filled
      const fr = (this.runT - 4) / 3;
      const floor = idleBase * (1 - 0.4 * (fr < 0 ? 0 : fr > 1 ? 1 : fr));
      // integrate only near idle (pedal off); anti wind-up: not while the opening sits on the floor
      const atFloor = idleBase + this.idleI + 3e-5 * err <= floor && err < 0;
      if (inp.pedal < 1 && Math.abs(err) < 300 && !atFloor) this.idleI += 8e-5 * err * dt;
      if (this.idleI < -0.03) this.idleI = -0.03;
      if (this.idleI > 0.05) this.idleI = 0.05;
      let thrIdle = idleBase + this.idleI + 3e-5 * err;
      if (thrIdle < floor) thrIdle = floor;
      if (thrIdle > 0.2) thrIdle = 0.2;
      const thrPedal = m.throttle.lookup(rpm, inp.pedal) / 100;
      thr = thrPedal > thrIdle ? thrPedal : thrIdle;
    }
    if (this.boostProtect && thr > 0.35) thr = 0.35;
    this.throttle = thr < 0 ? 0 : thr > 1 ? 1 : thr;

    // --- boost target + wastegate pre-control ---
    let bt = m.boostTarget.lookup(rpm, inp.pedal);
    if (this.boostProtect || !running) bt = 1.0;
    this.boostTargetBar = bt;
    this.wgDutyPct = Math.min(100, Math.max(0, m.wg.lookup(rpm, bt)));
    this.vtgPilot = 1 - this.wgDutyPct / 100;

    // --- cuts ---
    const revLimit = m.revLimit.lookup(inp.coolantC);
    if (rpm > revLimit) this.revCut = true;
    else if (rpm < revLimit - 120) this.revCut = false;
    const ovr = m.overrun.lookup(inp.coolantC);
    // overrun cut after a short delay (dashpot): in that moment the overrun spark map decides
    // whether the lift-off just burbles (series) or pops (late spark burns in the exhaust)
    if (running) this.runT += dt;
    else this.runT = 0;
    // no overrun cut during the start flare
    if (running && this.runT > 3 && inp.pedal < 0.5 && rpm > ovr && inp.coolantC > 30) {
      this.overrunT += dt;
      if (this.overrunT > 0.35) this.overrunCut = true;
    } else if (inp.pedal >= 0.5 || rpm < Math.max(this.idleTarget + 250, ovr - 300)) {
      this.overrunCut = false;
      this.overrunT = 0;
    }
    this.governorActive = this.revCut;

    // --- fuel: speed-density air estimate (the ECU's own VE table, not the physics) ---
    const veEcu = m.ve.lookup(rpm, inp.mapBarAbs) / 100;
    const airMg = (veEcu * inp.mapBarAbs * 1e5 * this.vdCyl) / (R_AIR * (inp.iatC + 273.15)) * 1e6;
    this.lambdaTarget = m.lambda.lookup(rpm, inp.mapBarAbs);
    const dMap = dt > 0 ? (inp.mapBarAbs - this.mapPrev) / dt : 0;
    this.mapPrev = inp.mapBarAbs;
    this.dMapFilt += (dMap - this.dMapFilt) * Math.min(1, dt / 0.03);
    const accel = this.dMapFilt > 0 ? m.accel.lookup(this.dMapFilt) / 100 : 0;
    const warm = m.warmup.lookup(inp.coolantC) / 100;
    // closed loop: stoichiometric, warm, steady-ish, wideband valid
    this.clActive = running && this.lambdaTarget > 0.985 && inp.coolantC > 50 && !this.overrunCut && !this.revCut && inp.lambda < 3 && accel < 0.02;
    if (this.clActive) {
      this.clTrim += 0.5 * (inp.lambda - this.lambdaTarget) * dt;
      if (this.clTrim > 0.25) this.clTrim = 0.25;
      if (this.clTrim < -0.25) this.clTrim = -0.25;
    }
    let mg = 0;
    let lim: FuelLimiter = 'off';
    if (!inp.fuelEnable) {
      mg = 0;
    } else if (inp.cranking) {
      mg = m.crank.lookup(inp.coolantC);
      lim = 'cranking';
    } else if (this.revCut) {
      lim = 'rev';
    } else if (this.overrunCut) {
      lim = 'overrun';
    } else {
      mg = (airMg / (AFR_STOICH_PETROL * this.lambdaTarget)) * (1 + warm) * (1 + accel) * (1 + this.clTrim);
      lim = inp.pedal < 1 ? 'idle' : 'driver';
      if (this.boostProtect) lim = 'protect';
    }
    this.mgCommand = mg;
    this.limiter = lim;

    // --- fuel system + injector ---
    const cycleMs = rpm > 30 ? 120000 / rpm : 1e9;
    let windowMs: number;
    let pFuel: number;
    if (ps.injection === 'direct') {
      // rail target rises with load and speed; the cam-driven pump runs out at high rpm·load
      const load = Math.min(1, airMg / (1.2e6 * this.vdCyl * 1.2));
      const target = inp.fuelEnable && rpm > 50 ? Math.min(ps.fuelPressureBar, 50 + (ps.fuelPressureBar - 50) * Math.min(1, 0.25 + 0.75 * load) * Math.min(1, rpm / 2500 + 0.3)) : 0;
      this.railTargetBar = target;
      const supply = (ps.hpPumpMgPerRev ?? 400) * (rpm / 60); // mg/s
      const demand = (mg * def.cylinders * rpm) / 120;
      const short = demand > supply * 0.95 ? (supply * 0.95) / demand : 1;
      const goal = target * short * short;
      this.injPressureBar += (goal - this.injPressureBar) * Math.min(1, dt / 0.08);
      pFuel = this.injPressureBar;
      // injection window: intake + early compression stroke (≈ 180 °CA)
      windowMs = cycleMs * 0.25;
    } else {
      this.railTargetBar = 0;
      pFuel = inp.fuelEnable ? ps.fuelPressureBar : 0;
      this.injPressureBar = pFuel;
      windowMs = cycleMs;
    }
    const pNom = ps.fuelPressureBar;
    const flow = pFuel > 1 ? ps.injectorMgPerMs * Math.sqrt(pFuel / pNom) : 0;
    const pw = flow > 0 ? mg / flow + 0.3 : 0; // + opening time
    this.pulseMs = mg > 0 ? pw : 0;
    this.injDutyPct = mg > 0 ? Math.min(150, (pw / windowMs) * 100) : 0;
    this.injectorLimit = this.injDutyPct > 95;
    // the injector cannot deliver more than its window allows → lean
    let act = mg;
    if (mg > 0 && pw > windowMs * 0.98) act = Math.max(0, (windowMs * 0.98 - 0.3) * flow);
    this.mgActual = act;
    this.durationDeg = mg > 0 ? (pw / cycleMs) * 720 : 0;

    // --- spark ---
    const overrunIgn = running && inp.pedal < 0.5 && rpm > this.idleTarget + 300;
    let ign = overrunIgn ? m.ignOverrun.lookup(rpm) : m.ign.lookup(rpm, inp.mapBarAbs) + m.ignIat.lookup(inp.iatC);
    // idle: fast speed control over the spark (torque reserve from the retarded idle spark)
    if (running && inp.pedal < 1 && rpm < this.idleTarget + 400) {
      // P on the speed error + D on the speed change (damps the start flare without undershoot)
      let d = (this.idleTarget - this.rpmFilt) * 0.06 - this.rpmRate * 0.015;
      if (d > 12) d = 12;
      if (d < -12) d = -12;
      ign += d;
    }
    // cold engine: a little more advance (slow burn)
    if (inp.coolantC < 60) ign += (60 - inp.coolantC) * 0.04;
    if (inp.cranking) ign = 5;
    this.soiBtdc = ign + this.soiTrim;
    this.dwellMs = m.dwell.lookup(rpm);
    // one coil per cylinder: it has one cycle minus the burn to charge
    this.sparkOk = this.dwellMs >= 1.2 && this.dwellMs < cycleMs * 0.85;
  }
}
