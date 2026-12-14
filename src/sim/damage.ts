import type { EngineDefinition } from '../data/engines/types';

/**
 * Damage model (deterministic, no dice):
 * every part has a load D (0 … 2) that is integrated over time from physical quantities.
 *   D ≥ 0.5 → warning, D ≥ 1 → damaged (stage 1), D ≥ 2 → failed (stage 2).
 * Rates follow creep / fatigue laws: nothing happens below the endurance limit, above it the
 * rate rises steeply (Arrhenius-like for temperature, Wöhler/Miner for pressure cycles).
 * Thermal parts (piston) recover slowly while clearly below their limit and not yet damaged;
 * fatigue (rods, turbo, gasket) never recovers – like the real thing.
 */
export type PartKind = 'piston' | 'rod' | 'bearing' | 'turbo' | 'gasket' | 'valves' | 'gearbox' | 'clutch';

export interface PartInfo {
  id: string;
  kind: PartKind;
  /** 0-based cylinder for per-cylinder parts */
  cyl: number;
  label: string;
}

export function damageParts(def: EngineDefinition): PartInfo[] {
  const out: PartInfo[] = [];
  for (let c = 0; c < def.cylinders; c++) out.push({ id: `piston_${c + 1}`, kind: 'piston', cyl: c, label: `Kolben Zyl. ${c + 1}` });
  for (let c = 0; c < def.cylinders; c++) out.push({ id: `rod_${c + 1}`, kind: 'rod', cyl: c, label: `Pleuel Zyl. ${c + 1}` });
  out.push({ id: 'bearing', kind: 'bearing', cyl: -1, label: 'Pleuellager' });
  // naturally aspirated Builder engines have no charger
  if (def.aspiration !== 'na') out.push({ id: 'turbo', kind: 'turbo', cyl: -1, label: 'Turbolader' });
  out.push({ id: 'gasket', kind: 'gasket', cyl: -1, label: 'Zylinderkopfdichtung' });
  // valve float only for engines with a known float speed (Builder: from cam lift and springs)
  if (def.damage.limits?.valveFloatRpm) out.push({ id: 'valves', kind: 'valves', cyl: -1, label: 'Ventiltrieb' });
  if (def.drivetrain) {
    out.push({ id: 'gearbox', kind: 'gearbox', cyl: -1, label: 'Getriebe' });
    out.push({ id: 'clutch', kind: 'clutch', cyl: -1, label: 'Kupplung' });
  }
  return out;
}

/** what the damage model needs to read per update (filled by EngineSim, no allocation) */
export interface DamageInputs {
  dt: number;
  rpm: number;
  running: boolean;
  coolantC: number;
  oilC: number;
  oilPressureBar: number;
  mapBarAbs: number;
  turboRpm: number;
  turboMaxRpm: number;
  egtC: number;
  soiBtdc: number;
  mg: number;
  torqueNm: number;
  /** per cylinder: last cycle peak pressure (bar) and exhaust gas temp (°C) */
  pMax: Float64Array;
  tExhC: Float64Array;
  /** clutch lining temperature (°C), 0 if no drivetrain */
  clutchTempC: number;
  /** petrol: per cylinder knock intensity (smoothed over the last cycles, 0 = none) */
  knock: Float64Array;
}

export interface DamageEvent {
  partId: string;
  label: string;
  stage: 1 | 2;
  /** short headline, e.g. "Kolben Zyl. 3 angeschmolzen" */
  title: string;
  /** why: aggregated cause (values at the worst moment, time above limit) */
  reason: string;
  /** engine stops (rod broken, bearing seized) */
  fatal: boolean;
}

interface Worst {
  value: number;
  rpm: number;
  mg: number;
  soi: number;
  egt: number;
  pmax: number;
  boost: number;
  torque: number;
  coolant: number;
  oil: number;
}

