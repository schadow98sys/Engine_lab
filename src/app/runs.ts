import { correctionFactor, type CorrectionNorm } from '../sim/correction';
import type { DynoRun } from '../sim/pull-recorder';
import { deleteRecord, listRecords, putRecord } from './storage';

const MAX_RUNS = 50;
export const MAX_COMPARE = 4;
export const RUN_COLORS = ['#ff7a4d', '#5ab8ff', '#9be15d', '#c58bff'];

export interface RunPeaks {
  ps: number;
  psRpm: number;
  nm: number;
  nmRpm: number;
  /** roller runs: peak wheel power (corrected like the engine value) */
  wheelPs: number;
}

/** short label of the test stand, e.g. "Rolle, 4. Gang" */
export function standLabel(r: DynoRun): string {
  return r.stand === 'roller' ? `Rolle, ${r.gear ?? '?'}. Gang` : 'Motorprüfstand';
}

/** correction factor of a run for a norm */
export function runFactor(r: DynoRun, norm: CorrectionNorm): number {
  return correctionFactor(norm, r.ambient.pMbar, r.ambient.tC, r.qPerR);
}

export function runPeaks(r: DynoRun, norm: CorrectionNorm): RunPeaks {
  const f = runFactor(r, norm);
  let ps = 0;
  let psRpm = 0;
  let nm = 0;
  let nmRpm = 0;
  for (let i = 0; i < r.rpm.length; i++) {
    if (r.ps[i] * f > ps) {
      ps = r.ps[i] * f;
      psRpm = r.rpm[i];
    }
    if (r.nm[i] * f > nm) {
      nm = r.nm[i] * f;
      nmRpm = r.rpm[i];
    }
  }
  let wheelPs = 0;
  if (r.wheelPs) for (const v of r.wheelPs) wheelPs = Math.max(wheelPs, v * f);
  return { ps, psRpm, nm, nmRpm, wheelPs };
}

/** Saved dyno runs per engine (IndexedDB), comparison selection, records. */
export class RunManager {
  runs: DynoRun[] = [];
  /** ids shown in the sheet (max 4), newest first */
  shown: string[] = [];
  private readonly engineId: string;
  private readonly listeners = new Set<() => void>();
  private counter = 0;

  constructor(engineId: string) {
    this.engineId = engineId;
    void listRecords<DynoRun>('runs', engineId).then((list) => {
      this.runs = list.sort((a, b) => b.createdAt - a.createdAt);
      this.counter = this.runs.reduce((m, r) => Math.max(m, Number(/^Run (\d+)/.exec(r.name)?.[1] ?? 0)), 0);
      if (this.runs.length) this.shown = [this.runs[0].id];
      this.emit();
    });
  }

  onChange(fn: () => void): void {
    this.listeners.add(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  get(id: string): DynoRun | undefined {
    return this.runs.find((r) => r.id === id);
  }

  add(raw: Omit<DynoRun, 'id' | 'name' | 'engineId' | 'mapName' | 'createdAt' | 'pinned'>, mapName: string): DynoRun {
    this.counter++;
    const run: DynoRun = { ...raw, id: `run-${Date.now()}-${this.counter}`, name: `Run ${this.counter}`, engineId: this.engineId, mapName, createdAt: Date.now(), pinned: false };
    this.runs.unshift(run);
    // keep the new run plus the previous comparison (newest first)
    this.shown = [run.id, ...this.shown.filter((id) => id !== run.id)].slice(0, MAX_COMPARE);
    void putRecord('runs', run);
    // limit: drop the oldest unpinned runs
    while (this.runs.length > MAX_RUNS) {
      const victim = [...this.runs].reverse().find((r) => !r.pinned);
      if (!victim) break;
      this.remove(victim.id, false);
    }
    this.emit();
    return run;
  }

  toggleShown(id: string): void {
    if (this.shown.includes(id)) this.shown = this.shown.filter((x) => x !== id);
    else this.shown = [id, ...this.shown].slice(0, MAX_COMPARE);
    this.emit();
  }

  colorOf(id: string): string {
    const i = this.shown.indexOf(id);
    return RUN_COLORS[i >= 0 ? i : 0];
  }

  rename(id: string, name: string): void {
    const r = this.get(id);
    if (!r || !name.trim()) return;
    r.name = name.trim().slice(0, 40);
    void putRecord('runs', r);
    this.emit();
  }

  togglePin(id: string): void {
    const r = this.get(id);
    if (!r) return;
    r.pinned = !r.pinned;
    void putRecord('runs', r);
    this.emit();
  }

  remove(id: string, emit = true): void {
    this.runs = this.runs.filter((r) => r.id !== id);
    this.shown = this.shown.filter((x) => x !== id);
    void deleteRecord('runs', id);
    if (emit) this.emit();
  }

  /** best runs by corrected peak power */
  records(norm: CorrectionNorm): { run: DynoRun; peaks: RunPeaks }[] {
    return this.runs.map((run) => ({ run, peaks: runPeaks(run, norm) })).sort((a, b) => b.peaks.ps - a.peaks.ps);
  }
}
