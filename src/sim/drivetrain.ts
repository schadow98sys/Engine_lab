import type { DrivetrainSpec } from '../data/engines/types';

export type Stand = 'engine' | 'roller';
export type RollerMode = 'road' | 'hold' | 'pull';
export type ShiftMode = 'manual' | 'auto';
/** roller pull phases: settle at start speed, ramp (measure), coast (clutch open, measure losses) */
export type PullPhase = '' | 'settle' | 'ramp' | 'coast';

const G = 9.81;
const RHO_AIR = 1.2;
const RPM = 30 / Math.PI;

/** what the drivetrain needs from the damage model each step (no allocation) */
export interface DrivetrainDamage {
  /** clutch capacity factor (worn clutch slips) */
  clutchFactor: number;
  /** gear that is damaged (1…n, 0 = none) and whether it is broken (cannot be engaged) */
  damagedGear: number;
  gearBroken: boolean;
  gearboxStage: number;
}

/** events for the damage model / audio, read + cleared by EngineSim */
export interface DrivetrainEvents {
  /** gearbox load to add (fraction of "damaged"), with a reason */
  gearboxLoad: number;
  gearboxReason: string;
  gearboxGear: number;
  /** grind / crunch counter (audio one-shots) */
  grindCount: number;
  /** last refused action (UI hint), with a counter so the UI notices repeats */
  hint: string;
  hintCount: number;
}

/**
 * Clutch + manual gearbox + front axle + wheels on a roller dyno (Phase 3b).
 *
 * Two rotating masses joined by the clutch: the engine (crank speed ωe) and the vehicle side,
 * expressed at the wheel (ωw). With the clutch gripping (haften) both turn as one mass and the
 * clutch passes whatever torque is needed up to its capacity; above that, or while the pedal is
 * pressed, it slips (gleiten) and passes its friction torque. The vehicle side carries the wheels,
 * the roller set and – in "road" mode – the car's mass emulated by the roller brake, plus the road
 * load (air + rolling resistance). Gearbox losses: load-dependent efficiency per gear + speed
 * dependent drag. Everything is deterministic.
 */
export class Drivetrain {
  readonly spec: DrivetrainSpec;
  stand: Stand = 'engine';
  mode: RollerMode = 'road';
  shiftMode: ShiftMode = 'auto';
  /** 0 = neutral, 1…n */
  gear = 0;
  /** user clutch pedal 0 (released) … 1 (pressed) */
  pedalUser = 0;
  /** effective pedal (user or automatic clutch) */
  pedal = 0;
  locked = false;
  /** wheel speed (rad/s) */
  omegaW = 0;
  /** clutch friction torque last step (Nm, engine side) and slip (rad/s) */
  clutchTorque = 0;
  slip = 0;
  clutchTempC = 40;
  /** torque on the roller surface, expressed at the wheel (Nm) = what the dyno measures */
  wheelTorque = 0;
  /** brake torque of the roller dyno at the wheel (Nm) */
  brakeTorque = 0;
  /** hold target (km/h) */
  targetKmh = 60;
  /** pull */
  pullGear = 4;
  phase: PullPhase = '';
  pullFinished = false;
  private pullEngineRpm = 0;
  private readonly pullStartRpm = 1400;
  private pullEndRpm = 4400;
  /** engine rpm/s – slower than on the engine dyno (heavier train, like real roller pulls of 10–15 s) */
  private readonly pullRate = 200;
  private settle = 0;
  /** coast-down: least-squares fit of the loss torque at the wheel: L = c0 + c1·ω */
  private coastT = 0;
  private coastStartW = 0;
  private sx = 0;
  private sy = 0;
  private sxx = 0;
  private sxy = 0;
  private sn = 0;
  coastC0 = 0;
  coastC1 = 0;
  coastValid = false;
  /** automatic clutch (shift mode "auto") */
  private shiftT = -1;
  private shiftTo = 0;
  /** gear pops out (damaged gear under load) */
  private popLoadT = 0;
  readonly dmg: DrivetrainDamage = { clutchFactor: 1, damagedGear: 0, gearBroken: false, gearboxStage: 0 };
  readonly ev: DrivetrainEvents = { gearboxLoad: 0, gearboxReason: '', gearboxGear: 0, grindCount: 0, hint: '', hintCount: 0 };
  private brakeI = 0;
  /** engine torque low-passed by the clutch disc's torsion damper (decides grip vs. slip) */
  private teAvg = 0;
  /** wheel torque averaged over ~0.15 s for the display / measurement */
  wheelTorqueAvg = 0;
  /** engine redline (set from the engine data) – over-revving through a downshift hurts the gearbox */
  redline = 4800;
  private overRev = false;
  private readonly rRoller: number;
  /** speed-dependent loss of the roller set itself (bearings, air) at the roller, Nm */
  private readonly rollerDrag = { c0: 1.5, c1: 0.02 };