/** limits – see docs/PLAN_PHASE3.md §4 and the README for where the numbers come from */
export const LIMITS = {
  /** piston crown temperature where creep starts (°C), rate scale */
  pistonOnsetC: 370,
  pistonScaleC: 15,
  pistonRateDiv: 400,
  /** crown temp model: coolant + a·(EGT − coolant) + b·max(0, pmax − 140) */
  pistonA: 0.36,
  pistonB: 0.5,
  pistonTau: 8,
  /** conrod: fatigue above this peak pressure (bar), instant buckling above bend (bar) */
  rodFatigueBar: 185,
  rodBendBar: 235,
  rodCycles: 375,
  /** bent rod breaks at this pressure (bar) */
  rodBreakBentBar: 200,
  /** bearing: oil temperature / oil pressure under load */
  bearingOilC: 140,
  bearingMinOilBar: 1.0,
  /** turbo: overspeed fatigue from 100 %, burst at 114 % */
  turboFatigueRel: 1.0,
  turboBurstRel: 1.14,
  turboHotC: 850,
  /** gasket: peak pressure, boost (bar abs), coolant */
  gasketBar: 190,
  gasketBoostAbs: 2.6,
  gasketCoolantC: 115,
  /** clutch lining: wear starts above this temperature (°C) */
  clutchOnsetC: 250,
  /**
   * petrol knock: the pressure waves erode the piston crown / top land and heat it.
   * Light knock (< onset, what the knock control allows for a moment) does nothing.
   */
  knockOnset: 0.08,
  knockRate: 0.9,
  knockHeatC: 500,
  /** over-revving (Builder engines set these; presets: never reached) */
  rodMaxRpm: Infinity,
  valveFloatRpm: Infinity,
};

/** effects for the physics / audio, derived from the stages (read by EngineSim each step) */
export interface DamageEffects {
  /** per cylinder: fraction of trapped mass lost over a cycle (blow-by / gasket leak) */
  leak: Float64Array;
  /** per cylinder: extra clearance volume as fraction of the nominal clearance (bent rod) */
  clearanceAdd: Float64Array;
  /** per cylinder: fraction of the fuel that burns (holed piston → almost nothing) */
  burn: Float64Array;
  /** turbo: efficiency factor and bearing friction factor */
  turboEff: number;
  turboFriction: number;
  /** extra heat into the coolant (W) – combustion gas through the gasket */
  coolantHeatW: number;
  /** extra friction torque (Nm) – damaged bearing */
  frictionNm: number;
  /** blue (oil) and white (coolant) smoke 0..1 */
  oilSmoke: number;
  waterSmoke: number;
  /** audio: bearing knock 0..1 on cylinder knockCyl, turbo grind 0..1, gasket hiss 0..1 on hissCyl */
  knock: number;
  knockCyl: number;
  turboGrind: number;
  hiss: number;
  hissCyl: number;
  /** engine seized / broken: cannot run until repaired */
  seized: boolean;
  /** drivetrain: clutch capacity factor, damaged gear (1…n) and gearbox stage */
  clutchFactor: number;
  damagedGear: number;
  gearboxStage: number;
  /** audio: gearbox whine 0..1 (damaged bearings/teeth) */
  gearWhine: number;
}

export class DamageModel {
  readonly parts: PartInfo[];
  /** load D per part (0 … 2) */
  readonly load: Float64Array;
  readonly stage: Uint8Array;
  /**
   * slow wear per part (0 … 1) from the persistent engine state (Phase 4a foundation). Acts as a
   * pre-load: the stage follows acute load + wear. Stays 0 until the Service phase lets parts age.
   */
  readonly wear: Float64Array;
  /** seconds above the onset per part, worst moment */
  private readonly overTime: Float64Array;
  private readonly worst: Worst[];
  readonly pistonTemp: Float64Array;
  /** a cylinder's piston load came (also) from knock – for the damage report */
  private readonly knockSeen: Uint8Array;
  private readonly petrol: boolean;
  readonly fx: DamageEffects;
  /** damage switched off: loads and warnings still run, stages never advance */
  enabled = true;
  readonly events: DamageEvent[] = [];
  /** increments on every fatal failure (audio clank trigger) */
  failCount = 0;
  failureText = '';
  private readonly n: number;
  private readonly heatFactor: readonly number[];
  /** limits of this engine (LIMITS + engine-specific strength) */
  readonly L: typeof LIMITS;
  /** part indices (-1 = none) */
  readonly iTurbo: number;
  readonly iGasket: number;
  readonly iValves: number;
  readonly iGearbox: number;
  readonly iClutch: number;
  /** last gearbox abuse (reason text + gear) for the report */
  private gearboxReason = '';
  private gearboxGear = 0;
  private clutchWorstC = 0;

