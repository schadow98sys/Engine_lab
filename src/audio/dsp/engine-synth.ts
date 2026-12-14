import { AF } from '../../app/protocol';
import type { SoundProfile } from '../../data/engines/types';
import { Biquad, DcBlocker, DelayLine, Noise, OnePoleLP, Resonator, Smoother } from './filters';
import { Room } from './reverb';

export interface SynthEngineConfig {
  cylinders: number;
  /** crank angle (deg) of each cylinder's firing TDC within 720° */
  firingOffsets: number[];
  evoDeg: number;
  ivcDeg: number;
  evcDeg: number;
  runnerLengths: number[];
  downpipe: number;
  midpipe: number;
  tailpipe: number;
  /** 'pumpe-duese' | 'common-rail-solenoid' | 'common-rail-piezo' | 'distributor-pump' */
  injection: string;
  turboBlades: number;
  /** 1 = inline (one collector), 2 = V (one collector per bank, merged at the turbine) */
  banks: number;
  /** bank index per cylinder (0-based cylinder order) */
  bankOf: number[];
  /** downpipe length per bank (m) */
  bankDownpipes: number[];
  /** camshaft drive: toothed belt hiss or chain whir */
  valvetrain: 'belt' | 'chain';
  /** nominal engine air flow (kg/s) for intake/whoosh loudness */
  flowRef: number;
  turboRefRpm: number;
  /** register twin turbo / electric compressor: blades (0 = not fitted) */
  turbo2Blades: number;
  turbo2RefRpm: number;
  eBoostBlades: number;
  eBoostMaxRpm: number;
  /** teeth of the driving gear per forward gear (gear whine) */
  meshTeeth: number[];
  /** spark ignition: no diesel nail; blow-off valve, knock ping, exhaust pops, DI injector ticks */
  petrol?: boolean;
}

export type ProfileKey = keyof SoundProfile;
export const PROFILE_KEYS: ProfileKey[] = [
  'master', 'exhaust', 'exhaustDepth', 'exhaustResonance', 'intake', 'nail', 'pdTick',
  'turboWhistle', 'turboWhoosh', 'mechanical', 'starter', 'reverb',
];

const MAX_CYL = 16;
const MAX_BANKS = 2;
const C_HOT = 520; // m/s speed of sound in the hot manifold
const C_COOL = 420; // m/s in the cooler tail pipe

function hardnessOf(injection: string): number {
  switch (injection) {
    case 'pumpe-duese': return 1.3;
    case 'distributor-pump': return 1.1;
    case 'common-rail-solenoid': return 0.75;
    case 'common-rail-piezo': return 0.5;
    // spark ignition: smooth premixed burn, no diesel knock
    case 'petrol-port': return 0.12;
    case 'petrol-direct': return 0.15;
    default: return 1;
  }
}

/**
 * Physically inspired engine sound synthesis. Pure TypeScript, no DOM: runs in the
 * AudioWorklet, in unit tests and in the offline recording analysis.
 *
 * Signal flow: per-cylinder exhaust pulses (triggered at the real EVO crank angle)
 * → runner waveguides → scattering junction (collector) → turbine (lowpass + reflection)
 * → tail pipe resonance → muffler → radiation. Plus diesel knock, unit-injector ticks,
 * valve train, intake, turbo whistle/whoosh, starter, and a dyno-cell room.
 */
export class EngineSynth {
  readonly sr: number;
  private cfg: SynthEngineConfig;
  private hardness = 1.3;

  // inputs from the simulation (latest frame + smoothed values)
  private readonly frame = new Float32Array(AF.SIZE);
  private readonly rpm: Smoother;
  private readonly load: Smoother;
  private readonly boost: Smoother;
  private readonly turboRpm: Smoother;
  private readonly airflow: Smoother;
  private readonly starter: Smoother;
  private readonly vtg: Smoother;
  private readonly pem: Smoother;
  private readonly fade: Smoother;

  // profile gains (smoothed)
  private readonly gains: Record<ProfileKey, Smoother>;
  private depthApplied = -1;
  private resonanceApplied = -1;

  // crank
  private theta = 0; // 0..720
  private readonly prevPhi = new Float64Array(MAX_CYL);

  // exhaust pulses
  private readonly pulseA = new Float64Array(MAX_CYL);
  private readonly pulseEr = new Float64Array(MAX_CYL);
  private readonly pulseEd = new Float64Array(MAX_CYL);
  private readonly pulseKr = new Float64Array(MAX_CYL);
  private readonly pulseKd = new Float64Array(MAX_CYL);

  // waveguide
  private readonly runFwd: DelayLine[] = [];
  private readonly runBwd: DelayLine[] = [];
  private readonly runLen = new Float64Array(MAX_CYL);
  private readonly runIn = new Float64Array(MAX_CYL);
  private readonly runArr = new Float64Array(MAX_CYL);
  private readonly runLoss: OnePoleLP[] = [];
  private readonly downFwd: DelayLine[] = [];
  private readonly downBwd: DelayLine[] = [];
  private readonly downLen = new Float64Array(MAX_BANKS);
  private readonly bankScatter = new Float64Array(MAX_BANKS);
  private readonly bankIn = new Float64Array(MAX_BANKS);
  private readonly bankJ = new Float64Array(MAX_BANKS);
  private readonly bankFrom = new Float64Array(MAX_BANKS);
  private readonly turbineLp: Biquad;
  private readonly turbineReflLp: OnePoleLP;
  private readonly pipe: DelayLine;
  private pipeLen = 0;
  private readonly pipeLp: OnePoleLP;
  private pipeFb = 0;
  private readonly mufflerLp: Biquad;
  private readonly mufflerLp2: Biquad;
  private readonly mufflerBody: Biquad;
  private readonly mufflerScoop: Biquad;
  private readonly radiationHp: Biquad;
  // body: low shelf for weight, high shelf so the exhaust isn't buzzy, structure-borne thump
  private readonly bodyShelf: Biquad;
  private readonly airShelf: Biquad;
  private readonly thumpLp: Biquad;
  private readonly thumpLp2: Biquad;
  // fixed per-cylinder differences (real engines are never perfectly even → half orders, "lumpy")
  private readonly cylGain = new Float64Array(MAX_CYL);
  private readonly cylDeg = new Float64Array(MAX_CYL);
  private readonly cylNail = new Float64Array(MAX_CYL);
  // combustion roar: broadband noise burst of every combustion (grows with load)
  private readonly roarHp: Biquad;
  private readonly roarLp: Biquad;
  private roarEnv = 0;

