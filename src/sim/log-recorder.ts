import type { SimSnapshot } from './engine-sim';
import { LOG_HZ, type LogChannel } from './log-channels';

export interface LogEvent {
  t: number;
  kind: 'pull-start' | 'pull-end' | 'red' | 'damage' | 'map' | 'failure';
  text: string;
}

/** one block of samples sent from the worker to the main thread */
export interface LogBlock {
  /** sim time of the first sample (s) */
  t0: number;
  /** number of samples */
  n: number;
  /** n × channels, sample-major */
  data: Float32Array;
  events: LogEvent[];
}

const BLOCK = 5; // 5 × 20 ms = 100 ms per message

/** Worker side: samples the snapshot at LOG_HZ (sim time) into blocks. */
export class LogRecorder {
  private readonly ch: readonly LogChannel[];
  private buf: Float32Array;
  private n = 0;
  private t0 = 0;
  /** continuous log clock (s); keeps running across engine resets */
  private clock = 0;
  private lastSimT = -1;
  private acc = 0;
  private events: LogEvent[] = [];
  private lastPullActive = false;
  private lastRed: Uint8Array | null = null;

  constructor(channels: readonly LogChannel[]) {
    this.ch = channels;
    this.buf = new Float32Array(BLOCK * channels.length);
  }

  event(e: LogEvent): void {
    this.events.push(e);
  }

  /** current log time (s) */
  get now(): number {
    return this.clock;
  }

  /** @returns a full block to send, or null */
  sample(s: SimSnapshot, lightIds: readonly string[]): LogBlock | null {
    const dt = 1 / LOG_HZ;
    // events from state edges
    const pull = s.stand === 'roller' ? s.rollerPhase === 'ramp' : s.dynoMode === 'pull';
    if (pull && !this.lastPullActive) this.event({ t: this.clock, kind: 'pull-start', text: 'Pull Start' });
    if (!pull && this.lastPullActive) this.event({ t: this.clock, kind: 'pull-end', text: 'Pull Ende' });
    this.lastPullActive = pull;
    if (!this.lastRed) this.lastRed = new Uint8Array(s.lights.length);
    for (let i = 0; i < s.lights.length; i++) {
      const red = s.lights[i] === 2 ? 1 : 0;
      if (red && !this.lastRed[i]) this.event({ t: this.clock, kind: 'red', text: `${lightIds[i]} rot` });
      this.lastRed[i] = red;
    }

    // advance by sim time; a reset (time jumps back) or a stall must not tear the timeline
    let d = this.lastSimT < 0 ? dt : s.t - this.lastSimT;
    this.lastSimT = s.t;
    if (d < 0 || d > 0.25) d = dt;
    this.acc += d;
    if (this.acc < dt) return null;
    this.acc = Math.min(this.acc - dt, dt);
    if (this.n === 0) this.t0 = this.clock;
    const nc = this.ch.length;
    const o = this.n * nc;
    for (let c = 0; c < nc; c++) this.buf[o + c] = this.ch[c].get(s);
    this.n++;
    this.clock += dt;
    if (this.n < BLOCK) return null;
    const out: LogBlock = { t0: this.t0, n: this.n, data: this.buf, events: this.events };
    this.buf = new Float32Array(BLOCK * nc);
    this.events = [];
    this.n = 0;
    return out;
  }
}