  constructor(def: EngineDefinition) {
    this.parts = damageParts(def);
    this.n = def.cylinders;
    this.iTurbo = this.parts.findIndex((p) => p.kind === 'turbo');
    this.iGasket = this.parts.findIndex((p) => p.kind === 'gasket');
    this.iValves = this.parts.findIndex((p) => p.kind === 'valves');
    this.iGearbox = this.parts.findIndex((p) => p.kind === 'gearbox');
    this.iClutch = this.parts.findIndex((p) => p.kind === 'clutch');
    const np = this.parts.length;
    this.load = new Float64Array(np);
    this.stage = new Uint8Array(np);
    this.wear = new Float64Array(np);
    this.overTime = new Float64Array(np);
    this.worst = this.parts.map(() => ({ value: 0, rpm: 0, mg: 0, soi: 0, egt: 0, pmax: 0, boost: 0, torque: 0, coolant: 0, oil: 0 }));
    this.pistonTemp = new Float64Array(this.n).fill(90);
    this.knockSeen = new Uint8Array(this.n);
    this.petrol = def.fuel === 'petrol';
    // deterministic per-cylinder cooling differences (inner cylinders run hotter in an inline-4)
    this.heatFactor = def.damage.cylinderHeat;
    this.L = { ...LIMITS, ...def.damage.limits };
    this.fx = {
      leak: new Float64Array(this.n), clearanceAdd: new Float64Array(this.n), burn: new Float64Array(this.n).fill(1),
      turboEff: 1, turboFriction: 1, coolantHeatW: 0, frictionNm: 0, oilSmoke: 0, waterSmoke: 0,
      knock: 0, knockCyl: 0, turboGrind: 0, hiss: 0, hissCyl: 0, seized: false,
      clutchFactor: 1, damagedGear: 0, gearboxStage: 0, gearWhine: 0,
    };
  }

  /** damaged gear (for saving the state) */
  get damagedGearNo(): number {
    return this.gearboxGear;
  }

  /** gearbox abuse from the drivetrain (grinding, over-revving downshift) */
  addGearboxLoad(amount: number, reason: string, gear: number): void {
    if (this.iGearbox < 0 || amount <= 0) return;
    this.load[this.iGearbox] += amount;
    this.gearboxReason = reason;
    if (gear > 0) this.gearboxGear = gear;
    this.overTime[this.iGearbox]++;
  }

  /** "Reparieren": everything back to new */
  repair(): void {
    this.load.fill(0);
    this.stage.fill(0);
    this.overTime.fill(0);
    this.gearboxGear = 0;
    this.gearboxReason = '';
    this.clutchWorstC = 0;
    for (const w of this.worst) w.value = 0;
    this.pistonTemp.fill(90);
    this.knockSeen.fill(0);
    this.failureText = '';
    this.events.length = 0;
    this.applyEffects();
  }

  /** restore a saved state (persisted across reloads) */
  restore(load: number[], stage: number[], failureText: string, gearboxGear = 0): void {
    this.gearboxGear = gearboxGear;
    for (let i = 0; i < this.parts.length; i++) {
      this.load[i] = load[i] ?? 0;
      this.stage[i] = stage[i] ?? 0;
    }
    this.failureText = failureText;
    this.applyEffects();
  }

  /** set wear from the engine state (by part id); unknown ids are ignored */
  setWear(byId: Readonly<Record<string, { wear: number }>>): void {
    for (let i = 0; i < this.parts.length; i++) this.wear[i] = Math.min(1, Math.max(0, byId[this.parts[i].id]?.wear ?? 0));
  }

  get maxLoadPct(): number {
    let m = 0;
    for (let i = 0; i < this.load.length; i++) m = Math.max(m, this.load[i]);
    return Math.min(200, m * 100);
  }