  // diesel knock (modal block resonances)
  private readonly nailRes: Resonator[] = [];
  private readonly nailBurstHp: Biquad;
  private nailBurst = 0;
  private nailBurstAmp = 0;
  private nailExc = 0;

  // unit injector tick
  private readonly tickRes: Resonator[] = [];
  private readonly tickBp: Biquad;
  private tickBurst = 0;
  private tickAmp = 0;
  private tickExc = 0;

  // valve train + belt
  private readonly valveRes: Resonator[] = [];
  private valveExc = 0;
  private readonly beltBp: Biquad;
  private readonly chainBp: Biquad;
  private chainPhase = 0;

  // intake + turbo
  private readonly intakeBp: Biquad;
  private readonly intakeLp: Biquad;
  // induction roar: each intake stroke pulls a pressure wave through the airbox (low, periodic)
  private readonly intakeRes: Resonator[] = [];
  private intakeExc = 0;
  private readonly whooshBp1: Biquad;
  private readonly whooshBp2: Biquad;
  private whistlePhase = 0;
  private readonly whistleJitter: OnePoleLP;
  private readonly turboFreq: Smoother;
  // second (register) turbo + electric compressor (4.0 TDI)
  private readonly turbo2Rpm: Smoother;
  private readonly turbo2Freq: Smoother;
  private whistle2Phase = 0;
  private readonly eRpm: Smoother;
  private readonly ePow: Smoother;
  private ePhase = 0;
  private eMotorPhase = 0;

  // damage (phase 3): bearing knock, turbo grind, gasket hiss, failure clank
  private readonly knockRes: Resonator[] = [];
  private knockExc = 0;
  private readonly knockAmt: Smoother;
  private readonly grindAmt: Smoother;
  private readonly hissAmt: Smoother;
  private readonly grindBp: Biquad;
  private readonly grindBp2: Biquad;
  private grindPhase = 0;
  private readonly hissHp: Biquad;
  private hissEnv = 0;
  private hissTarget = 0;
  private readonly hissLp: Biquad;
  private lastFail = -1;
  private clank = 0;
  private readonly clankLp: Biquad;

  // drivetrain on the roller (phase 3b): gear whine, tyre/roller noise, clutch slip, grinding shift
  private readonly dtOn: Smoother;
  private readonly inRpm: Smoother;
  private readonly gearLoad: Smoother;
  private readonly kmh: Smoother;
  private readonly slipAmt: Smoother;
  private readonly whineDmg: Smoother;
  private readonly meshF: Smoother;
  private meshPhase = 0;
  private readonly tyreBp: Biquad;
  private readonly tyreLp: Biquad;
  private readonly slipBp: Biquad;
  private readonly crunchBp: Biquad;
  private readonly crunchBp2: Biquad;
  private crunchEnv = 0;
  private crunchTarget = 0;
  private crunchPhase = 0;
  private lastGrind = -1;

  // petrol (phase 4b): blow-off valve, knock ping, exhaust pops, DI injector ticks
  private readonly bovAmt: Smoother;
  private readonly bovSlow: Smoother;
  private readonly bovBp: Biquad;
  private readonly bovHp: Biquad;
  private readonly pingRes: Resonator[] = [];
  private pingExc = 0;
  private lastKnockEvents = -1;
  private popEnv = 0;
  private popTarget = 0;
  private readonly popLp: Biquad;
  private readonly diRes: Resonator;
  private diExc = 0;

  // starter
  private starterPhase = 0;
  private readonly starterLp: Biquad;
  private readonly starterGear: Biquad;

  private readonly noise = new Noise(12345);
  private readonly noise2 = new Noise(777);
  private readonly dc: DcBlocker;
  private readonly room: Room;
  private muted = false;

