import { LOG_HZ } from '../sim/log-channels';
import type { LogBlock, LogEvent } from '../sim/log-recorder';

/** A saved (frozen) log: what goes into IndexedDB and the CSV export. */
export interface SavedLog {
  id: string;
  name: string;
  createdAt: number;
  engineId: string;
  mapName: string;
  channelIds: string[];
  /** log time of the first sample (s) */
  t0: number;
  dt: number;
  n: number;
  data: Float32Array;
  events: LogEvent[];
}

/**
 * Main-thread ring buffer of the data log (fixed 50 Hz grid).
 * Sample i (0 = oldest) is at time tLast − (count − 1 − i)·dt.
 * Allocates once; push() only copies.
 */
export class LogBuffer {
  readonly nc: number;
  readonly cap: number;
  readonly dt = 1 / LOG_HZ;
  private readonly data: Float32Array;
  private head = 0; // index of the next write
  count = 0;
  tLast = 0;
  events: LogEvent[] = [];
  /** bumps on every change (UI redraw check) */
  version = 0;

  constructor(nc: number, seconds = 600) {
    this.nc = nc;
    this.cap = Math.round(seconds * LOG_HZ);
    this.data = new Float32Array(this.cap * nc);
  }

  static fromSaved(s: SavedLog): LogBuffer {
    const b = new LogBuffer(s.channelIds.length, Math.max(1, s.n / LOG_HZ));
    b.data.set(s.data.subarray(0, s.n * b.nc));
    b.count = s.n;
    b.head = s.n % b.cap;
    b.tLast = s.t0 + (s.n - 1) * b.dt;
    b.events = s.events.slice();
    return b;
  }

  get tFirst(): number {
    return this.tLast - (this.count - 1) * this.dt;
  }

  clear(): void {
    this.count = 0;
    this.head = 0;
    this.events = [];
    this.version++;
  }

  push(b: LogBlock): void {
    const nc = this.nc;
    for (let k = 0; k < b.n; k++) {
      this.data.set(b.data.subarray(k * nc, (k + 1) * nc), this.head * nc);
      this.head = (this.head + 1) % this.cap;
      if (this.count < this.cap) this.count++;
    }
    this.tLast = b.t0 + (b.n - 1) * this.dt;
    if (b.events.length) this.events.push(...b.events);
    this.trimEvents();
    this.version++;
  }

  addEvent(e: LogEvent): void {
    this.events.push(e);
    this.version++;
  }

  private trimEvents(): void {
    const t0 = this.tFirst;
    let i = 0;
    while (i < this.events.length && this.events[i].t < t0) i++;
    if (i > 0) this.events.splice(0, i);
  }

  /** value of channel c at sample i (0 = oldest) */
  get(c: number, i: number): number {
    const k = (this.head - this.count + i + this.cap) % this.cap;
    return this.data[k * this.nc + c];
  }

  timeAt(i: number): number {
    return this.tFirst + i * this.dt;
  }

  /** nearest sample index for a time (clamped) */
  indexAt(t: number): number {
    const i = Math.round((t - this.tFirst) / this.dt);
    return Math.max(0, Math.min(this.count - 1, i));
  }

  /** copy a time window into a SavedLog payload */
  slice(t0: number, t1: number): { t0: number; n: number; data: Float32Array; events: LogEvent[] } {
    if (this.count === 0) return { t0: 0, n: 0, data: new Float32Array(0), events: [] };
    const i0 = this.indexAt(t0);
    const i1 = this.indexAt(t1);
    const n = Math.max(0, i1 - i0 + 1);
    const out = new Float32Array(n * this.nc);
    for (let i = 0; i < n; i++) for (let c = 0; c < this.nc; c++) out[i * this.nc + c] = this.get(c, i0 + i);
    const ta = this.timeAt(i0);
    const tb = this.timeAt(i1);
    return { t0: ta, n, data: out, events: this.events.filter((e) => e.t >= ta && e.t <= tb) };
  }
}

/** CSV for German Excel: semicolon separated, decimal comma, UTF-8 BOM. */
export function logToCsv(log: SavedLog, labels: { label: string; unit: string; decimals: number }[]): string {
  const head = ['Zeit [s]', ...labels.map((l) => `${l.label} [${l.unit}]`)].join(';');
  const lines = [head];
  const nc = log.channelIds.length;
  const fmt = (v: number, d: number) => v.toFixed(d).replace('.', ',');
  for (let i = 0; i < log.n; i++) {
    const row = [fmt(i * log.dt, 2)];
    for (let c = 0; c < nc; c++) row.push(fmt(log.data[i * nc + c], labels[c].decimals));
    lines.push(row.join(';'));
  }
  return '﻿' + lines.join('\r\n') + '\r\n';
}