  private note(i: number, v: number, x: DamageInputs): void {
    this.overTime[i] += x.dt;
    const w = this.worst[i];
    if (v >= w.value) {
      w.value = v;
      w.rpm = x.rpm;
      w.mg = x.mg;
      w.soi = x.soiBtdc;
      w.egt = x.egtC;
      w.pmax = x.pMax[0];
      for (let c = 1; c < this.n; c++) w.pmax = Math.max(w.pmax, x.pMax[c]);
      w.boost = x.mapBarAbs;
      w.torque = x.torqueNm;
      w.coolant = x.coolantC;
      w.oil = x.oilC;
    }
  }

  update(x: DamageInputs): void {
    const L = this.L;
    const n = this.n;
    const dt = x.dt;
    const cyclesPerCyl = (x.rpm / 120) * dt;

    // --- pistons: crown temperature (first order), creep above onset ---
    for (let c = 0; c < n; c++) {
      const egt = x.running ? x.tExhC[c] : x.coolantC;
      const kn = x.running ? x.knock[c] : 0;
      const target = x.coolantC + (L.pistonA * (egt - x.coolantC) + L.pistonB * Math.max(0, x.pMax[c] - 140) + L.knockHeatC * kn) * this.heatFactor[c];
      this.pistonTemp[c] += (target - this.pistonTemp[c]) * Math.min(1, dt / L.pistonTau);
      const tc = this.pistonTemp[c];
      const i = c;
      if (kn > L.knockOnset) {
        // continuous heavy knock: erosion of the crown edge, scales with the knock energy
        this.load[i] += (kn - L.knockOnset) * L.knockRate * dt;
        this.knockSeen[c] = 1;
        this.note(i, tc, x);
      }
      if (tc > L.pistonOnsetC) {
        const rate = (Math.exp((tc - L.pistonOnsetC) / L.pistonScaleC) - 1) / L.pistonRateDiv;
        this.load[i] += rate * dt;
        this.note(i, tc, x);
      } else if (this.stage[i] === 0 && tc < L.pistonOnsetC - 20) {
        this.load[i] = Math.max(0, this.load[i] - 0.002 * dt);
      }
    }

    // --- conrods: Miner fatigue above the endurance pressure, buckling above the bend pressure ---
    for (let c = 0; c < n; c++) {
      const i = n + c;
      const p = x.running ? x.pMax[c] : 0;
      if (p > L.rodFatigueBar && cyclesPerCyl > 0) {
        const s = (p - L.rodFatigueBar) / (L.rodBendBar - L.rodFatigueBar);
        this.load[i] += ((s * s * s) / L.rodCycles) * cyclesPerCyl;
        this.note(i, p, x);
      }
      if (p > L.rodBendBar && this.load[i] < 1) {
        this.load[i] = 1; // buckled at once
        this.note(i, p, x);
      }
      // over-revving: the inertia force stretches the rod (big end bolts, small end) – all rods alike
      if (x.running && x.rpm > L.rodMaxRpm) {
        const so = (x.rpm - L.rodMaxRpm) / (0.08 * L.rodMaxRpm);
        this.load[i] += ((so * so) / 8) * dt;
        this.note(i, p, x);
      }
      // a bent rod is weaker: it breaks when loaded again
      if (this.stage[i] >= 1 && p > L.rodBreakBentBar) {
        this.load[i] += 0.5 * dt;
        this.note(i, p, x);
      }
    }

    // --- bearing: hot oil / low oil pressure under load ---
    {
      const i = 2 * n;
      let r = 0;
      if (x.oilC > L.bearingOilC) r += (x.oilC - L.bearingOilC) / 10 / 60;
      if (x.running && x.rpm > 1800 && x.mg > 15 && x.oilPressureBar < L.bearingMinOilBar) r += (L.bearingMinOilBar - x.oilPressureBar) / 30;
      if (r > 0) {
        this.load[i] += r * dt;
        this.note(i, x.oilC, x);
      }
    }

    // --- turbo: overspeed fatigue, burst, hot turbine ---
    if (this.iTurbo >= 0) {
      const i = this.iTurbo;
      const rel = x.turboRpm / x.turboMaxRpm;
      let r = 0;
      if (rel > L.turboFatigueRel) {
        const s = (rel - L.turboFatigueRel) / 0.05;
        r += (s * s) / 40;
      }
      if (x.egtC > L.turboHotC) r += (x.egtC - L.turboHotC) / 50 / 120;
      if (r > 0) {
        this.load[i] += r * dt;
        this.note(i, rel * 100, x);
      }
      if (rel > L.turboBurstRel) {
        this.load[i] = Math.max(this.load[i], 2);
        this.note(i, rel * 100, x);
      }
    }

    // --- valve train: valves float above the spring limit and hit the pistons ---
    if (this.iValves >= 0 && x.rpm > L.valveFloatRpm) {
      const i = this.iValves;
      const sv = (x.rpm - L.valveFloatRpm) / (0.05 * L.valveFloatRpm);
      this.load[i] += ((0.15 + sv * sv) / 4) * dt;
      this.note(i, x.rpm, x);
    }

    // --- head gasket: peak pressure, boost, overheating ---
    {
      const i = this.iGasket;
      let pm = 0;
      for (let c = 0; c < n; c++) pm = Math.max(pm, x.running ? x.pMax[c] : 0);
      let r = 0;
      if (pm > L.gasketBar) {
        const s = (pm - L.gasketBar) / 30;
        r += (s * s) / 90;
      }
      if (x.running && x.mapBarAbs > L.gasketBoostAbs) {
        const s = (x.mapBarAbs - L.gasketBoostAbs) / 0.4;
        r += (s * s) / 120;
      }
      if (x.coolantC > L.gasketCoolantC) r += (x.coolantC - L.gasketCoolantC) / 10 / 60;
      if (r > 0) {
        this.load[i] += r * dt;
        this.note(i, pm, x);
      }
    }

    // --- clutch: lining wears fast once it is overheated by slipping ---
    if (this.iClutch >= 0 && x.clutchTempC > this.L.clutchOnsetC) {
      const sct = (x.clutchTempC - this.L.clutchOnsetC) / 40;
      this.load[this.iClutch] += ((sct * sct) / 60) * dt;
      this.clutchWorstC = Math.max(this.clutchWorstC, x.clutchTempC);
      this.overTime[this.iClutch] += dt;
    }

    // --- stages ---
    for (let i = 0; i < this.parts.length; i++) {
      if (this.load[i] > 2.2) this.load[i] = 2.2;
      const eff = this.load[i] + this.wear[i];
      const want = eff >= 2 ? 2 : eff >= 1 ? 1 : 0;
      if (!this.enabled) {
        // sandbox: loads + warnings run, but nothing breaks (cap just below damage)
        if (this.load[i] + this.wear[i] > 0.99) this.load[i] = Math.max(0, 0.99 - this.wear[i]);
        continue;
      }
      if (want > this.stage[i]) {
        // stage 1 → 2 must pass through 1 (no jumps) except instant failures
        this.stage[i] = want;
        this.events.push(this.describe(i, want as 1 | 2));
      }
    }
    this.applyEffects();
  }