  constructor(sr: number, cfg: SynthEngineConfig, profile: SoundProfile) {
    this.sr = sr;
    this.cfg = cfg;
    const s = (t: number, v = 0) => new Smoother(sr, t, v);
    this.rpm = s(0.03);
    this.load = s(0.03);
    this.boost = s(0.05);
    this.turboRpm = s(0.05);
    this.airflow = s(0.04);
    this.starter = s(0.02);
    this.vtg = s(0.1, 0.5);
    this.pem = s(0.05, 1);
    this.fade = s(0.08, 0);
    this.turboFreq = s(0.04);
    this.gains = {} as Record<ProfileKey, Smoother>;
    for (const k of PROFILE_KEYS) this.gains[k] = s(0.03, profile[k]);

    for (let i = 0; i < MAX_CYL; i++) {
      this.runFwd.push(new DelayLine(0.012 * sr));
      this.runBwd.push(new DelayLine(0.012 * sr));
      this.runLoss.push(new OnePoleLP(sr).set(6000));
    }
    for (let b = 0; b < MAX_BANKS; b++) {
      this.downFwd.push(new DelayLine(0.03 * sr));
      this.downBwd.push(new DelayLine(0.03 * sr));
    }
    this.turbineLp = new Biquad(sr);
    this.turbineReflLp = new OnePoleLP(sr).set(2500);
    this.pipe = new DelayLine(0.05 * sr);
    this.pipeLp = new OnePoleLP(sr).set(1800);
    this.mufflerLp = new Biquad(sr);
    this.mufflerLp2 = new Biquad(sr);
    this.mufflerBody = new Biquad(sr);
    this.mufflerScoop = new Biquad(sr).peaking(1100, 1.2, -4);
    this.radiationHp = new Biquad(sr).highpass(28, 0.7);
    this.bodyShelf = new Biquad(sr).lowshelf(180, 2);
    this.roarHp = new Biquad(sr).highpass(280, 0.6);
    this.roarLp = new Biquad(sr).lowpass(7000, 0.6);
    this.airShelf = new Biquad(sr).highshelf(1800, -2);
    this.thumpLp = new Biquad(sr).lowpass(260, 0.8);
    this.thumpLp2 = new Biquad(sr).lowpass(420, 0.6);
    const rnd = new Noise(4242);
    for (let i = 0; i < MAX_CYL; i++) {
      this.cylGain[i] = 1 + 0.08 * rnd.next();
      this.cylDeg[i] = 3.5 * rnd.next();
      // injector/compression spread: each cylinder knocks a bit differently (real recordings show
      // strong half orders up to the 12th order at diesel idle)
      this.cylNail[i] = 1 + 0.6 * rnd.next();
    }

    const nailModes: [number, number][] = [[950, 0.007], [1550, 0.006], [2300, 0.0045], [3300, 0.003], [4600, 0.002], [6400, 0.0012]];
    for (const [f, d] of nailModes) this.nailRes.push(new Resonator(sr).set(f, d));
    this.nailBurstHp = new Biquad(sr).highpass(1200, 0.6);

    this.tickRes.push(new Resonator(sr).set(5200, 0.001), new Resonator(sr).set(2700, 0.0022));
    this.tickBp = new Biquad(sr).bandpass(3800, 1.5);

    this.valveRes.push(new Resonator(sr).set(1700, 0.0025), new Resonator(sr).set(3900, 0.0012));
    this.beltBp = new Biquad(sr).bandpass(1800, 4);
    this.chainBp = new Biquad(sr).bandpass(1200, 2.5);

    this.intakeBp = new Biquad(sr).bandpass(300, 1.2);
    this.intakeLp = new Biquad(sr).lowpass(900, 0.7);
    this.intakeRes.push(new Resonator(sr).set(155, 0.012), new Resonator(sr).set(390, 0.006));
    this.whooshBp1 = new Biquad(sr).bandpass(1100, 0.9);
    this.whooshBp2 = new Biquad(sr).bandpass(2600, 1.4);
    this.whistleJitter = new OnePoleLP(sr).set(3);
    this.turbo2Rpm = s(0.05);
    this.turbo2Freq = s(0.04);
    this.eRpm = s(0.03);
    this.ePow = s(0.03);

    // rod knock: heavy metallic hit, low-mid block modes
    this.knockRes.push(new Resonator(sr).set(620, 0.012), new Resonator(sr).set(1450, 0.008), new Resonator(sr).set(2900, 0.004));
    this.knockAmt = s(0.15);
    this.grindAmt = s(0.3);
    this.hissAmt = s(0.3);
    this.grindBp = new Biquad(sr).bandpass(2400, 2.5);
    this.grindBp2 = new Biquad(sr).bandpass(5200, 3);
    this.hissHp = new Biquad(sr).highpass(2500, 0.7);
    this.hissLp = new Biquad(sr).lowpass(7000, 0.7);
    this.clankLp = new Biquad(sr).lowpass(2500, 0.8);

    this.dtOn = s(0.15);
    this.inRpm = s(0.03);
    this.gearLoad = s(0.05);
    this.kmh = s(0.05);
    this.slipAmt = s(0.04);
    this.whineDmg = s(0.3);
    this.meshF = s(0.03);
    this.tyreBp = new Biquad(sr).bandpass(420, 0.9);
    this.tyreLp = new Biquad(sr).lowpass(1400, 0.7);
    this.slipBp = new Biquad(sr).bandpass(900, 1.4);
    this.crunchBp = new Biquad(sr).bandpass(3200, 2.2);
    this.crunchBp2 = new Biquad(sr).bandpass(1300, 3);

    this.bovAmt = s(0.012);
    this.bovSlow = s(0.35);
    this.bovBp = new Biquad(sr).bandpass(3200, 0.7);
    this.bovHp = new Biquad(sr).highpass(900, 0.7);
    // knock: first circumferential gas modes of an ~81 mm bore (≈ 6.5 / 10.8 kHz) ringing in the block
    this.pingRes.push(new Resonator(sr).set(6500, 0.0035), new Resonator(sr).set(10800, 0.002), new Resonator(sr).set(4300, 0.003));
    this.popLp = new Biquad(sr).lowpass(2600, 0.7);
    this.diRes = new Resonator(sr).set(7800, 0.0009);

    this.starterLp = new Biquad(sr).lowpass(1800, 0.7);
    this.starterGear = new Biquad(sr).bandpass(2600, 2);

    this.dc = new DcBlocker(sr, 12);
    this.room = new Room(sr);
    this.configure(cfg);
  }