  constructor(spec: DrivetrainSpec) {
    this.spec = spec;
    this.rRoller = spec.rollerDiameter / 2;
    this.pullGear = spec.pullGear ?? 4;
  }

  /** automatic clutch mid-shift (clutch open): the "driver" lifts off the throttle */
  get liftForShift(): boolean {
    // an automatic only cuts torque for a moment (handled by the short shift), no lift-off
    return this.shiftMode === 'auto' && this.spec.transmission !== 'automatic' && this.shiftT >= 0 && this.shiftT < 0.28 && this.gear > 0;
  }

  get maxGear(): number {
    return this.spec.gears.length;
  }

  ratio(g = this.gear): number {
    return g > 0 ? this.spec.gears[g - 1] * this.spec.finalDrive : 0;
  }

  get speedKmh(): number {
    return this.omegaW * this.spec.tyreRadius * 3.6;
  }

  /** engine rpm that the vehicle side would force in a gear */
  inputRpm(g = this.gear): number {
    return this.omegaW * this.ratio(g) * RPM;
  }

  get wheelPowerKw(): number {
    return (this.wheelTorque * this.omegaW) / 1000;
  }

  reset(): void {
    this.gear = 0;
    this.omegaW = 0;
    this.locked = false;
    this.clutchTorque = 0;
    this.slip = 0;
    this.wheelTorque = 0;
    this.wheelTorqueAvg = 0;
    this.teAvg = 0;
    this.brakeTorque = 0;
    this.brakeI = 0;
    this.phase = '';
    this.pullFinished = false;
    this.shiftT = -1;
    this.popLoadT = 0;
  }

  setStand(s: Stand): void {
    if (s === this.stand) return;
    this.stand = s;
    this.reset();
    this.mode = 'road';
  }

  private hint(text: string): void {
    this.ev.hint = text;
    this.ev.hintCount++;
  }

  private grind(load: number, reason: string, gear: number): void {
    this.ev.grindCount++;
    if (load > 0) {
      this.ev.gearboxLoad += load;
      this.ev.gearboxReason = reason;
      this.ev.gearboxGear = gear;
    }
  }

  /** gear request from the UI (▲ ▼ or a number); returns nothing, results show in the snapshot */
  requestGear(g: number, engineRpm: number, redline: number): void {
    g = Math.max(0, Math.min(this.maxGear, Math.round(g)));
    if (g === this.gear || this.stand !== 'roller' || this.phase !== '') return;
    if (g > 0 && this.dmg.gearBroken && g === this.dmg.damagedGear) {
      this.grind(0, '', g);
      this.hint(`${g}. Gang geht nicht mehr rein – Getriebe kaputt (Reparieren)`);
      return;
    }
    if (this.shiftMode === 'auto') {
      // the automatic clutch refuses a downshift that would over-rev the engine
      if (g > 0 && this.inputRpm(g) > redline) {
        this.hint(`${g}. Gang würde ${this.inputRpm(g).toFixed(0)} rpm ergeben – zu schnell zum Runterschalten`);
        return;
      }
      // a repeated request for the gear that is already being shifted to must not restart the sequence
      if (this.shiftT >= 0 && this.shiftTo === g) return;
      this.shiftTo = g;
      this.shiftT = 0;
      return;
    }
    // manual: only with the clutch pressed (synchronisers need the input shaft free)
    if (this.pedal < 0.85 && g > 0) {
      this.grind(0.12, `Gang ${g} ohne Kupplung eingelegt (Pedal ${(this.pedal * 100).toFixed(0)} %) – die Synchronringe krachen`, g);
      this.hint('Krrrk! Erst Kupplung treten');
      return;
    }
    this.gear = g;
    this.locked = false;
    void engineRpm;
  }

  setPull(on: boolean, redline: number): void {
    if (on) {
      if (this.gear === 0) this.gear = this.pullGear;
      this.pullGear = this.gear;
      this.mode = 'pull';
      this.phase = 'settle';
      this.settle = 0;
      this.pullEndRpm = redline;
      this.pullEngineRpm = this.pullStartRpm;
      this.coastValid = false;
      this.brakeI = 0;
    } else if (this.mode === 'pull') {
      this.mode = 'hold';
      this.phase = '';
    }
  }