  private describe(i: number, stage: 1 | 2): DamageEvent {
    const p = this.parts[i];
    const w = this.worst[i];
    const t = this.overTime[i];
    const at = this.petrol
      ? `bei ${w.rpm.toFixed(0)} rpm, ${w.boost.toFixed(2)} bar abs, Zündung ${w.soi.toFixed(1)}° v.OT`
      : `bei ${w.rpm.toFixed(0)} rpm, ${w.mg.toFixed(1)} mg/Hub, Spritzbeginn ${w.soi.toFixed(1)}° v.OT`;
    let title = '';
    let reason = '';
    let fatal = false;
    switch (p.kind) {
      case 'piston':
        title = stage === 1 ? `${p.label} angeschmolzen` : `${p.label}: Loch im Kolbenboden`;
        if (this.knockSeen[p.cyl]) {
          title = stage === 1 ? `${p.label}: Klopfschaden (Feuersteg angefressen)` : `${p.label}: Kolben durch Klopfen zerstört`;
          reason = `Dauerhaftes Klopfen ${at}: Die Druckwellen fressen die Kolbenkante weg und heizen den Boden auf (~${w.value.toFixed(0)} °C). Zu früh gezündet, zu viel Ladedruck, zu heiße Ladeluft oder zu wenig Oktan.`;
          break;
        }
        reason = `Kolbenboden bis ~${w.value.toFixed(0)} °C (Grenze ${this.L.pistonOnsetC} °C), ${t.toFixed(0)} s darüber. Ursache: Abgastemperatur ${w.egt.toFixed(0)} °C und Spitzendruck ${w.pmax.toFixed(0)} bar ${at}.`;
        break;
      case 'rod':
        fatal = stage === 2;
        title = stage === 1 ? `${p.label} verbogen` : `${p.label} gebrochen – Motor aus`;
        reason = w.rpm > this.L.rodMaxRpm
          ? `Überdreht: ${w.rpm.toFixed(0)} rpm, das Pleuel hält nur ~${this.L.rodMaxRpm.toFixed(0)} rpm aus (Massenkräfte reißen am Pleuelauge und an den Lagerschrauben).`
          : `Spitzendruck bis ${w.value.toFixed(0)} bar (Dauerfestigkeit ${this.L.rodFatigueBar}, Knickgrenze ${this.L.rodBendBar} bar) – das ist „zu viel Drehmoment“: ${w.torque.toFixed(0)} Nm ${at}.`;
        break;
      case 'bearing':
        fatal = stage === 2;
        title = stage === 1 ? 'Pleuellager ausgeschlagen (Klopfen)' : 'Pleuellager gefressen – Motor aus';
        reason = `Öltemperatur bis ${w.oil.toFixed(0)} °C (Grenze ${this.L.bearingOilC} °C), Kühlmittel ${w.coolant.toFixed(0)} °C, ${t.toFixed(0)} s über der Grenze. Der Ölfilm reißt ab.`;
        break;
      case 'turbo':
        title = stage === 1 ? 'Turbolader: Lager beschädigt' : 'Turbolader zerstört';
        reason = w.value > 100
          ? `Wellendrehzahl bis ${w.value.toFixed(0)} % der Nenndrehzahl (Ladedruck ${w.boost.toFixed(2)} bar abs), ${t.toFixed(0)} s überdreht. Abgastemperatur ${w.egt.toFixed(0)} °C.`
          : `Abgastemperatur bis ${w.egt.toFixed(0)} °C vor der Turbine (Grenze ${this.L.turboHotC} °C), ${t.toFixed(0)} s darüber.`;
        break;
      case 'valves':
        fatal = stage === 2;
        title = stage === 1 ? 'Ventil verbogen (Ventil hat den Kolben geküsst)' : 'Ventil abgerissen – Motor aus';
        reason = `Drehzahl bis ${w.value.toFixed(0)} rpm, die Ventilfedern schaffen nur ~${this.L.valveFloatRpm.toFixed(0)} rpm: Die Ventile flattern, schließen nicht mehr rechtzeitig und schlagen auf den Kolben (${t.toFixed(1)} s überdreht).`;
        break;
      case 'gearbox': {
        const g = this.gearboxGear;
        title = stage === 1 ? `Getriebe: ${g}. Gang beschädigt (Synchronring/Zähne)` : `Getriebe: ${g}. Gang zerstört`;
        reason = `${this.gearboxReason}. ${stage === 1 ? 'Der Gang heult und springt unter Last raus.' : 'Der Gang lässt sich nicht mehr einlegen.'}`;
        break;
      }
      case 'clutch':
        title = stage === 1 ? 'Kupplung verbrannt – rutscht durch' : 'Kupplung zerstört – kein Kraftschluss';
        reason = `Belag bis ~${this.clutchWorstC.toFixed(0)} °C (Verschleiß ab ${this.L.clutchOnsetC} °C), ${t.toFixed(0)} s überhitzt – zu lange schleifen lassen.`;
        break;
      case 'gasket':
        title = stage === 1 ? 'Zylinderkopfdichtung undicht' : 'Zylinderkopfdichtung durchgebrannt';
        reason = `Spitzendruck bis ${w.pmax.toFixed(0)} bar (Grenze ${this.L.gasketBar}), Ladedruck ${w.boost.toFixed(2)} bar abs, Kühlmittel ${w.coolant.toFixed(0)} °C ${at}.`;
        break;
    }
    if (fatal) {
      this.failCount++;
      this.failureText = title;
    }
    return { partId: p.id, label: p.label, stage, title, reason, fatal };
  }