  configure(cfg: SynthEngineConfig): void {
    this.cfg = cfg;
    this.hardness = hardnessOf(cfg.injection);
    for (let i = 0; i < cfg.cylinders; i++) {
      this.runLen[i] = Math.max(2, ((cfg.runnerLengths[i] ?? 0.35) / C_HOT) * this.sr);
    }
    const nb = Math.max(1, Math.min(MAX_BANKS, cfg.banks));
    for (let b = 0; b < MAX_BANKS; b++) {
      this.downLen[b] = Math.max(2, Math.min(0.029 * this.sr, ((cfg.bankDownpipes[b] ?? cfg.downpipe) / C_HOT) * this.sr));
      let n = 0;
      for (let c = 0; c < cfg.cylinders; c++) if ((nb > 1 ? cfg.bankOf[c] : 0) === b) n++;
      // scattering junction: N runners + 1 downpipe of equal impedance
      this.bankScatter[b] = 2 / (n + 1);
    }
    this.pipeLen = Math.max(2, ((2 * (cfg.midpipe + cfg.tailpipe)) / C_COOL) * this.sr);
    this.depthApplied = -1;
    this.resonanceApplied = -1;
  }

  setProfile(p: Partial<SoundProfile>): void {
    for (const k of PROFILE_KEYS) {
      const v = p[k];
      if (typeof v === 'number' && Number.isFinite(v)) this.gains[k].target = v;
    }
  }

  setMuted(m: boolean): void {
    this.muted = m;
  }

  /** new simulation frame (copied, no allocation) */
  setFrame(f: ArrayLike<number>): void {
    const fr = this.frame;
    const n = Math.min(fr.length, f.length);
    for (let i = 0; i < n; i++) fr[i] = f[i];
    this.rpm.target = fr[AF.RPM];
    this.load.target = fr[AF.LOAD];
    this.boost.target = Math.max(0, fr[AF.BOOST]);
    this.turboRpm.target = fr[AF.TURBO_RPM];
    this.turbo2Rpm.target = fr[AF.TURBO2_RPM];
    this.eRpm.target = fr[AF.EBOOST_RPM];
    this.ePow.target = fr[AF.EBOOST_POWER];
    this.airflow.target = fr[AF.AIRFLOW];
    this.starter.target = fr[AF.STARTER];
    this.vtg.target = fr[AF.VTG];
    this.pem.target = fr[AF.PEM];
    this.knockAmt.target = fr[AF.KNOCK];
    this.grindAmt.target = fr[AF.TURBO_GRIND];
    this.hissAmt.target = fr[AF.HISS];
    const fail = fr[AF.FAIL];
    if (this.lastFail >= 0 && fail > this.lastFail) this.clank = 1;
    this.lastFail = fail;
    this.dtOn.target = fr[AF.DT_ON];
    this.inRpm.target = fr[AF.IN_RPM];
    this.gearLoad.target = fr[AF.GEAR_LOAD];
    this.kmh.target = fr[AF.KMH];
    this.slipAmt.target = fr[AF.SLIP];
    this.whineDmg.target = fr[AF.WHINE_DMG];
    const g = fr[AF.GEAR] | 0;
    // mesh frequency of the engaged gear pair: input shaft speed × teeth of the driving gear
    const mt = this.cfg.meshTeeth;
    if (g > 0 && mt.length > 0) this.meshF.target = (fr[AF.IN_RPM] / 60) * mt[Math.min(mt.length, g) - 1];
    this.bovAmt.target = fr[AF.BOV_FLOW];
    const ke = fr[AF.KNOCK_EVENTS];
    if (this.lastKnockEvents >= 0 && ke > this.lastKnockEvents) this.pingExc += Math.min(1.5, 0.25 + 3 * fr[AF.KNOCK_LEVEL]);
    this.lastKnockEvents = ke;
    const grind = fr[AF.GRIND];
    if (this.lastGrind >= 0 && grind > this.lastGrind) this.crunchTarget = 1;
    this.lastGrind = grind;
  }

  private updateTone(depth: number, resonance: number): void {
    if (Math.abs(depth - this.depthApplied) > 0.002) {
      this.depthApplied = depth;
      const fc = 2600 - 2000 * Math.min(1, Math.max(0, depth));
      this.mufflerLp.lowpass(fc, 0.75);
      this.mufflerLp2.lowpass(fc * 1.6, 0.6);
      this.mufflerBody.peaking(75, 1.0, 9 * depth);
    }
    if (Math.abs(resonance - this.resonanceApplied) > 0.002) {
      this.resonanceApplied = resonance;
      this.pipeFb = 0.15 + 0.6 * Math.min(1, Math.max(0, resonance));
    }
  }