  /** clutch capacity for a pedal position (0 released … 1 pressed) */
  capacity(pedal: number): number {
    const c = this.spec.clutch;
    const x = (c.biteStart - pedal) / (c.biteStart - c.biteEnd);
    const s = x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);
    return c.maxTorqueNm * s * this.dmg.clutchFactor;
  }

  private autoClutch(dt: number, engineRpm: number, idleRpm: number): number {
    // automatic gearbox: the clutches inside shift much faster; launch like a torque converter
    // (the engine flares to ~stall speed while the car pulls away)
    const at = this.spec.transmission === 'automatic';
    const tPress = at ? 0.05 : 0.12;
    const tRelease = at ? 0.16 : 0.35;
    // shifting: press quickly, change gear, release smoothly
    if (this.shiftT >= 0) {
      this.shiftT += dt;
      if (this.shiftT < tPress) return Math.min(1, this.shiftT / (tPress * 0.83));
      if (this.gear !== this.shiftTo) {
        this.gear = this.shiftTo;
        this.locked = false;
      }
      // car (nearly) standing: the launch logic below takes over
      if (this.gear > 0 && this.inputRpm() < idleRpm) {
        this.shiftT = -1;
      } else {
        // releasing: the clutch slips the engine onto the new input speed, then closes fully
        const r = (this.shiftT - tPress) / tRelease;
        const c = this.spec.clutch;
        const near = Math.abs(engineRpm - this.inputRpm()) < 250;
        if (r >= 1 && near) this.shiftT = -1;
        const bite = c.biteStart - 0.35 * (c.biteStart - c.biteEnd);
        if (near) return Math.max(0, bite * (1 - r));
        // still slipping after the release time: keep closing (the engine is pulled onto the gear)
        return r < 1 ? Math.max(bite, 1 - r) : Math.max(0, bite * (1 - (r - 1) * 1.5));
      }
    }
    if (this.gear === 0) return 0;
    if (this.locked) {
      // about to stall: open the clutch
      return engineRpm < idleRpm - 150 ? 1 : 0;
    }
    // launch: let the clutch grip as far as the engine speed allows (keeps it above idle)
    const base = at ? Math.max(idleRpm + 50, 1700) : idleRpm + 50;
    const x = (engineRpm - base) / 500;
    const grip = x <= 0 ? 0 : x >= 1 ? 1 : x;
    const c = this.spec.clutch;
    return c.biteStart - grip * (c.biteStart - c.biteEnd);
  }

  /**
   * One physics step on the roller stand.
   * @param te engine torque before the clutch (gas − friction + starter), Nm
   * @param omegaE engine speed (rad/s), je engine inertia
   * @returns new engine speed
   */
  step(dt: number, te: number, omegaE: number, je: number, engineRunning: boolean, idleRpm: number): number {
    const sp = this.spec;
    const rw = sp.tyreRadius;
    const engineRpm = omegaE * RPM;
    this.pedal = this.shiftMode === 'auto' ? this.autoClutch(dt, engineRpm, idleRpm) : this.pedalUser;
    if (this.phase === 'coast') this.pedal = 1;
    const R = this.ratio();
    const eta = this.gear > 0 ? sp.efficiency[this.gear - 1] : 1;
    let cap = this.gear > 0 ? this.capacity(this.pedal) : 0;
    if (this.gear > 0 && this.dmg.damagedGear === this.gear && this.dmg.gearboxStage >= 1 && Math.abs(this.clutchTorque) > 120) {
      // damaged gear under load jumps out after a while
      this.popLoadT += dt;
      if (this.popLoadT > 8) {
        this.popLoadT = 0;
        this.gear = 0;
        cap = 0;
        this.locked = false;
        this.grind(0.05, `${this.dmg.damagedGear}. Gang unter Last rausgesprungen`, this.dmg.damagedGear);
        this.hint(`${this.dmg.damagedGear}. Gang ist rausgesprungen (Getriebe beschädigt)`);
      }
    }

    // money shift: clutch grips while the wheels force the engine far beyond its redline
    if (this.gear > 0 && cap > 50 && this.inputRpm() > this.redline * 1.12) {
      if (!this.overRev) {
        this.overRev = true;
        this.ev.grindCount++;
        this.hint(`Verschaltet! ${this.inputRpm().toFixed(0)} rpm im ${this.gear}. Gang`);
      }
      this.ev.gearboxLoad += 1.2 * dt;
      this.ev.gearboxReason = `Runtergeschaltet und eingekuppelt bei ${this.inputRpm().toFixed(0)} rpm Eingangsdrehzahl (Abregeln ${this.redline} rpm) – Synchronring und Zähne überlastet`;
      this.ev.gearboxGear = this.gear;
    } else this.overRev = false;

    // --- vehicle-side inertia and loads at the wheel ---
    const rollerToWheel = rw / this.rRoller;
    const road = this.mode === 'road';
    const jTrain = sp.inertia.wheels + sp.inertia.gearboxInput * R * R;
    let jv = jTrain + sp.inertia.roller * rollerToWheel * rollerToWheel;
    if (road) jv += sp.massKg * rw * rw;
    const w = this.omegaW;
    const dir = Math.tanh(w / 0.5);
    const v = w * rw;
    // losses before the roller surface: gearbox/axle drag, tyre flexing
    const drag = (sp.dragNm.c0 + sp.dragNm.c1 * w) * dir;
    let tyre: number;
    let outside: number;
    if (road) {
      // the dyno emulates the road: rolling resistance of the whole car + air drag
      tyre = 0;
      outside = (sp.rollRoad * sp.massKg * G + 0.5 * RHO_AIR * sp.cwA * v * v) * rw * dir;
    } else {
      tyre = sp.rollRoller * sp.massKg * G * sp.drivenAxleShare * rw * dir;
      outside = this.rollerDragAtWheel(w) * dir;
    }
    this.brakeTorque = this.rollerBrake(dt, engineRpm);
    const lw = drag + tyre + outside + this.brakeTorque;

    // --- clutch: grip or slip ---
    // the torsion damper in the disc smooths the firing pulses; grip is decided on that torque
    this.teAvg += (te - this.teAvg) * Math.min(1, dt / 0.03);
    let tc = 0;
    let twheel = 0;
    let aw = 0;
    if (this.locked && cap > 0.5) {
      // one mass: acceleration of the whole train, torque the clutch has to pass
      let e = eta;
      aw = (te * R * e - lw) / (jv + je * R * R * e);
      tc = te - je * R * aw;
      if (tc < 0) {
        e = 1 / eta;
        aw = (te * R * e - lw) / (jv + je * R * R * e);
        tc = te - je * R * aw;
      }
      // torque the clutch must hold on average (damper-filtered engine torque)
      const tcAvg = this.teAvg - je * R * ((this.teAvg * R * e - lw) / (jv + je * R * R * e));
      if (Math.abs(tcAvg) <= cap) {
        this.omegaW = Math.max(0, w + aw * dt);
        omegaE = this.omegaW * R;
        this.clutchTorque = tc;
        this.slip = 0;
        twheel = tc * R * e;
        this.setWheelTorque(dt, twheel - drag - tyre - jTrain * ((this.omegaW - w) / dt));
        this.clutchHeat(dt, 0);
        this.coast(dt, w);
        return omegaE;
      }
      this.locked = false;
    }
    if (cap > 0.5) {
      const s = omegaE - w * R;
      tc = cap * Math.tanh(s / 1.5);
      this.slip = s;
    } else {
      this.locked = false;
      this.slip = this.gear > 0 ? omegaE - w * R : 0;
    }
    this.clutchTorque = tc;
    twheel = this.gear > 0 ? tc * R * (tc >= 0 ? eta : 1 / eta) : 0;
    aw = (twheel - lw) / jv;
    this.omegaW = Math.max(0, w + aw * dt);
    omegaE = Math.max(0, omegaE + ((te - tc) / je) * dt);
    // grip again once both sides run together and the clutch can hold
    if (cap > 0.5 && this.gear > 0 && Math.abs(omegaE - this.omegaW * R) < 0.4 && Math.abs(this.teAvg) < cap * 0.95) {
      this.locked = true;
      // conserve momentum when the two sides join
      const jOut = jv / (R * R);
      const om = (omegaE * je + this.omegaW * R * jOut) / (je + jOut);
      omegaE = om;
      this.omegaW = om / R;
    }
    this.setWheelTorque(dt, twheel - drag - tyre - jTrain * ((this.omegaW - w) / dt));
    this.clutchHeat(dt, Math.abs(tc * this.slip));
    this.coast(dt, w);
    void engineRunning;
    return omegaE;
  }

  private setWheelTorque(dt: number, t: number): void {
    this.wheelTorque = t;
    this.wheelTorqueAvg += (t - this.wheelTorqueAvg) * Math.min(1, dt / 0.15);
  }

  /** roller set bearings + air, expressed at the wheel (known dyno calibration) */
  private rollerDragAtWheel(w: number): number {
    const rr = this.spec.tyreRadius / this.rRoller;
    return (this.rollerDrag.c0 + this.rollerDrag.c1 * w * rr) * rr;
  }

  private clutchHeat(dt: number, powerW: number): void {
    const c = this.spec.clutch;
    const cool = c.coolingWK * (1 + this.omegaW * 0.05) * (this.clutchTempC - 40);
    this.clutchTempC += ((powerW - cool) / c.heatCapacityJK) * dt;
  }

  /** eddy-current roller brake: hold = PI on speed, pull = ramp in engine rpm, road = none (mass emulated) */
  private rollerBrake(dt: number, engineRpm: number): number {
    if (this.mode === 'road' || this.phase === 'coast') {
      this.brakeI = 0;
      return 0;
    }
    const rw = this.spec.tyreRadius;
    let targetW = (this.targetKmh / 3.6) / rw;
    if (this.mode === 'hold' && targetW < 0.1 && this.omegaW < 0.3) {
      // standing still: brake released (a brake cannot push the roller backwards)
      this.brakeI = 0;
      return 0;
    }
    if (this.mode === 'pull') {
      const R = this.ratio(this.pullGear);
      if (this.phase === 'settle') {
        if (engineRpm >= this.pullStartRpm - 150) this.settle += dt;
        if (this.settle >= 1.5) this.phase = 'ramp';
      } else if (this.phase === 'ramp') {
        this.pullEngineRpm += this.pullRate * dt;
        if (this.pullEngineRpm >= this.pullEndRpm) {
          this.phase = 'coast';
          this.coastT = 0;
          this.coastStartW = this.omegaW;
          this.sx = this.sy = this.sxx = this.sxy = this.sn = 0;
          this.brakeI = 0;
          return 0;
        }
      }
      targetW = this.pullEngineRpm / RPM / R;
    }
    const err = this.omegaW - targetW;
    this.brakeI += 60 * err * dt;
    if (this.brakeI < 0) this.brakeI = 0;
    if (this.brakeI > 3000) this.brakeI = 3000;
    let t = 120 * err + this.brakeI;
    if (t < 0) t = 0;
    if (t > 3000) t = 3000;
    return t;
  }

  /** coast-down after the pull: deceleration × inertia = losses; linear fit over speed */
  private coast(dt: number, wBefore: number): void {
    if (this.phase !== 'coast') return;
    this.coastT += dt;
    const sp = this.spec;
    const rr = sp.tyreRadius / this.rRoller;
    // clutch open: gearbox input still turns with the wheels (gear engaged)
    const R = this.ratio();
    const jv = sp.inertia.wheels + sp.inertia.roller * rr * rr + sp.inertia.gearboxInput * R * R;
    const a = (this.omegaW - wBefore) / dt;
    // sample at 100 Hz equivalent: accumulate every step (deterministic)
    // the roller's own drag is known from the dyno calibration and not part of the car's losses
    const lossT = -a * jv - this.rollerDragAtWheel(0.5 * (this.omegaW + wBefore));
    const w = 0.5 * (this.omegaW + wBefore);
    this.sx += w;
    this.sy += lossT;
    this.sxx += w * w;
    this.sxy += w * lossT;
    this.sn++;
    if (this.coastT >= 10 || this.omegaW < this.coastStartW * 0.55) {
      const n = this.sn;
      const den = n * this.sxx - this.sx * this.sx;
      if (n > 10 && den > 1e-6) {
        this.coastC1 = (n * this.sxy - this.sx * this.sy) / den;
        this.coastC0 = (this.sy - this.coastC1 * this.sx) / n;
        this.coastValid = true;
      }
      this.phase = '';
      this.mode = 'hold';
      this.targetKmh = 0;
      this.pullFinished = true;
    }
  }

  /** loss torque at the wheel from the coast-down fit */
  lossAt(omegaW: number): number {
    return this.coastValid ? Math.max(0, this.coastC0 + this.coastC1 * omegaW) : 0;
  }
}
