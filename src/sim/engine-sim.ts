import type { EngineDefinition } from '../data/engines/types';
import { tdcOffsets } from '../data/engines/firing';
import { AFR_STOICH_PETROL, AMB, LHV_DIESEL, LHV_PETROL, PS_PER_W, R_AIR } from './constants';
import { Dyno, type DynoMode } from './dyno';
import { DieselEcu } from './ecu/diesel-ecu';
import type { EcuInputs, EngineEcu, FuelLimiter } from './ecu/ecu';
import { PetrolEcu } from './ecu/petrol-ecu';
import { Cylinder, type CylinderContext } from './engine/cylinder';
import { CrankGeometry } from './engine/geometry';
import { ThermalModel } from './engine/thermal';
import { TurboSystem } from './engine/turbo';
import { lookup2D } from './table';
import { SoiSearch, VtgLearner } from './tools';
import { WarningLights, type LightReason } from './warnings';
import { DamageModel, type DamageInputs } from './damage';
import { Drivetrain, type PullPhase, type RollerMode, type ShiftMode, type Stand } from './drivetrain';
import { UsageCounter } from './state/engine-state';

export type RunState = 'off' | 'glow' | 'ready' | 'crank' | 'run';

export interface SimSnapshot {
  t: number;
  /** averaged crank speed */
  rpm: number;
  /** instantaneous crank speed (includes firing ripple) */
  rpmInstant: number;
  crankDeg: number;
  runState: RunState;
  keyOn: boolean;
  glowRemaining: number;
  torqueNm: number;
  powerPs: number;
  mapBarAbs: number;
  boostBar: number;
  boostTargetBar: number;
  lambda: number;
  lambdaMin: number;
  soiBtdc: number;
  mg: number;
  injPressureBar: number;
  egtC: number;
  iatC: number;
  coolantC: number;
  oilC: number;
  oilPressureBar: number;
  turboRpm: number;
  /** register twin turbo: second shaft rpm, register valve 0…100 % (0 without) */
  turbo2Rpm: number;
  registerPct: number;
  /** electric compressor rpm and motor power % (0 without) */
  eBoostRpm: number;
  eBoostPct: number;
  /** common rail: rail pressure target (bar), 0 for PD/VP44 */
  railTargetBar: number;
  vtgPos: number;
  pedal: number;
  pedalEffective: number;
  limiter: FuelLimiter;
  governorActive: boolean;
  dynoMode: DynoMode;
  dynoTargetRpm: number;
  pullRpm: number;
  pullFinished: boolean;
  /** pull ramp running (measurement phase, after the settle time) */
  pullRamping: boolean;
  brakeTorqueNm: number;
  /** per cylinder: last combustion rate (bar/°) and EVO pressure (bar), misfire 0/1 */
  combRate: number[];
  pEvo: number[];
  misfire: number[];
  /** 0..1 fuel load relative to torque limit */
  load: number;
  /** delivered quantity from the PD duration (mg) – `mg` is the commanded quantity */
  mgActual: number;
  /** measured fresh air per cylinder and stroke (mg) */
  airMg: number;
  egrPct: number;
  pilotSepDeg: number;
  injDurationDeg: number;
  /** VTG pre-control from the map, % closed; vtgPos is the real position (0 closed … 1 open) */
  vtgPilotPct: number;
  /** cycle-averaged peak cylinder pressure (bar) and max pressure rise (bar/°CA) over all cylinders */
  pMaxBar: number;
  combRateMax: number;
  boostLimitBar: number;
  boostProtect: boolean;
  egtProtect: boolean;
  injectorLimit: boolean;
  learnOn: boolean;
  /** seconds of learn data collected */
  learnSeconds: number;
  /** Quick tune SOI search: progress 0..1, -1 = idle */
  qtProgress: number;
  /** smoke opacity k (1/m), like the AU opacimeter */
  smokeK: number;
  /** warning lights in the order of def.warnings.lights: level 0/1/2, flash 0/1, reason */
  lights: number[];
  lightFlash: number[];
  lightReasons: LightReason[];
  ambientMbar: number;
  ambientC: number;
  /** most loaded component (damage model), % */
  damageMaxPct: number;
  /** per part (order: damageParts(def)): load 0…2.2 and stage 0/1/2 */
  damageLoad: number[];
  damageStage: number[];
  /** engine broken (rod / bearing): start blocked until repair */
  seized: boolean;
  damageEnabled: boolean;
  /** piston crown temperatures (°C) */
  pistonTempC: number[];
  /** smoke colours from damage 0..1 */
  oilSmoke: number;
  waterSmoke: number;
  /** engine stalled (counter, increments on every stall) */
  stallCount: number;
  /** persistent engine state counters (Phase 4a): operating hours, km on the roller */
  hours: number;
  odometerKm: number;
  // --- roller dyno / drivetrain (Phase 3b) ---
  stand: Stand;
  hasDrivetrain: boolean;
  rollerMode: RollerMode;
  shiftMode: ShiftMode;
  gear: number;
  pullGear: number;
  clutchPedal: number;
  clutchLocked: boolean;
  /** clutch slip relative to engine speed, % */
  slipPct: number;
  clutchTempC: number;
  clutchTorqueNm: number;
  speedKmh: number;
  targetKmh: number;
  wheelOmega: number;
  /** torque/power at the roller surface (wheel), what the roller dyno measures */
  wheelNm: number;
  wheelPs: number;
  rollerPhase: PullPhase;
  rollerPullFinished: boolean;
  coastC0: number;
  coastC1: number;
  coastValid: boolean;
  /** gearbox grind counter (audio), refused action hint + counter (UI) */
  grindCount: number;
  shiftHint: string;
  shiftHintCount: number;
  /** damaged gear (0 = none), gearbox whine from damage 0..1 */
  damagedGear: number;
  gearWhine: number;
  // --- petrol (Phase 4b) ---
  petrol: boolean;
  /** throttle opening %, charge pressure before the throttle (bar abs) */
  throttlePct: number;
  chargeBarAbs: number;
  /** lambda target of the ECU (petrol), closed-loop trim %, closed loop active */
  lambdaTarget: number;
  clTrimPct: number;
  clActive: boolean;
  /** injector duty % (of the cycle / DI window) and pulse width (ms) */
  injDutyPct: number;
  pulseMs: number;
  /** knock: max retard over all cylinders (°), per cylinder, sensor signal / threshold, events counter */
  knockRetardMax: number;
  knockRetard: number[];
  knockSignal: number;
  knockThreshold: number;
  knockEvents: number;
  /** strongest knock intensity of the recent cycles (0 = none) */
  knockLevel: number;
  /** wastegate pre-control duty %, actual wastegate opening % */
  wgDutyPct: number;
  /** blow-off valve opening 0…1 and its dumped air (kg/s) */
  bovOpen: number;
  bovFlow: number;
  revCut: boolean;
  overrunCut: boolean;
  /** share of fuel still burning in the exhaust (late timing) 0…1 */
  afterburn: number;
  /** octane (ROZ) of the fuel in the tank */
  ron: number;
  sparkOk: boolean;
}