  /** Render n samples into left/right buffers. */
  process(outL: Float32Array, outR: Float32Array, n: number): void {
    const cfg = this.cfg;
    const nc = cfg.cylinders;
    const sr = this.sr;
    const fr = this.frame;
    const g = this.gains;
    this.fade.target = this.muted ? 0 : 1;
    this.updateTone(g.exhaustDepth.target, g.exhaustResonance.target);
    const vtgNow = this.vtg.value;
    this.turbineLp.lowpass(900 + 2600 * vtgNow, 0.6);
    const reflT = 0.55 - 0.3 * vtgNow;
    const running = fr[AF.RUNNING] > 0.5;
    const rpmTarget = this.rpm.target;
    const evo = cfg.evoDeg;
    const ivc = cfg.ivcDeg;
    const evc = cfg.evcDeg;
    const nailDeg = 4; // combustion noise shortly after TDC
    const tickDeg = 700; // unit-injector plunger hit ~20° BTDC
    const nb = Math.max(1, Math.min(MAX_BANKS, cfg.banks));
    const bankOf = cfg.bankOf;
    const mergeG = nb > 1 ? Math.SQRT1_2 : 1;
    const chain = cfg.valvetrain === 'chain';
    const hasT2 = cfg.turbo2Blades > 0;
    const hasE = cfg.eBoostBlades > 0;
    const petrol = !!cfg.petrol;
    const di = cfg.injection === 'petrol-direct';
    const afterburn = fr[AF.AFTERBURN];

    for (let s = 0; s < n; s++) {
      const rpm = this.rpm.next();
      const load = this.load.next();
      const boost = this.boost.next();
      const trpm = this.turboRpm.next();
      const air = this.airflow.next();
      const starter = this.starter.next();
      this.vtg.next();
      const pem = this.pem.next();
      const fade = this.fade.next();
      const gMaster = g.master.next();
      const gExh = g.exhaust.next();
      g.exhaustDepth.next();
      g.exhaustResonance.next();
      const gIntake = g.intake.next();
      const gNail = g.nail.next();
      const gTick = g.pdTick.next();
      const gWhistle = g.turboWhistle.next();
      const gWhoosh = g.turboWhoosh.next();
      const gMech = g.mechanical.next();
      const gStarter = g.starter.next();
      const gRev = g.reverb.next();
      const knockA = this.knockAmt.next();
      const grindA = this.grindAmt.next();
      const hissA = this.hissAmt.next();
      const knockCyl = fr[AF.KNOCK_CYL] | 0;
      const hissCyl = fr[AF.HISS_CYL] | 0;

      // --- crank angle ---
      const dDeg = (rpm * 6) / sr;
      let th = this.theta + dDeg;
      if (th >= 720) th -= 720;
      this.theta = th;
      const spinning = rpm > 20 && rpmTarget > 5;

      // --- per cylinder events ---
      const tauD = Math.max(0.0006, 30 / Math.max(60, rpm * 6)) * sr;
      for (let c = 0; c < nc; c++) {
        let phi = th - cfg.firingOffsets[c] - this.cylDeg[c];
        if (phi < 0) phi += 720;
        const prev = this.prevPhi[c];
        this.prevPhi[c] = phi;
        if (!spinning) continue;
        if (crossed(prev, phi, evo)) {
          const pEvo = fr[AF.PEVO + c];
          const drive = Math.max(0.05, pEvo - 0.8 * pem);
          // cycle-to-cycle variation: larger when light/idle (unstable burn), small under load
          const cv = 0.05 + 0.09 * (1 - Math.min(1, load * 1.5));
          const amp = Math.pow(drive, 0.8) * (running ? 1 : 0.6) * this.cylGain[c] * (1 + cv * this.noise2.next());
          this.pulseA[c] = amp;
          this.pulseEr[c] = 1;
          this.pulseEd[c] = 1;
          this.pulseKr[c] = Math.exp(-1 / (0.00032 * sr));
          this.pulseKd[c] = Math.exp(-1 / tauD);
          // late combustion still burning when the valve opens: the gas ignites in the manifold → pop
          if (petrol && afterburn > 0.03 && this.noise2.next() * 0.5 + 0.5 < Math.min(0.9, afterburn * 4)) {
            this.popTarget = Math.min(1.2, this.popTarget + 0.3 + afterburn * 2 * (0.6 + 0.4 * Math.abs(this.noise.next())));
          }
        }
        // DI: solenoid injector opens during the intake stroke (~60° after TDC of gas exchange)
        if (di && running && fr[AF.MG] > 0.3 && crossed(prev, phi, 420)) this.diExc += 0.6 + 0.4 * Math.min(1, fr[AF.MG] / 60);
        if (running && fr[AF.MG] > 0.3 && fr[AF.MISFIRE + c] < 0.5 && crossed(prev, phi, nailDeg)) {
          const rate = fr[AF.COMB_RATE + c];
          const x = Math.max(0, (rate - 1.0) / 6);
          const a = this.hardness * this.cylNail[c] * Math.pow(Math.min(x, 1.6), 0.6) * (0.75 + 0.5 * Math.abs(this.noise2.next()));
          this.nailExc += a;
          this.roarEnv += (0.25 + 0.75 * load) * this.cylNail[c] * Math.min(1.5, 0.5 + x);
          this.nailBurst = 0.0018 * sr;
          this.nailBurstAmp = a * 0.5;
        }
        if (this.hardness > 1.2 && crossed(prev, phi, tickDeg)) {
          // without fuel (overrun) the plunger moves but builds no pressure: barely audible
          const a = (0.12 + 0.88 * Math.min(1, fr[AF.MG] / 30)) * (0.6 + 0.4 * Math.min(1, rpm / 3000));
          this.tickExc += a;
          this.tickBurst = 0.0004 * sr;
          this.tickAmp = a;
        }
        if (crossed(prev, phi, ivc) || crossed(prev, phi, evc)) this.valveExc += 0.3 + Math.min(1, rpm / 5000);
        if (crossed(prev, phi, 450)) this.intakeExc += 1;
        // worn big-end bearing: the rod slaps at each TDC (load reversal), loudest off-load
        if (knockA > 0.001 && c === knockCyl && (crossed(prev, phi, 2) || crossed(prev, phi, 362))) {
          this.knockExc += knockA * (0.55 + 0.45 * (1 - load)) * (0.6 + 0.4 * Math.min(1, rpm / 2500)) * (0.9 + 0.2 * Math.abs(this.noise2.next()));
        }
        // leaking head gasket: gas blows out during the power stroke of that cylinder
        if (hissA > 0.001 && c === hissCyl && crossed(prev, phi, 6)) this.hissTarget = hissA * (0.4 + 0.6 * load);
      }

      // --- exhaust pulses into runners ---
      for (let b = 0; b < nb; b++) this.bankIn[b] = 0;
      for (let c = 0; c < nc; c++) {
        let p = 0;
        if (this.pulseA[c] > 0) {
          p = this.pulseA[c] * (1 - this.pulseEr[c]) * this.pulseEd[c];
          this.pulseEr[c] *= this.pulseKr[c];
          this.pulseEd[c] *= this.pulseKd[c];
          if (this.pulseEd[c] < 1e-4) this.pulseA[c] = 0;
        }
        this.runIn[c] = p;
        const arr = this.runFwd[c].read(this.runLen[c]) * 0.98;
        this.runArr[c] = arr;
        this.bankIn[nb > 1 ? bankOf[c] : 0] += arr;
      }
      // one collector per bank (V engines: each bank only "hears" its own cylinders' uneven rhythm)
      let atTurbine = 0;
      for (let b = 0; b < nb; b++) {
        const fromDown = this.downBwd[b].read(this.downLen[b]) * 0.97;
        this.bankFrom[b] = fromDown;
        this.bankJ[b] = this.bankScatter[b] * (this.bankIn[b] + fromDown);
        atTurbine += this.downFwd[b].read(this.downLen[b]);
      }
      atTurbine *= mergeG;
      for (let c = 0; c < nc; c++) {
        this.runBwd[c].push(this.bankJ[nb > 1 ? bankOf[c] : 0] - this.runArr[c]);
        const back = this.runLoss[c].process(this.runBwd[c].read(this.runLen[c]));
        this.runFwd[c].push(this.runIn[c] + 0.55 * back);
      }
      const reflected = this.turbineReflLp.process(atTurbine) * reflT * mergeG;
      for (let b = 0; b < nb; b++) {
        this.downFwd[b].push(this.bankJ[b] - this.bankFrom[b]);
        this.downBwd[b].push(reflected);
      }
      const transmitted = this.turbineLp.process(atTurbine * (1 - reflT));
      // tail pipe standing waves
      const fb = this.pipeLp.process(this.pipe.read(this.pipeLen));
      const pipeOut = transmitted - this.pipeFb * fb;
      this.pipe.push(pipeOut);
      let exh = this.mufflerLp.process(pipeOut);
      exh = this.mufflerLp2.process(exh);
      exh = this.mufflerBody.process(exh);
      exh = this.mufflerScoop.process(exh);
      exh = this.radiationHp.process(exh);
      exh = this.airShelf.process(this.bodyShelf.process(exh));
      // structure-borne thump of each combustion (block + mounts + dyno frame): the "weight" you feel
      let pulseSum = 0;
      for (let c = 0; c < nc; c++) pulseSum += this.runIn[c];
      exh += this.thumpLp2.process(this.thumpLp.process(pulseSum)) * (0.3 + 0.4 * load) * 0.25;

      // --- diesel knock ---
      let nailIn = this.nailExc;
      this.nailExc = 0;
      let nail = 0;
      for (let i = 0; i < this.nailRes.length; i++) nail += this.nailRes[i].process(nailIn * (1 - i * 0.12));
      if (this.nailBurst > 0) {
        this.nailBurst--;
        nailIn = this.noise.next() * this.nailBurstAmp;
      } else nailIn = 0;
      nail = (nail * 0.35 + this.nailBurstHp.process(nailIn) * 0.6) * 0.4;
      // combustion roar (~5 ms per firing), part of the diesel's broadband rattle under load
      if (this.roarEnv > 1e-5) {
        nail += this.roarLp.process(this.roarHp.process(this.noise2.next())) * this.roarEnv * 0.1 * this.hardness;
        this.roarEnv *= 1 - 200 / sr;
      } else this.roarLp.process(this.roarHp.process(0));

      // --- unit injector tick ---
      let tick = this.tickRes[0].process(this.tickExc) * 0.6 + this.tickRes[1].process(this.tickExc) * 0.4;
      this.tickExc = 0;
      if (this.tickBurst > 0) {
        this.tickBurst--;
        tick += this.tickBp.process(this.noise.next() * this.tickAmp) * 0.8;
      } else tick += this.tickBp.process(0) * 0.8;
      tick *= 0.3;

      // --- valve train + belt ---
      let mech = (this.valveRes[0].process(this.valveExc) + this.valveRes[1].process(this.valveExc) * 0.5) * 0.018;
      this.valveExc = 0;
      if (chain) {
        // timing chain: whir at the crank-sprocket tooth frequency (19 teeth) + rattle band
        this.chainPhase += Math.min(6000, (rpm / 60) * 19) / sr;
        if (this.chainPhase >= 1) this.chainPhase -= 1;
        const cs = Math.min(1.2, rpm / 4000);
        mech += (Math.sin(2 * Math.PI * this.chainPhase) * 0.008 + this.chainBp.process(this.noise.next()) * 0.015) * cs;
      } else mech += this.beltBp.process(this.noise.next()) * 0.01 * Math.min(1.2, rpm / 4000);

      // --- intake + turbo ---
      const firePhase = ((th * nc) / 720) % 1;
      const am = 0.55 + 0.45 * Math.cos(2 * Math.PI * firePhase);
      const airN = air / cfg.flowRef;
      // induction roar: periodic and low (airbox/runner resonance), a little air noise only at high flow
      const iExc = this.intakeExc;
      this.intakeExc = 0;
      const airA = Math.pow(Math.max(0, airN), 0.7);
      const roar = (this.intakeRes[0].process(iExc) + 0.45 * this.intakeRes[1].process(iExc)) * airA * (0.4 + 0.6 * load) * 0.11;
      const intake = roar + this.intakeLp.process(this.intakeBp.process(this.noise.next())) * am * airA * airA * load * 0.08;

      const nRel = trpm / cfg.turboRefRpm;
      const jitter = this.whistleJitter.process(this.noise2.next()) * 0.004;
      this.turboFreq.target = (trpm / 60) * cfg.turboBlades;
      const fw = this.turboFreq.next() * (1 + jitter);
      this.whistlePhase += fw / sr;
      if (this.whistlePhase >= 1) this.whistlePhase -= 1;
      const fadeHi = fw > 16000 ? Math.max(0, 1 - (fw - 16000) / 3000) : 1;
      const wp = 2 * Math.PI * this.whistlePhase;
      const whistle = (Math.sin(wp) + 0.25 * Math.sin(2 * wp)) * nRel * nRel * (0.35 + 0.65 * load) * fadeHi * 0.05;
      let charge2 = 0;
      const t2 = this.turbo2Rpm.next();
      const eR = this.eRpm.next();
      const eP = this.ePow.next();
      if (hasT2) {
        // second register turbo: its own whistle, slightly detuned against the first
        const n2 = t2 / cfg.turbo2RefRpm;
        this.turbo2Freq.target = (t2 / 60) * cfg.turbo2Blades;
        const f2 = this.turbo2Freq.next() * (1 - jitter);
        this.whistle2Phase += f2 / sr;
        if (this.whistle2Phase >= 1) this.whistle2Phase -= 1;
        const fade2 = f2 > 16000 ? Math.max(0, 1 - (f2 - 16000) / 3000) : 1;
        charge2 += Math.sin(2 * Math.PI * this.whistle2Phase) * n2 * n2 * (0.35 + 0.65 * load) * fade2 * 0.045;
      }
      if (hasE) {
        // electric compressor: high-pitched impeller + electric motor whine while it spools
        const nE = eR / cfg.eBoostMaxRpm;
        const fe = (eR / 60) * cfg.eBoostBlades;
        this.ePhase += Math.min(18000, fe) / sr;
        if (this.ePhase >= 1) this.ePhase -= 1;
        this.eMotorPhase += Math.min(9000, (eR / 60) * 2) / sr;
        if (this.eMotorPhase >= 1) this.eMotorPhase -= 1;
        const fadeE = fe > 16000 ? Math.max(0, 1 - (fe - 16000) / 3000) : 1;
        charge2 += (Math.sin(2 * Math.PI * this.ePhase) * fadeE * 0.035 + Math.sin(2 * Math.PI * this.eMotorPhase) * 0.02 * Math.min(1, eP * 1.5)) * nE * nE;
      }
      const wn = this.noise.next();
      // compressor air rush: only while the compressor really pushes air (no hiss when coasting)
      const whoosh = (this.whooshBp1.process(wn) + 0.5 * this.whooshBp2.process(wn)) *
        Math.max(0, airN) * Math.min(1.2, boost) * (0.15 + 0.85 * load) * 0.12;

      // --- damage ---
      let dmg = 0;
      {
        const kIn = this.knockExc;
        this.knockExc = 0;
        dmg += (this.knockRes[0].process(kIn) + 0.7 * this.knockRes[1].process(kIn) + 0.4 * this.knockRes[2].process(kIn)) * 0.9;
        if (grindA > 0.001) {
          // damaged turbo: whine at the shaft frequency (imbalance) + rough grinding band noise
          const fs = Math.min(8000, trpm / 60);
          this.grindPhase += fs / sr;
          if (this.grindPhase >= 1) this.grindPhase -= 1;
          const rough = 0.6 + 0.4 * Math.sin(2 * Math.PI * this.grindPhase * 0.25);
          const gn = this.noise2.next();
          const whine = Math.sin(2 * Math.PI * this.grindPhase) * Math.min(1, trpm / 60000);
          dmg += grindA * (whine * 0.06 + (this.grindBp.process(gn) * 0.5 + this.grindBp2.process(gn) * 0.3) * rough * (0.25 + Math.min(1, trpm / 80000)) * 0.7);
        } else {
          this.grindBp.process(0);
          this.grindBp2.process(0);
        }
        // gas jet: soft attack (~3 ms), decay ~17 ms – no clicks
        this.hissEnv += (this.hissTarget - this.hissEnv) * (330 / sr);
        this.hissTarget *= 1 - 60 / sr;
        if (this.hissEnv > 1e-5 || this.hissTarget > 1e-5) {
          dmg += this.hissLp.process(this.hissHp.process(this.noise.next())) * this.hissEnv * 1.6;
        } else this.hissLp.process(this.hissHp.process(0));
        if (this.clank > 1e-4) {
          // failure: a heavy metallic crash once
          const x = this.clank;
          this.knockExc += x * 0.04;
          dmg += this.clankLp.process(this.noise.next()) * x * 0.5;
          this.clank *= 1 - 8 / sr; // ~125 ms
        } else this.clankLp.process(0);
      }

      // --- drivetrain (roller) ---
      let dt = 0;
      const dtOn = this.dtOn.next();
      const inRpm = this.inRpm.next();
      const gLoad = this.gearLoad.next();
      const kmh = this.kmh.next();
      const slipA = this.slipAmt.next();
      const wDmg = this.whineDmg.next();
      const mf = this.meshF.next();
      if (dtOn > 0.001) {
        // gear whine: quiet under no load, louder pulling (and much louder on a damaged gear)
        this.meshPhase += Math.min(9000, mf) / sr;
        if (this.meshPhase >= 1) this.meshPhase -= 1;
        const spin = Math.min(1, inRpm / 600);
        const mp = 2 * Math.PI * this.meshPhase;
        const whineA = spin * (0.004 + 0.012 * Math.min(1.5, gLoad) + 0.05 * wDmg) * (mf < 8000 ? 1 : Math.max(0, 1 - (mf - 8000) / 1000));
        dt += (Math.sin(mp) + 0.3 * Math.sin(2 * mp) + wDmg * 0.4 * Math.sin(0.5 * mp)) * whineA;
        // tyres on the roller: broadband rumble rising with speed
        const v = Math.min(1.6, kmh / 120);
        dt += this.tyreLp.process(this.tyreBp.process(this.noise2.next())) * v * v * 0.5;
        // clutch slip: dry rasp
        dt += this.slipBp.process(this.noise.next()) * slipA * 0.35;
        dt *= dtOn;
      } else {
        this.tyreLp.process(this.tyreBp.process(0));
        this.slipBp.process(0);
      }
      // grinding shift: rattling metallic crunch ~0.3 s, soft attack (no clicks)
      this.crunchEnv += (this.crunchTarget - this.crunchEnv) * (250 / sr);
      this.crunchTarget *= 1 - 9 / sr;
      if (this.crunchEnv > 1e-5 || this.crunchTarget > 1e-5) {
        this.crunchPhase += 190 / sr;
        if (this.crunchPhase >= 1) this.crunchPhase -= 1;
        const rattle = 0.45 + 0.55 * Math.max(0, Math.sin(2 * Math.PI * this.crunchPhase));
        const cn = this.noise.next();
        dt += (this.crunchBp.process(cn) * 0.9 + this.crunchBp2.process(cn) * 0.6) * rattle * this.crunchEnv * 0.8;
      } else {
        this.crunchBp.process(0);
        this.crunchBp2.process(0);
      }

      // --- petrol: blow-off valve, knock ping, pops, DI ticks ---
      let pet = 0;
      if (petrol) {
        const bov = this.bovAmt.next();
        this.bovSlow.target = bov;
        const bovSlow = this.bovSlow.next();
        // the audible pssh is the charge pressure dumping right after lift-off; the slow
        // recirculation afterwards is nearly silent (no endless "leaking tyre" hiss)
        const bn = Math.min(1.5, (Math.max(0, bov - bovSlow) * 1.6 + 0.03 * bov) / cfg.flowRef);
        if (bn > 1e-4) pet += this.bovHp.process(this.bovBp.process(this.noise2.next())) * bn * 0.55;
        else this.bovHp.process(this.bovBp.process(0));
        const pIn = this.pingExc;
        this.pingExc = 0;
        pet += (this.pingRes[0].process(pIn) + 0.6 * this.pingRes[1].process(pIn) + 0.5 * this.pingRes[2].process(pIn)) * 0.08;
        // pop: soft attack (~1 ms) and ~25 ms decay, low-passed crackle
        this.popEnv += (this.popTarget - this.popEnv) * (1000 / sr);
        this.popTarget *= 1 - 40 / sr;
        if (this.popEnv > 1e-5 || this.popTarget > 1e-5) pet += this.popLp.process(this.noise.next()) * this.popEnv * 0.6;
        else this.popLp.process(0);
        const dIn = this.diExc;
        this.diExc = 0;
        pet += this.diRes.process(dIn) * 0.012;
      }

      // --- starter ---
      let st = 0;
      if (starter > 0.001) {
        const f0 = Math.max(10, (rpm * 12) / 60) * 8;
        this.starterPhase += f0 / sr;
        if (this.starterPhase >= 1) this.starterPhase -= 1;
        const saw = 2 * this.starterPhase - 1;
        const comp = 0.6 + 0.4 * Math.cos((th * 2 * Math.PI * nc) / 720);
        st = (this.starterLp.process(saw) * 0.25 + this.starterGear.process(this.noise.next()) * 0.3) * starter * comp;
      } else {
        this.starterLp.process(0);
        this.starterGear.process(0);
      }

      // --- mix ---
      let dry = exh * gExh + nail * gNail + tick * gTick + mech * gMech + intake * gIntake +
        (whistle + charge2) * gWhistle + whoosh * gWhoosh + st * gStarter + dmg * gMech + dt * gMech + pet * gMech;
      dry = this.dc.process(dry);
      this.room.process(dry * 0.25);
      const m = gMaster * fade;
      outL[s] = softClip((dry + this.room.outL * gRev) * m);
      outR[s] = softClip((dry + this.room.outR * gRev) * m);
    }
  }
}

/** did the angle move from prev to phi (deg, wrapping at 720) across a? */
function crossed(prev: number, phi: number, a: number): boolean {
  return phi < prev ? prev < a || phi >= a : prev < a && phi >= a;
}

/** smooth limiter: linear below 0.6, approaches ±1 */
function softClip(x: number): number {
  const a = Math.abs(x);
  if (a <= 0.6) return x;
  const y = 0.6 + 0.4 * Math.tanh((a - 0.6) / 0.4);
  return x < 0 ? -y : y;
}
