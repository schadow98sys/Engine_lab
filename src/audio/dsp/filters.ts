/** Allocation-free DSP building blocks. All state lives in fields, nothing allocates in process paths. */

/** RBJ biquad (Direct Form I). */
export class Biquad {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;
  constructor(private readonly sr: number) {}

  lowpass(f: number, q = 0.707): this {
    const w = (2 * Math.PI * Math.min(f, this.sr * 0.45)) / this.sr;
    const c = Math.cos(w);
    const al = Math.sin(w) / (2 * q);
    const a0 = 1 + al;
    this.b0 = (1 - c) / 2 / a0;
    this.b1 = (1 - c) / a0;
    this.b2 = (1 - c) / 2 / a0;
    this.a1 = (-2 * c) / a0;
    this.a2 = (1 - al) / a0;
    return this;
  }

  highpass(f: number, q = 0.707): this {
    const w = (2 * Math.PI * Math.min(f, this.sr * 0.45)) / this.sr;
    const c = Math.cos(w);
    const al = Math.sin(w) / (2 * q);
    const a0 = 1 + al;
    this.b0 = (1 + c) / 2 / a0;
    this.b1 = -(1 + c) / a0;
    this.b2 = (1 + c) / 2 / a0;
    this.a1 = (-2 * c) / a0;
    this.a2 = (1 - al) / a0;
    return this;
  }

  /** constant 0 dB peak gain bandpass */
  bandpass(f: number, q: number): this {
    const w = (2 * Math.PI * Math.min(f, this.sr * 0.45)) / this.sr;
    const c = Math.cos(w);
    const al = Math.sin(w) / (2 * q);
    const a0 = 1 + al;
    this.b0 = al / a0;
    this.b1 = 0;
    this.b2 = -al / a0;
    this.a1 = (-2 * c) / a0;
    this.a2 = (1 - al) / a0;
    return this;
  }

  peaking(f: number, q: number, gainDb: number): this {
    const A = Math.pow(10, gainDb / 40);
    const w = (2 * Math.PI * Math.min(f, this.sr * 0.45)) / this.sr;
    const c = Math.cos(w);
    const al = Math.sin(w) / (2 * q);
    const a0 = 1 + al / A;
    this.b0 = (1 + al * A) / a0;
    this.b1 = (-2 * c) / a0;
    this.b2 = (1 - al * A) / a0;
    this.a1 = (-2 * c) / a0;
    this.a2 = (1 - al / A) / a0;
    return this;
  }

  /** RBJ low shelf (slope 1) */
  lowshelf(f: number, gainDb: number): this {
    return this.shelf(f, gainDb, false);
  }

  /** RBJ high shelf (slope 1) */
  highshelf(f: number, gainDb: number): this {
    return this.shelf(f, gainDb, true);
  }

  private shelf(f: number, gainDb: number, high: boolean): this {
    const A = Math.pow(10, gainDb / 40);
    const w = (2 * Math.PI * Math.min(f, this.sr * 0.45)) / this.sr;
    const c = Math.cos(w);
    const al = (Math.sin(w) / 2) * Math.SQRT2;
    const sq = 2 * Math.sqrt(A) * al;
    const sg = high ? -1 : 1;
    const a0 = A + 1 + sg * (A - 1) * c + sq;
    this.b0 = (A * (A + 1 - sg * (A - 1) * c + sq)) / a0;
    this.b1 = (sg * 2 * A * (A - 1 - sg * (A + 1) * c)) / a0;
    this.b2 = (A * (A + 1 - sg * (A - 1) * c - sq)) / a0;
    this.a1 = (-sg * 2 * (A - 1 + sg * (A + 1) * c)) / a0;
    this.a2 = (A + 1 + sg * (A - 1) * c - sq) / a0;
    return this;
  }

  process(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }

  reset(): void {
    this.x1 = this.x2 = this.y1 = this.y2 = 0;
  }
}

/** Two-pole resonator (impulse → decaying sine), used for modal "metal" sounds. */
export class Resonator {
  private a1 = 0;
  private a2 = 0;
  private y1 = 0;
  private y2 = 0;
  private g = 1;
  constructor(private readonly sr: number) {}

  set(freq: number, decaySec: number): this {
    const r = Math.exp(-1 / (decaySec * this.sr));
    const w = (2 * Math.PI * Math.min(freq, this.sr * 0.45)) / this.sr;
    this.a1 = -2 * r * Math.cos(w);
    this.a2 = r * r;
    // normalise so an impulse of 1 rings with amplitude ~1
    this.g = Math.sin(w) || 1;
    return this;
  }

  process(x: number): number {
    const y = this.g * x - this.a1 * this.y1 - this.a2 * this.y2;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

export class OnePoleLP {
  private y = 0;
  private k = 1;
  constructor(private readonly sr: number) {}
  set(f: number): this {
    this.k = 1 - Math.exp((-2 * Math.PI * f) / this.sr);
    return this;
  }
  process(x: number): number {
    this.y += (x - this.y) * this.k;
    return this.y;
  }
}

export class DcBlocker {
  private x1 = 0;
  private y1 = 0;
  private readonly r: number;
  constructor(sr: number, cutoff = 15) {
    this.r = 1 - (2 * Math.PI * cutoff) / sr;
  }
  process(x: number): number {
    const y = x - this.x1 + this.r * this.y1;
    this.x1 = x;
    this.y1 = y;
    return y;
  }
}

/** Fractional delay line (linear interpolation). */
export class DelayLine {
  private readonly buf: Float32Array;
  private w = 0;
  constructor(maxSamples: number) {
    this.buf = new Float32Array(Math.max(4, Math.ceil(maxSamples) + 2));
  }
  /** value written d samples ago (1 ≤ d < size-1), fractional */
  read(d: number): number {
    const n = this.buf.length;
    let rp = this.w - d;
    while (rp < 0) rp += n;
    const i0 = rp | 0;
    const f = rp - i0;
    const i1 = i0 + 1 === n ? 0 : i0 + 1;
    return this.buf[i0] * (1 - f) + this.buf[i1] * f;
  }
  push(x: number): void {
    this.buf[this.w] = x;
    this.w = this.w + 1 === this.buf.length ? 0 : this.w + 1;
  }
  /** read value delayed by d samples, then write x */
  tick(x: number, d: number): number {
    const y = this.read(d);
    this.push(x);
    return y;
  }
}

/** Per-sample exponential smoother for parameters (prevents zipper noise / clicks). */
export class Smoother {
  value: number;
  target: number;
  private k: number;
  constructor(sr: number, timeSec: number, initial = 0) {
    this.k = 1 - Math.exp(-1 / (timeSec * sr));
    this.value = initial;
    this.target = initial;
  }
  setTime(sr: number, timeSec: number): void {
    this.k = 1 - Math.exp(-1 / (timeSec * sr));
  }
  next(): number {
    this.value += (this.target - this.value) * this.k;
    return this.value;
  }
}

/** Fast deterministic white noise in [-1, 1]. */
export class Noise {
  private s: number;
  constructor(seed = 22222) {
    this.s = seed >>> 0 || 1;
  }
  next(): number {
    let x = this.s;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.s = x >>> 0;
    return (this.s / 4294967296) * 2 - 1;
  }
}
