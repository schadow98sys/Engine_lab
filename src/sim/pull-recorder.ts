import type { SimSnapshot } from './engine-sim';

/** one dyno run: values averaged in 50-rpm bins during a full-load pull (raw = uncorrected) */
export interface DynoRun {
  id: string;
  name: string;
  engineId: string;
  mapName: string;
  createdAt: number;
  /** engine dyno or roller dyno (Phase 3b) */
  stand: 'engine' | 'roller';
  /** roller: gear of the pull */
  gear?: number;
  /**
   * roller only: power/torque at the wheel (measured), road speed, and the drag loss from the
   * coast-down. `ps`/`nm` then hold the engine values calculated as wheel + loss.
   */
  wheelPs?: number[];
  wheelNm?: number[];
  kmh?: number[];
  lossPs?: number[];
  pinned: boolean;
  ambient: { pMbar: number; tC: number };
  /** mean q/r for the EWG/ISO 1585 diesel factor */
  qPerR: number;
  rpm: number[];
  nm: number[];
  ps: number[];
  lambda: number[];
  lambdaMin: number[];
  smoke: number[];
  boost: number[];
  boostTarget: number[];
  soi: number[];
  mg: number[];
  egt: number[];
}

export type RunChannel = 'nm' | 'ps' | 'lambda' | 'lambdaMin' | 'smoke' | 'boost' | 'boostTarget' | 'soi' | 'mg' | 'egt' | 'wheelNm' | 'wheelOmega';
const KEYS: RunChannel[] = ['nm', 'ps', 'lambda', 'lambdaMin', 'smoke', 'boost', 'boostTarget', 'soi', 'mg', 'egt', 'wheelNm', 'wheelOmega'];
/** channels that end up in a DynoRun as they are */
const RUN_KEYS = ['nm', 'ps', 'lambda', 'lambdaMin', 'smoke', 'boost', 'boostTarget', 'soi', 'mg', 'egt'] as const;
const PS_PER_W = 1 / 735.49875;
const BIN = 50;
const MAX_BINS = 140; // up to 7000 rpm

/**
 * Worker side: bins snapshot values while the dyno runs a pull.
 * Fixed arrays, no allocation per tick; a result object is created once per finished pull.
 */
export class PullRecorder {
  private readonly sum: Record<RunChannel, Float64Array>;
  private readonly cnt = new Uint32Array(MAX_BINS);
  private active = false;
  private roller = false;
  private gear = 0;
  private qr = 0;
  private qrN = 0;
  /** live partial run for the sheet (bins filled so far), updated on demand */
  binsFilled = 0;
  private readonly displacementL: number;
  private readonly cylinders: number;

  /** dynamic tyre radius (roller runs: road speed) */
  tyreRadius = 0.3;

  constructor(displacementL: number, cylinders: number) {
    this.displacementL = displacementL;
    this.cylinders = cylinders;
    this.sum = Object.fromEntries(KEYS.map((k) => [k, new Float64Array(MAX_BINS)])) as Record<RunChannel, Float64Array>;
  }

  get recording(): boolean {
    return this.active;
  }

  private reset(): void {
    for (const k of KEYS) this.sum[k].fill(0);
    this.cnt.fill(0);
    this.qr = 0;
    this.qrN = 0;
    this.binsFilled = 0;
  }

  /**
   * call once per worker tick with the fresh snapshot.
   * @returns the finished run (raw values) when a pull ends, else null
   */
  sample(s: SimSnapshot): Omit<DynoRun, 'id' | 'name' | 'engineId' | 'mapName' | 'createdAt' | 'pinned'> | null {
    const roller = s.stand === 'roller';
    const pulling = roller
      ? s.rollerPhase !== '' && s.runState === 'run'
      : s.dynoMode === 'pull' && s.runState === 'run' && s.pedalEffective >= 99.5;
    if (pulling && !this.active) {
      this.active = true;
      this.roller = roller;
      this.gear = s.gear;
      this.reset();
    }
    if (this.active && pulling) {
      // only record once the ramp is running (pull rpm reached)
      if (roller ? s.rollerPhase === 'ramp' : s.pullRamping) {
        const b = Math.floor(s.rpm / BIN);
        if (b >= 0 && b < MAX_BINS) {
          const sm = this.sum;
          sm.nm[b] += s.torqueNm;
          sm.ps[b] += s.powerPs;
          sm.lambda[b] += Math.min(4, s.lambda);
          sm.lambdaMin[b] += s.lambdaMin;
          sm.smoke[b] += s.smokeK;
          sm.boost[b] += s.boostBar;
          sm.boostTarget[b] += s.boostTargetBar;
          sm.soi[b] += s.soiBtdc;
          sm.mg[b] += s.mgActual;
          sm.egt[b] += s.egtC;
          sm.wheelNm[b] += s.wheelNm;
          sm.wheelOmega[b] += s.wheelOmega;
          this.cnt[b]++;
          // q: mg per cycle and litre; r: boost pressure ratio
          const q = (s.mgActual * this.cylinders) / this.displacementL;
          const r = s.mapBarAbs / (s.ambientMbar / 1000);
          this.qr += q / Math.max(1, r);
          this.qrN++;
        }
      }
      return null;
    }
    if (this.active && !pulling) {
      this.active = false;
      const finished = this.roller ? s.rollerPullFinished && s.coastValid : s.pullFinished || s.dynoMode === 'free';
      return finished ? this.result(s) : null;
    }
    return null;
  }

  private result(s: SimSnapshot): Omit<DynoRun, 'id' | 'name' | 'engineId' | 'mapName' | 'createdAt' | 'pinned'> | null {
    const out = { rpm: [] as number[] } as Record<(typeof RUN_KEYS)[number] | 'rpm', number[]>;
    for (const k of RUN_KEYS) out[k] = [];
    const wheelPs: number[] = [];
    const wheelNm: number[] = [];
    const kmh: number[] = [];
    const lossPs: number[] = [];
    for (let b = 0; b < MAX_BINS; b++) {
      const n = this.cnt[b];
      if (n < 3) continue;
      const rpm = b * BIN + BIN / 2;
      out.rpm.push(rpm);
      for (const k of RUN_KEYS) out[k].push(this.sum[k][b] / n);
      if (this.roller) {
        // roller: engine power = measured wheel power + drag losses from the coast-down
        const tw = this.sum.wheelNm[b] / n;
        const w = this.sum.wheelOmega[b] / n;
        const loss = Math.max(0, s.coastC0 + s.coastC1 * w);
        const pw = tw * w * PS_PER_W;
        const pl = loss * w * PS_PER_W;
        wheelPs.push(Math.max(0, pw));
        wheelNm.push(tw);
        kmh.push(w * this.tyreRadius * 3.6);
        lossPs.push(pl);
        const pe = Math.max(0, pw + pl);
        out.ps[out.ps.length - 1] = pe;
        out.nm[out.nm.length - 1] = (pe / PS_PER_W) / ((rpm * Math.PI) / 30);
      }
    }
    if (out.rpm.length < 10) return null; // aborted early: not a usable run
    const base = {
      stand: this.roller ? ('roller' as const) : ('engine' as const),
      ambient: { pMbar: s.ambientMbar, tC: s.ambientC },
      qPerR: this.qrN ? this.qr / this.qrN : 50,
      ...out,
    };
    return this.roller ? { ...base, gear: this.gear, wheelPs, wheelNm, kmh, lossPs } : base;
  }
}
