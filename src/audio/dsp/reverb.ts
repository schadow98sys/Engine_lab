import { DelayLine, OnePoleLP } from './filters';

/** Small Schroeder/Freeverb-style room (dyno cell: hard walls, ~0.8 s). Stereo out. */
export class Room {
  private readonly combsL: DelayLine[] = [];
  private readonly combsR: DelayLine[] = [];
  private readonly dampL: OnePoleLP[] = [];
  private readonly dampR: OnePoleLP[] = [];
  private readonly lenL: number[];
  private readonly lenR: number[];
  private readonly fbL: Float32Array;
  private readonly fbR: Float32Array;
  private readonly ap: DelayLine[] = [];
  private readonly apLen: number[];
  outL = 0;
  outR = 0;

  constructor(sr: number) {
    const ms = [29.7, 37.1, 41.1, 43.7];
    this.lenL = ms.map((m) => (m / 1000) * sr);
    this.lenR = ms.map((m) => ((m + 1.3) / 1000) * sr);
    for (let i = 0; i < 4; i++) {
      this.combsL.push(new DelayLine(this.lenL[i] + 2));
      this.combsR.push(new DelayLine(this.lenR[i] + 2));
      this.dampL.push(new OnePoleLP(sr).set(4500));
      this.dampR.push(new OnePoleLP(sr).set(4500));
    }
    this.fbL = new Float32Array(4);
    this.fbR = new Float32Array(4);
    this.apLen = [(5.0 / 1000) * sr, (1.7 / 1000) * sr];
    for (const l of this.apLen) this.ap.push(new DelayLine(l + 2));
  }

  process(x: number, feedback = 0.78): void {
    let l = 0;
    let r = 0;
    for (let i = 0; i < 4; i++) {
      const yl = this.combsL[i].tick(x + this.fbL[i] * feedback, this.lenL[i]);
      this.fbL[i] = this.dampL[i].process(yl);
      l += yl;
      const yr = this.combsR[i].tick(x + this.fbR[i] * feedback, this.lenR[i]);
      this.fbR[i] = this.dampR[i].process(yr);
      r += yr;
    }
    // shared allpass diffusion on the mid signal keeps it cheap
    let m = (l + r) * 0.125;
    for (let i = 0; i < 2; i++) {
      const d = this.ap[i].read(this.apLen[i]);
      const v = m + 0.6 * d;
      this.ap[i].push(v);
      m = d - 0.6 * v;
    }
    const side = (l - r) * 0.125;
    this.outL = m + side;
    this.outR = m - side;
  }
}