/**
 * Smoke opacity k (1/m) from the trapped lambda. Empirical shape for a DI diesel:
 * practically clean above λ≈1.6, AU limit (1.5) near λ≈1.2, heavy black smoke below λ≈1.1.
 */
export function smokeOpacity(lambda: number): number {
  if (lambda >= 3) return 0.03;
  if (lambda >= 1) return 0.03 + 6 * Math.exp(-(lambda - 1) / 0.14);
  return Math.min(9.5, 6.03 + (1 - lambda) * 20);
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Complete engine + dyno simulation, crank-angle resolved, fixed time step.
 * Plain TypeScript without DOM access: runs in the worker, in tests and in the
 * recording analysis (offline).
 */
export class EngineSim {
  readonly def: EngineDefinition;
  readonly geo: CrankGeometry;
  readonly cylinders: Cylinder[];
  readonly ecu: EngineEcu;
  /** the same ECU typed as petrol (null for diesels) */
  readonly petrolEcu: PetrolEcu | null;
  /** fuel octane (Settings, Phase 4b): ROZ 91/95/98/102 */
  ron = 98;
  private readonly ecuIn: EcuInputs;
  private readonly zeroRetard: Float64Array;
  private knockLevel = 0;
  private readonly knockCyl: Float64Array;
  private afterburnAvg = 0;
  private readonly lhv: number;
  readonly turbo: TurboSystem;
  readonly thermal: ThermalModel;
  readonly dyno = new Dyno();
  readonly learner: VtgLearner;
  readonly soiSearch: SoiSearch;
  readonly lights: WarningLights;
  readonly damage: DamageModel;
  /** clutch + gearbox + roller dyno (only for engines with drivetrain data) */
  readonly drive: Drivetrain | null;
  /** operating hours (engine running) and km (roller only) for the persistent engine state */
  readonly usage = new UsageCounter();
  /** engine was running since the last start (for stall detection) */
  private everRan = false;
  stallCount = 0;
  private readonly dIn: DamageInputs;
  private readonly rng: () => number;
  private readonly ctx: CylinderContext;
  private readonly totalInertia: number;
  private readonly maxMg: number;

  time = 0;
  /** crank angle 0..720 (deg) */
  crank = 0;
  omega = 0;
  keyOn = false;
  fuelEnable = false;
  starterOn = false;
  private starterTime = 0;
  glowRemaining = 0;
  pedal = 0;
  get ambientC(): number {
    return AMB.t - 273.15;
  }

  /** test-cell conditions (Settings): pressure mbar, temperature °C */
  setAmbient(pMbar: number, tC: number): void {
    AMB.p = Math.min(1100, Math.max(800, pMbar)) * 100;
    AMB.t = Math.min(50, Math.max(-20, tC)) + 273.15;
  }

  // cycle-averaged outputs
  private cycleTorqueAcc = 0;
  private cycleDegAcc = 0;
  torqueCycle = 0;
  torqueDisplay = 0;
  /** crank speed low-passed over ~1 cycle (display + governor-like consumers) */
  rpmAvg = 0;
  private pMaxAvg = 50;
  private tExhAvg = AMB.t;
  private lambdaAvg = 99;
  private injPressure = 0;
  private frictionPower = 0;
  private pMaxAll = 50;
  private rateMaxAll = 0;
  /** measured fresh air per cylinder (mg) */
  airMg = 0;
  /** smoke opacity at the tailpipe (1/m), lagged by the exhaust transport */
  smokeK = 0;

  constructor(def: EngineDefinition, seed = 1) {
    this.def = def;
    this.geo = new CrankGeometry(def);
    this.rng = mulberry32(seed);
    const n = def.cylinders;
    const tdc = tdcOffsets(def);
    // fixed injector tolerances, ±1.5 %, deterministic per engine
    const trims = def.injection.cylinderTrims ?? [1.02, 0.985, 1.015, 0.98, 1.0, 1.0, 1.0, 1.0];
    this.cylinders = [];
    for (let c = 1; c <= n; c++) {
      this.cylinders.push(new Cylinder(def, this.geo, c - 1, tdc[c - 1], trims[(c - 1) % trims.length]));
    }
    this.petrolEcu = def.fuel === 'petrol' ? new PetrolEcu(def) : null;
    this.ecu = this.petrolEcu ?? new DieselEcu(def);
    this.lhv = def.fuel === 'petrol' ? LHV_PETROL : LHV_DIESEL;
    this.zeroRetard = new Float64Array(def.cylinders);
    this.knockCyl = new Float64Array(def.cylinders);
    this.ecuIn = { rpm: 0, pedal: 0, coolantC: 20, airMgPerCyl: 0, mapBarAbs: 1, egtC: 20, fuelEnable: false, cranking: false, iatC: 20, lambda: 99 };
    this.turbo = new TurboSystem(def);
    this.thermal = new ThermalModel(def);
    this.totalInertia = def.inertia + this.dyno.inertia;
    if (def.fuel === 'petrol') {
      // full load ≈ max boost target at λ 0.85
      const vd = (Math.PI / 4) * def.bore * def.bore * def.stroke;
      const pMax = Math.max(...def.ecu.tables['boost.target'].v);
      this.maxMg = (pMax * 1e5 * vd * 0.95 / (R_AIR * 315)) * 1e6 / (AFR_STOICH_PETROL * 0.85);
    } else this.maxMg = Math.max(...def.ecu.tables['fuel.torque'].v);
    this.ctx = {
      rpm: 0, pIm: AMB.p, tIm: AMB.t, pEm: AMB.p, ve: 0.9, mg: 0, mgCommand: 0, soiBtdc: 0, pilotSepDeg: 8, egr: 0, injPressureBar: 0,
      wallTempK: 400, misfireTempK: 700, noise: 0, ignBtdc: 0, knockRetard: this.zeroRetard, ron: 98, sparkOk: true,
    };
    this.learner = new VtgLearner(this.ecu.maps.byId.get(def.fuel === 'petrol' ? 'boost.wg' : 'boost.vtg')!);
    this.soiSearch = new SoiSearch();
    const w = def.warnings;
    // petrol: the heat-release rate is no limit (knock is checked directly)
    this.soiSearch.limits = { pMaxBar: w.pMaxBar[0], rateBarPerDeg: def.fuel === 'petrol' ? 999 : w.pRiseBarPerDeg[0], egtC: w.egtC[0] + 20 };
    this.lights = new WarningLights(def);
    this.damage = new DamageModel(def);
    this.drive = def.drivetrain ? new Drivetrain(def.drivetrain) : null;
    if (this.drive) this.drive.redline = def.governor.endRpm;
    this.dIn = {
      dt: 0, rpm: 0, running: false, coolantC: 20, oilC: 20, oilPressureBar: 0, mapBarAbs: 1, turboRpm: 0, turboMaxRpm: def.turbo.maxRpm,
      egtC: 20, soiBtdc: 0, mg: 0, torqueNm: 0, pMax: new Float64Array(def.cylinders), tExhC: new Float64Array(def.cylinders), clutchTempC: 0,
      knock: this.knockCyl,
    };
    this.dyno.pullEnd = def.governor.startRpm;
    this.dyno.maxTorque = Math.max(800, Math.round(def.rated.torqueNm * 1.6));
    this.reset(85);
  }

  /** Reset to engine stopped with the given coolant/oil temperature (°C). */
  reset(engineTempC: number): void {
    this.time = 0;
    this.crank = 0;
    this.omega = 0;
    this.fuelEnable = false;
    this.starterOn = false;
    this.keyOn = false;
    this.glowRemaining = 0;
    this.thermal.reset(engineTempC);
    this.turbo.reset(AMB.t);
    this.ecu.reset();
    this.ecu.soiTrim = 0;
    this.soiSearch.cancel();
    this.torqueCycle = 0;
    this.torqueDisplay = 0;
    this.rpmAvg = 0;
    this.tExhAvg = AMB.t;
    this.lambdaAvg = 99;
    this.smokeK = 0;
    this.knockLevel = 0;
    this.knockCyl.fill(0);
    this.afterburnAvg = 0;
    this.lights.reset();
    this.drive?.reset();
    for (const c of this.cylinders) {
      c.p = AMB.p;
      c.closed = false;
      c.hasReport = false;
    }
  }

  get rpm(): number {
    return (this.omega * 30) / Math.PI;
  }

  setKey(on: boolean): void {
    if (on === this.keyOn) return;
    this.keyOn = on;
    if (on) {
      this.glowRemaining = this.ecu.glowTimeFor(this.thermal.coolant);
    } else {
      this.fuelEnable = false;
      this.starterOn = false;
      this.glowRemaining = 0;
    }
  }

  /** START button: crank with fuel enabled until the engine runs */
  start(): void {
    if (!this.keyOn) return;
    if (this.damage.fx.seized) return; // broken: only "Reparieren" helps
    this.fuelEnable = true;
    if (this.rpm < 500) {
      this.everRan = false;
      this.starterOn = true;
      this.starterTime = 0;
    }
  }

  stop(): void {
    this.fuelEnable = false;
    this.starterOn = false;
  }

  /** fuel octane (ROZ), petrol only */
  setRon(ron: number): void {
    this.ron = Math.min(110, Math.max(85, ron));
  }

  setPedal(pct: number): void {
    this.pedal = Math.min(100, Math.max(0, pct));
  }

  setDynoMode(mode: DynoMode): void {
    this.dyno.setMode(mode, this.rpm, this.def.governor.startRpm);
  }

  setDynoTarget(rpm: number): void {
    this.dyno.targetRpm = Math.min(this.def.governor.endRpm, Math.max(800, rpm));
  }

  // --- roller dyno / drivetrain (Phase 3b) ---
  setStand(st: Stand): void {
    if (!this.drive) return;
    this.drive.setStand(st);
    this.dyno.setMode('free', this.rpm, this.def.governor.startRpm);
  }

  setRollerMode(m: RollerMode): void {
    const d = this.drive;
    if (!d || d.stand !== 'roller') return;
    if (m === 'pull') {
      d.setPull(true, this.def.governor.endRpm);
      return;
    }
    if (d.mode === 'pull') d.setPull(false, 0);
    d.mode = m;
    if (m === 'hold') d.targetKmh = Math.max(10, Math.round(d.speedKmh / 5) * 5);
  }

  setRollerTarget(kmh: number): void {
    if (this.drive) this.drive.targetKmh = Math.max(0, Math.min(220, kmh));
  }

  requestGear(g: number): void {
    this.drive?.requestGear(g, this.rpm, this.def.governor.endRpm);
  }

  setClutch(pedal: number): void {
    if (this.drive) this.drive.pedalUser = Math.max(0, Math.min(1, pedal));
  }

  setShiftMode(m: ShiftMode): void {
    // automatic gearbox: the converter lock-up is the "clutch", there is no pedal
    if (this.drive) this.drive.shiftMode = this.def.drivetrain?.transmission === 'automatic' ? 'auto' : m;
  }

  setPullGear(g: number): void {
    if (this.drive) this.drive.pullGear = Math.max(1, Math.min(this.drive.maxGear, g));
  }

  get runState(): RunState {
    if (!this.keyOn) return 'off';
    if (this.starterOn) return 'crank';
    if (this.fuelEnable && this.rpm > 400) return 'run';
    if (this.glowRemaining > 0) return 'glow';
    return 'ready';
  }

  step(dt: number): void {
    const def = this.def;
    const rpm = this.rpm;
    const turbo = this.turbo;
    const thermal = this.thermal;
    const dr = this.drive && this.drive.stand === 'roller' ? this.drive : null;
    const onRoller = !!dr && dr.stand === 'roller';
    const pedalEff = onRoller
      ? dr.phase === 'settle' || dr.phase === 'ramp' ? 100 : dr.liftForShift ? 0 : this.pedal
      : this.dyno.pullActive ? 100 : this.pedal;
    const vLim = def.drivetrain?.speedLimitKmh;
    // electronic top-speed limiter (on the roller in road mode the car "drives")
    const pedalLim = vLim && onRoller ? pedalEff * Math.min(1, Math.max(0, (vLim + 1 - dr.speedKmh) / 3)) : pedalEff;

    // --- glow + starter ---
    if (this.glowRemaining > 0) this.glowRemaining = Math.max(0, this.glowRemaining - dt);
    if (this.starterOn) {
      this.starterTime += dt;
      if (rpm > 650 || this.starterTime > 8 || !this.keyOn) this.starterOn = false;
    }
    const cranking = this.starterOn;

    // --- air estimate for ECU + flows ---
    const ve = lookup2D(def.ve, rpm, turbo.pIm / 1e5);
    const egr = this.ecu.egr;
    const tCharge = turbo.tIm * (1 - egr) + 400 * egr;
    const airKgPerCyl = ((ve * turbo.pIm * this.geo.displacement) / (R_AIR * tCharge)) * (1 - egr);
    this.airMg = airKgPerCyl * 1e6;
    const ei = this.ecuIn;
    ei.rpm = rpm;
    ei.pedal = pedalLim;
    ei.coolantC = thermal.coolant;
    ei.airMgPerCyl = this.airMg;
    ei.mapBarAbs = turbo.pIm / 1e5;
    ei.egtC = thermal.egt;
    ei.fuelEnable = this.fuelEnable && this.keyOn;
    ei.cranking = cranking;
    ei.iatC = turbo.tIm - 273.15;
    ei.lambda = this.lambdaAvg;
    this.ecu.step(dt, ei);
    const pe = this.petrolEcu;
    if (pe) turbo.throttle = pe.throttle;
    const cycles = rpm / 120; // per second per cylinder
    const mAir = airKgPerCyl * def.cylinders * cycles;
    const mFuel = this.ecu.mgActual * 1e-6 * def.cylinders * cycles;

    // --- cylinders ---
    const ctx = this.ctx;
    ctx.rpm = rpm;
    ctx.pIm = turbo.pIm;
    ctx.tIm = turbo.tIm;
    ctx.pEm = turbo.pEm;
    ctx.ve = ve;
    ctx.mg = this.ecu.mgActual;
    ctx.mgCommand = this.ecu.mgCommand;
    ctx.soiBtdc = this.ecu.soiBtdc;
    ctx.pilotSepDeg = this.ecu.pilotSepDeg;
    ctx.egr = this.ecu.egr;
    ctx.injPressureBar = this.ecu.injPressureBar;
    ctx.wallTempK = thermal.coolant + 273.15 + (rpm > 300 ? 110 : 40);
    ctx.misfireTempK = this.glowRemaining > 0 || (cranking && thermal.coolant < 40) ? 650 : 700;
    ctx.noise = this.rng() * 2 - 1;
    if (pe) {
      ctx.ignBtdc = this.ecu.soiBtdc;
      ctx.knockRetard = pe.knockRetard;
      ctx.ron = this.ron;
      ctx.sparkOk = pe.sparkOk;
    }

    const dDeg = (this.omega * dt * 180) / Math.PI;
    const oldCrank = this.crank;
    let newCrank = oldCrank + dDeg;
    if (newCrank >= 720) newCrank -= 720;
    let gasTorque = 0;
    for (let i = 0; i < this.cylinders.length; i++) {
      const c = this.cylinders[i];
      const a = c.localPhi(oldCrank);
      const b = c.localPhi(newCrank);
      if (dDeg > 0) c.step(a, b, dt, ctx);
      gasTorque += c.torque(b);
      if (c.hasReport) {
        c.hasReport = false;
        const r = c.report;
        this.pMaxAvg += (r.pMaxBar - this.pMaxAvg) * 0.25;
        this.tExhAvg += (r.tExhK - this.tExhAvg) * 0.25;
        this.lambdaAvg += ((r.mg > 0.1 ? r.lambda : 99) - this.lambdaAvg) * 0.35;
        if (r.mg <= 0.1) this.lambdaAvg = 99;
        this.injPressure = r.injPressureBar;
        this.pMaxAll += (r.pMaxBar - this.pMaxAll) * 0.25;
        this.rateMaxAll += (r.combustionRateMax - this.rateMaxAll) * 0.25;
        if (pe) {
          pe.onCycle(i, r);
          this.knockCyl[i] += (r.knock - this.knockCyl[i]) * 0.2;
          if (r.knock > this.knockLevel) this.knockLevel = r.knock;
          this.afterburnAvg += (r.afterburn - this.afterburnAvg) * 0.3;
        }
      }
    }
    if (pe) this.knockLevel *= Math.max(0, 1 - dt / 0.5);
    // petrol: no diesel soot; very rich mixtures only darken the exhaust a little
    const smokeTarget = this.lambdaAvg < 50 && rpm > 100 ? (pe ? (this.lambdaAvg < 0.75 ? 0.3 : 0.03) : smokeOpacity(this.lambdaAvg)) : 0;
    this.smokeK += (smokeTarget - this.smokeK) * Math.min(1, dt / 0.3);
    if (rpm < 30) {
      this.tExhAvg += (thermal.coolant + 273.15 - this.tExhAvg) * Math.min(1, dt / 3);
    }

    // --- friction (Chen-Flynn FMEP), cold oil factor ---
    const f = def.friction;
    const sp = 2 * def.stroke * (rpm / 60);
    const coldK = 1 + (f.coldFactor - 1) * Math.min(1, Math.max(0, (90 - thermal.oil) / 90));
    const fmep = (f.a + f.b * this.pMaxAvg + f.c * sp + f.d * sp * sp) * coldK * 1e5;
    const vdTot = this.geo.displacement * def.cylinders;
    const omegaSign = Math.tanh(this.omega / 3);
    const fx = this.damage.fx;
    const frictionTorque = ((fmep * vdTot) / (4 * Math.PI) + 2.5 + fx.frictionNm + (fx.seized ? 450 : 0)) * omegaSign;
    this.frictionPower = frictionTorque * this.omega;

    // --- starter motor (via ring gear) ---
    const starterTorque = cranking ? Math.max(0, 280 * (1 - rpm / 400)) : 0;

    if (dr) {
      // --- roller stand: engine → clutch → gearbox → wheels on the roller ---
      this.dyno.brakeTorque = 0;
      this.omega = dr.step(dt, gasTorque - frictionTorque + starterTorque, this.omega, def.inertia, this.fuelEnable, def.idleRpm);
    } else {
      // --- dyno ---
      this.dyno.step(dt, rpm, this.fuelEnable && rpm > 400);

      // --- crank dynamics ---
      const net = gasTorque - frictionTorque + starterTorque - this.dyno.brakeTorque;
      this.omega += (net / this.totalInertia) * dt;
    }
    if (this.omega < 0) this.omega = 0;
    // --- stall: below ~250 rpm the idle governor cannot catch it any more ---
    if (this.fuelEnable && !cranking) {
      if (rpm > 600) this.everRan = true;
      else if (this.everRan && rpm < 250) {
        this.fuelEnable = false;
        this.everRan = false;
        this.stallCount++;
      }
    }
    this.crank = newCrank;
    this.usage.step(dt, this.runState === 'run', this.drive ? this.drive.speedKmh : 0, !!this.drive && this.drive.stand === 'roller');

    // cycle-averaged brake torque of the engine (what the dyno would measure in steady state)
    this.cycleTorqueAcc += (gasTorque - frictionTorque) * dDeg;
    this.cycleDegAcc += dDeg;
    if (this.cycleDegAcc >= 720) {
      this.torqueCycle = this.cycleTorqueAcc / this.cycleDegAcc;
      this.cycleTorqueAcc = 0;
      this.cycleDegAcc = 0;
    }
    if (rpm < 100) {
      this.torqueCycle = 0;
      this.cycleTorqueAcc = 0;
      this.cycleDegAcc = 0;
    }
    this.torqueDisplay += (this.torqueCycle - this.torqueDisplay) * Math.min(1, dt / 0.15);
    this.rpmAvg += (this.rpm - this.rpmAvg) * Math.min(1, dt / 0.06);

    // --- turbo + thermal ---
    turbo.registerCmd = this.ecu.registerCmd;
    turbo.eBoostCmd = this.ecu.eBoostCmd;
    turbo.step(dt, mAir, mFuel, this.tExhAvg, this.ecu.boostTargetBar, AMB.t, this.ecu.vtgPilot);
    thermal.extraCoolantW = rpm > 300 ? fx.coolantHeatW * Math.min(1, rpm / 2000) : 0;
    thermal.step(dt, mFuel * this.lhv, Math.max(0, this.frictionPower), this.tExhAvg - 273.15, rpm, this.ambientC);

    this.time += dt;
  }

  /** slow bookkeeping (learning, quick tune), called once per worker tick */
  tools(dt: number): void {
    const running = this.runState === 'run';
    // petrol: the wastegate map is over (rpm, boost target) and the controller works on the charge pressure
    const pe = this.petrolEcu;
    this.learner.update(dt, running, this.rpmAvg, pe ? this.ecu.boostTargetBar : this.ecu.mgCommand, this.ecu.boostTargetBar, this.turbo.pCh / 1e5, this.turbo.vtg);
    this.soiSearch.update(dt, this);
    this.updateDamage(dt, running);
  }

  private updateDamage(dt: number, running: boolean): void {
    const x = this.dIn;
    x.dt = dt;
    x.rpm = this.rpmAvg;
    x.running = running;
    x.coolantC = this.thermal.coolant;
    x.oilC = this.thermal.oil;
    x.oilPressureBar = this.thermal.oilPressure;
    x.mapBarAbs = this.turbo.pIm / 1e5;
    x.turboRpm = this.turbo.rpm;
    x.egtC = this.thermal.egt;
    x.soiBtdc = this.ecu.soiBtdc;
    x.mg = this.ecu.mgActual;
    const drv = this.drive;
    x.clutchTempC = drv ? drv.clutchTempC : 0;
    if (drv && drv.ev.gearboxLoad > 0) {
      this.damage.addGearboxLoad(drv.ev.gearboxLoad, drv.ev.gearboxReason, drv.ev.gearboxGear);
      drv.ev.gearboxLoad = 0;
    }
    x.torqueNm = this.torqueDisplay;
    for (let i = 0; i < this.cylinders.length; i++) {
      const r = this.cylinders[i].report;
      x.pMax[i] = running ? r.pMaxBar : 0;
      x.tExhC[i] = running ? r.tExhK - 273.15 : this.thermal.coolant;
    }
    const D = this.damage;
    const wasSeized = D.fx.seized;
    D.update(x);
    const fx = D.fx;
    const clearance = this.geo.clearance;
    for (let i = 0; i < this.cylinders.length; i++) {
      const c = this.cylinders[i];
      c.leak = fx.leak[i];
      c.extraVolume = fx.clearanceAdd[i] * clearance;
      c.burn = fx.burn[i];
    }
    if (this.drive) {
      const dd = this.drive.dmg;
      dd.clutchFactor = fx.clutchFactor;
      dd.damagedGear = fx.damagedGear;
      dd.gearboxStage = fx.gearboxStage;
      dd.gearBroken = fx.gearboxStage >= 2;
    }
    this.turbo.damageEff = fx.turboEff;
    this.turbo.damageFriction = fx.turboFriction;
    if (fx.seized && !wasSeized) {
      this.fuelEnable = false;
      this.starterOn = false;
    }
    // warning lights raised by part loads (≥ 70 % → red on the related light)
    const L = this.lights;
    L.extra.fill(0);
    const n = this.cylinders.length;
    const lvl = (load: number) => (load >= 0.7 ? 2 : load >= 0.5 ? 1 : 0);
    let piston = 0;
    let rod = 0;
    for (let c = 0; c < n; c++) {
      piston = Math.max(piston, D.load[c]);
      rod = Math.max(rod, D.load[n + c]);
    }
    const raise = (id: Parameters<WarningLights['indexOf']>[0], v: number) => {
      const i = L.indexOf(id);
      if (i >= 0 && v > L.extra[i]) L.extra[i] = v;
    };
    raise('EGT', lvl(piston));
    raise('PRESS', lvl(rod));
    raise('PRESS', lvl(D.load[D.iGasket]));
    raise('HOT', lvl(D.load[2 * n]));
    if (D.iTurbo >= 0) raise('LIMIT', lvl(D.load[D.iTurbo]));
    if (D.iValves >= 0) raise('LIMIT', lvl(D.load[D.iValves]));
    raise('BOOST', lvl(D.load[D.iGasket]));
  }

  /** "Reparieren" */
  repair(): void {
    this.damage.repair();
    this.updateDamage(0, false);
    // the engine stopped abruptly: release gas trapped in closed cylinders (new rings/gasket)
    if (this.omega < 1) {
      for (const c of this.cylinders) {
        c.p = AMB.p;
        c.closed = false;
      }
    }
  }

  /** mean peak pressure / pressure rise over the last cycles (all cylinders) */
  get pMaxBar(): number {
    return this.pMaxAll;
  }

  get combRateMax(): number {
    return this.rateMaxAll;
  }

  snapshot(out?: SimSnapshot): SimSnapshot {
    const n = this.cylinders.length;
    const s: SimSnapshot = out ?? {
      t: 0, rpm: 0, rpmInstant: 0, crankDeg: 0, runState: 'off', keyOn: false, glowRemaining: 0, torqueNm: 0, powerPs: 0,
      mapBarAbs: 1, boostBar: 0, boostTargetBar: 1, lambda: 99, lambdaMin: 1.2, soiBtdc: 0, mg: 0,
      injPressureBar: 0, egtC: 20, iatC: 20, coolantC: 20, oilC: 20, oilPressureBar: 0, turboRpm: 0, vtgPos: 0,
      turbo2Rpm: 0, registerPct: 0, eBoostRpm: 0, eBoostPct: 0, railTargetBar: 0,
      pedal: 0, pedalEffective: 0, limiter: 'off', governorActive: false, dynoMode: 'free', dynoTargetRpm: 2000,
      pullRpm: 0, pullFinished: false, pullRamping: false, brakeTorqueNm: 0,
      combRate: new Array<number>(n).fill(0), pEvo: new Array<number>(n).fill(1), misfire: new Array<number>(n).fill(0), load: 0,
      mgActual: 0, airMg: 0, egrPct: 0, pilotSepDeg: 0, injDurationDeg: 0, vtgPilotPct: 0, pMaxBar: 0, combRateMax: 0,
      boostLimitBar: 2.5, boostProtect: false, egtProtect: false, injectorLimit: false, learnOn: false, learnSeconds: 0, qtProgress: -1,
      smokeK: 0, lights: new Array<number>(this.lights.ids.length).fill(0), lightFlash: new Array<number>(this.lights.ids.length).fill(0),
      lightReasons: this.lights.reasons.map(() => ({ text: '', value: 0, limit: 0, unit: '' })), ambientMbar: 1013, ambientC: 20, damageMaxPct: 0,
      damageLoad: new Array<number>(this.damage.parts.length).fill(0), damageStage: new Array<number>(this.damage.parts.length).fill(0),
      seized: false, damageEnabled: true, pistonTempC: new Array<number>(n).fill(20), oilSmoke: 0, waterSmoke: 0,
      stallCount: 0, hours: 0, odometerKm: 0, stand: 'engine', hasDrivetrain: !!this.drive, rollerMode: 'road', shiftMode: 'auto', gear: 0, pullGear: 4,
      clutchPedal: 0, clutchLocked: false, slipPct: 0, clutchTempC: 40, clutchTorqueNm: 0, speedKmh: 0, targetKmh: 60, wheelOmega: 0,
      wheelNm: 0, wheelPs: 0, rollerPhase: '', rollerPullFinished: false, coastC0: 0, coastC1: 0, coastValid: false,
      grindCount: 0, shiftHint: '', shiftHintCount: 0, damagedGear: 0, gearWhine: 0,
      petrol: !!this.petrolEcu, throttlePct: 0, chargeBarAbs: 1, lambdaTarget: 1, clTrimPct: 0, clActive: false, injDutyPct: 0, pulseMs: 0,
      knockRetardMax: 0, knockRetard: new Array<number>(n).fill(0), knockSignal: 0, knockThreshold: 1, knockEvents: 0, knockLevel: 0,
      wgDutyPct: 0, bovOpen: 0, bovFlow: 0, revCut: false, overrunCut: false, afterburn: 0, ron: 98, sparkOk: true,
    };
    const rpm = this.rpm;
    s.t = this.time;
    s.rpm = this.rpmAvg;
    s.rpmInstant = rpm;
    s.crankDeg = this.crank;
    s.runState = this.runState;
    s.keyOn = this.keyOn;
    s.glowRemaining = this.glowRemaining;
    const tq = rpm > 100 ? this.torqueDisplay : 0;
    s.torqueNm = tq;
    s.powerPs = Math.max(0, tq * this.omega * PS_PER_W);
    s.mapBarAbs = this.turbo.pIm / 1e5;
    s.boostBar = (this.turbo.pIm - AMB.p) / 1e5;
    s.boostTargetBar = this.ecu.boostTargetBar - AMB.p / 1e5;
    s.lambda = this.lambdaAvg;
    s.lambdaMin = this.ecu.smokeLambdaMin;
    s.soiBtdc = this.ecu.soiBtdc;
    s.mg = this.ecu.mgCommand;
    s.injPressureBar = this.ecu.mgCommand > 0 ? this.injPressure : 0;
    s.egtC = this.thermal.egt;
    s.iatC = this.turbo.tIm - 273.15;
    s.coolantC = this.thermal.coolant;
    s.oilC = this.thermal.oil;
    s.oilPressureBar = this.thermal.oilPressure;
    s.turboRpm = this.turbo.rpm;
    s.turbo2Rpm = this.turbo.rpm2;
    s.registerPct = this.turbo.register * 100;
    s.eBoostRpm = this.turbo.eRpm;
    s.eBoostPct = this.turbo.ePowerRel * 100;
    s.railTargetBar = this.ecu.railTargetBar;
    s.vtgPos = this.turbo.vtg;
    s.pedal = this.pedal;
    s.pedalEffective = this.dyno.pullActive ? 100 : this.pedal;
    s.limiter = this.ecu.limiter;
    s.governorActive = this.ecu.governorActive;
    s.dynoMode = this.dyno.mode;
    s.dynoTargetRpm = this.dyno.targetRpm;
    s.pullRpm = this.dyno.pullRpm;
    s.pullFinished = this.dyno.pullFinished;
    s.pullRamping = this.dyno.pullRamping;
    this.dyno.pullFinished = false;
    s.brakeTorqueNm = this.dyno.brakeTorque;
    for (let i = 0; i < n; i++) {
      const r = this.cylinders[i].report;
      s.combRate[i] = r.combustionRateMax;
      s.pEvo[i] = r.pEvoBar;
      s.misfire[i] = r.misfire ? 1 : 0;
    }
    s.load = Math.min(1, this.ecu.mgActual / this.maxMg);
    const ecu = this.ecu;
    const on = rpm > 300 && ecu.mgActual > 0;
    s.mgActual = ecu.mgActual;
    s.airMg = rpm > 30 ? this.airMg : 0;
    s.egrPct = on ? ecu.egr * 100 : 0;
    s.pilotSepDeg = ecu.pilotSepDeg;
    s.injDurationDeg = ecu.durationDeg;
    s.vtgPilotPct = (1 - ecu.vtgPilot) * 100;
    s.pMaxBar = on ? this.pMaxAll : 0;
    s.combRateMax = on ? this.rateMaxAll : 0;
    s.boostLimitBar = ecu.boostLimitBar;
    s.boostProtect = ecu.boostProtect;
    s.egtProtect = ecu.egtProtect;
    s.injectorLimit = ecu.injectorLimit;
    s.learnOn = this.learner.on;
    s.learnSeconds = this.learner.seconds;
    s.qtProgress = this.soiSearch.progress;
    s.smokeK = this.smokeK;
    const D = this.damage;
    s.damageMaxPct = D.maxLoadPct;
    for (let i = 0; i < D.parts.length; i++) {
      s.damageLoad[i] = D.load[i];
      s.damageStage[i] = D.stage[i];
    }
    for (let i = 0; i < n; i++) s.pistonTempC[i] = D.pistonTemp[i];
    s.seized = D.fx.seized;
    s.damageEnabled = D.enabled;
    s.oilSmoke = D.fx.oilSmoke;
    s.waterSmoke = D.fx.waterSmoke;
    s.stallCount = this.stallCount;
    s.hours = this.usage.hours;
    s.odometerKm = this.usage.km;
    s.damagedGear = D.fx.damagedGear;
    s.gearWhine = D.fx.gearWhine;
    const dr = this.drive;
    if (dr) {
      s.stand = dr.stand;
      s.rollerMode = dr.mode;
      s.shiftMode = dr.shiftMode;
      s.gear = dr.gear;
      s.pullGear = dr.pullGear;
      s.clutchPedal = dr.pedal;
      s.clutchLocked = dr.locked;
      s.slipPct = this.omega > 1 && dr.gear > 0 && !dr.locked ? Math.min(100, Math.abs(dr.slip / this.omega) * 100) : 0;
      s.clutchTempC = dr.clutchTempC;
      s.clutchTorqueNm = dr.clutchTorque;
      s.speedKmh = dr.speedKmh;
      s.targetKmh = dr.targetKmh;
      s.wheelOmega = dr.omegaW;
      s.wheelNm = dr.stand === 'roller' ? dr.wheelTorqueAvg : 0;
      s.wheelPs = dr.stand === 'roller' ? Math.max(0, dr.wheelTorqueAvg * dr.omegaW * PS_PER_W) : 0;
      s.rollerPhase = dr.phase;
      s.rollerPullFinished = dr.pullFinished;
      dr.pullFinished = false;
      s.coastC0 = dr.coastC0;
      s.coastC1 = dr.coastC1;
      s.coastValid = dr.coastValid;
      s.grindCount = dr.ev.grindCount;
      s.shiftHint = dr.ev.hint;
      s.shiftHintCount = dr.ev.hintCount;
      if (dr.stand === 'roller') s.pedalEffective = dr.phase === 'settle' || dr.phase === 'ramp' ? 100 : dr.liftForShift ? 0 : this.pedal;
    }
    const pe = this.petrolEcu;
    s.chargeBarAbs = this.turbo.pCh / 1e5;
    s.ron = this.ron;
    if (pe) {
      s.throttlePct = pe.throttle * 100;
      s.lambdaTarget = pe.lambdaTarget;
      s.lambdaMin = pe.lambdaTarget;
      s.clTrimPct = pe.clTrim * 100;
      s.clActive = pe.clActive;
      s.injDutyPct = pe.injDutyPct;
      s.pulseMs = pe.pulseMs;
      let kr = 0;
      for (let i = 0; i < n; i++) {
        s.knockRetard[i] = pe.knockRetard[i];
        if (pe.knockRetard[i] > kr) kr = pe.knockRetard[i];
      }
      s.knockRetardMax = kr;
      s.knockSignal = pe.knockSignal;
      s.knockThreshold = pe.knockThreshold;
      s.knockEvents = pe.knockEvents;
      s.knockLevel = this.knockLevel;
      s.wgDutyPct = pe.wgDutyPct;
      s.bovOpen = this.turbo.bovOpen;
      s.bovFlow = this.turbo.bovFlow;
      s.revCut = pe.revCut;
      s.overrunCut = pe.overrunCut;
      s.afterburn = this.afterburnAvg;
      s.sparkOk = pe.sparkOk;
      s.injPressureBar = pe.injPressureBar;
      s.governorActive = pe.revCut;
    }
    s.ambientMbar = AMB.p / 100;
    s.ambientC = AMB.t - 273.15;
    return s;
  }

  /** evaluate the warning lights on a fresh snapshot (once per worker tick) and copy them in */
  updateLights(dt: number, s: SimSnapshot): void {
    const L = this.lights;
    L.update(dt, s, this.smokeK);
    for (let i = 0; i < L.ids.length; i++) {
      s.lights[i] = L.level[i];
      s.lightFlash[i] = L.flash[i];
      const a = L.reasons[i];
      const b = s.lightReasons[i];
      b.text = a.text;
      b.value = a.value;
      b.limit = a.limit;
      b.unit = a.unit;
    }
  }
}