  /** stage → physical / audio effects */
  private applyEffects(): void {
    const n = this.n;
    const fx = this.fx;
    fx.leak.fill(0);
    fx.clearanceAdd.fill(0);
    fx.burn.fill(1);
    fx.oilSmoke = 0;
    fx.waterSmoke = 0;
    fx.seized = false;
    for (let c = 0; c < n; c++) {
      const sp = this.stage[c];
      if (sp === 1) {
        fx.leak[c] += 0.25;
        fx.burn[c] = 0.85;
        fx.oilSmoke += 0.3;
      } else if (sp === 2) {
        fx.leak[c] += 0.85;
        fx.burn[c] = 0.05;
        fx.oilSmoke += 0.8;
      }
      const sr = this.stage[n + c];
      if (sr >= 1) fx.clearanceAdd[c] = 0.18; // ~19.5:1 → ~16.7:1 in that cylinder
      if (sr === 2) fx.seized = true;
    }
    const sb = this.stage[2 * n];
    fx.knock = sb === 1 ? 0.6 : sb === 2 ? 1 : this.load[2 * n] > 0.7 ? (this.load[2 * n] - 0.7) / 0.3 * 0.25 : 0;
    fx.frictionNm = sb === 1 ? 4 : 0;
    if (sb === 2) fx.seized = true;
    // knocking cylinder: the one with the most loaded rod (deterministic)
    let kc = 0;
    for (let c = 1; c < n; c++) if (this.load[n + c] > this.load[n + kc]) kc = c;
    fx.knockCyl = kc;
    const st = this.iTurbo >= 0 ? this.stage[this.iTurbo] : 0;
    fx.turboEff = st === 1 ? 0.78 : st === 2 ? 0.12 : 1;
    fx.turboFriction = st === 1 ? 6 : st === 2 ? 40 : 1;
    fx.turboGrind = st === 1 ? 0.5 : st === 2 ? 1 : 0;
    if (st >= 1) fx.oilSmoke += st === 1 ? 0.25 : 0.6;
    const sg = this.stage[this.iGasket];
    // gasket leaks next to the hottest cylinder (highest piston temperature)
    let hc = 0;
    for (let c = 1; c < n; c++) if (this.pistonTemp[c] > this.pistonTemp[hc]) hc = c;
    if (sg > 0 && fx.hiss === 0) fx.hissCyl = hc;
    fx.hiss = sg === 1 ? 0.5 : sg === 2 ? 1 : 0;
    if (sg >= 1) {
      fx.leak[fx.hissCyl] += sg === 1 ? 0.12 : 0.5;
      fx.coolantHeatW = sg === 1 ? 3000 : 10000;
      fx.waterSmoke = sg === 1 ? 0.35 : 0.9;
    } else fx.coolantHeatW = 0;
    // valve train: a bent valve leaks in the cylinder that over-revved worst (deterministic: highest piston temp)
    const sv = this.iValves >= 0 ? this.stage[this.iValves] : 0;
    if (sv >= 1) {
      fx.leak[hc] += 0.45;
      fx.burn[hc] = Math.min(fx.burn[hc], 0.5);
      fx.knock = Math.max(fx.knock, 0.4);
    }
    if (sv === 2) fx.seized = true;
    for (let c = 0; c < n; c++) fx.leak[c] = Math.min(0.92, fx.leak[c]);
    fx.oilSmoke = Math.min(1, fx.oilSmoke);
    // drivetrain
    const gb = this.iGearbox >= 0 ? this.stage[this.iGearbox] : 0;
    fx.gearboxStage = gb;
    fx.damagedGear = gb > 0 ? this.gearboxGear : 0;
    fx.gearWhine = gb === 1 ? 0.6 : gb === 2 ? 1 : this.iGearbox >= 0 && this.load[this.iGearbox] > 0.5 ? 0.2 : 0;
    const cs = this.iClutch >= 0 ? this.stage[this.iClutch] : 0;
    fx.clutchFactor = cs === 1 ? 0.55 : cs === 2 ? 0.12 : 1;
  }
}
