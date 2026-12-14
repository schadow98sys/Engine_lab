import type { SlotBuild } from '../data/engines/builder/spec';
import type { CorrectionNorm } from '../sim/correction';
import { channelsFor, type LogChannel } from '../sim/log-channels';
import { LogBuffer } from './log-buffer';
import { RunManager } from './runs';
import type { AxisKind } from '../sim/maps/types';
import { loadSetting, saveSetting } from './storage';
import { AudioEngine } from '../audio/audio-engine';
import type { EngineDefinition } from '../data/engines/types';
import type { DynoMode } from '../sim/dyno';
import type { SimSnapshot } from '../sim/engine-sim';
import type { SoiSearchResult } from '../sim/tools';
import { damageParts, type DamageEvent } from '../sim/damage';
import { upgradeEngineState, type EngineState } from '../sim/state/engine-state';
import type { RollerMode, ShiftMode, Stand } from '../sim/drivetrain';
import { MapManager } from './maps';
import type { MainToWorker, SimPerf, WorkerToMain } from './protocol';
import SimWorker from '../sim/worker.ts?worker';

/** one sample of a full-load pull, recorded for "Fix from pull" */
export interface PullSample {
  rpm: number;
  lambda: number;
  egtC: number;
  airMg: number;
  mg: number;
  limiter: string;
}

/** test-cell settings (Settings → Prüfstand & Umgebung), persisted */
export interface TestCellSettings {
  pMbar: number;
  tC: number;
  norm: CorrectionNorm;
  damage: boolean;
  /** roller dyno: shift with the clutch yourself ('manual') or the clutch works by itself ('auto') */
  shiftMode: ShiftMode;
  /** petrol: octane of the fuel in the tank (ROZ) */
  ron: number;
}

const TESTCELL_KEY = 'testcell';

/** one damage event as shown in the report (log time = position in the data log) */
export interface DamageReport {
  ev: DamageEvent;
  logT: number;
  at: number;
}

/** persisted per engine until "Reparieren" */
interface SavedDamage {
  load: number[];
  stage: number[];
  failureText: string;
  gearboxGear?: number;
  reports: DamageReport[];
}

export type ScreenId = 'garage' | 'tune' | 'dyno' | 'logs' | 'service' | 'sound' | 'builder' | 'learn' | 'career' | 'settings';

/**
 * Glue between UI, simulation worker and audio. UI code only talks to this class.
 */
export class AppController {
  readonly def: EngineDefinition;
  readonly audio: AudioEngine;
  private readonly worker: Worker;
  snap: SimSnapshot | null = null;
  perf: SimPerf = { rate: 0, load: 0, auto: true, downgrades: 0 };
  screen: ScreenId = 'dyno';
  xray = false;
  viewIndex = 0;
  /** UI-side pedal value (slider) */
  pedal = 0;
  readonly maps: MapManager;
  /** last complete dyno pull (for "Fix from pull") */
  lastPull: PullSample[] | null = null;
  private pullRec: PullSample[] = [];
  /** set by the tune screen: open a table at the given axis values */
  tuneJump: ((tableId: string, axes: Record<AxisKind, number>) => void) | null = null;
  /** set by the logs screen: switch to live view */
  logsLive: (() => void) | null = null;
  /** set by the logs screen: pause and put the cursor at a log time */
  logsAt: ((t: number) => void) | null = null;
  /** damage events since the last repair (newest last) */
  damageReports: DamageReport[] = [];
  /** headline of the failure that stopped the engine ('' = none) */
  failureText = '';
  /** set by the UI: a new damage event arrived (opens the report) */
  onDamage: ((r: DamageReport) => void) | null = null;
  private damageSavedAt = 0;
  private damageSavedPct = -1;
  private damageLoaded = false;
  private damageDirty = false;
  onLearnData: ((d: { tableId: string; sum: number[]; weight: number[] }) => void) | null = null;
  onSoiResult: ((r: SoiSearchResult) => void) | null = null;
  private readonly listeners = new Set<() => void>();
  private audioRequested = false;
  /** live data log (10 min ring buffer) */
  readonly log: LogBuffer;
  readonly runs: RunManager;
  readonly logChannels: readonly LogChannel[];
  private lastMapName = '';
  testCell: TestCellSettings = { pMbar: 1013, tC: 20, norm: 'ewg', damage: true, shiftMode: 'auto', ron: 98 };

  /** Builder engine of this slot (null for presets) */
  readonly build: SlotBuild | null;

  constructor(def: EngineDefinition, build: SlotBuild | null = null) {
    this.def = def;
    this.build = build;
    this.audio = new AudioEngine(def, def.sound);
    this.worker = new SimWorker();
    // must be the first message: the worker builds the engine from it
    this.send({ type: 'init', baseId: def.baseId ?? def.id, slotId: def.id, name: def.displayName, build });
    this.maps = new MapManager(def, (m) => this.send(m));
    this.logChannels = channelsFor(def);
    this.log = new LogBuffer(this.logChannels.length);
    this.runs = new RunManager(def.id);
    this.worker.onmessage = (ev: MessageEvent<WorkerToMain>) => {
      const d = ev.data;
      if (d.type === 'snapshot') {
        this.snap = d.snap;
        this.perf = d.perf;
        this.recordPull(d.snap);
        if (this.engineState && performance.now() - this.stateSavedAt > 30000) this.saveEngineState();
        if (this.damageDirty) {
          this.damageDirty = false;
          this.saveDamage();
        } else this.maybeSaveDamage(d.snap);
        if (this.snap.pullFinished || this.snap.rollerPullFinished) {
          this.pedal = 0;
          this.send({ type: 'pedal', value: 0 });
        }
      } else if (d.type === 'pullRun') {
        const run = this.runs.add(d.run, this.maps.active.name);
        this.log.addEvent({ t: this.log.tLast, kind: 'pull-end', text: `${run.name} gespeichert` });
      } else if (d.type === 'log') {
        this.log.push(d.block);
        const name = this.maps.active.name;
        if (name !== this.lastMapName) {
          if (this.lastMapName !== '') this.log.addEvent({ t: this.log.tLast, kind: 'map', text: `Map: ${name}` });
          this.lastMapName = name;
        }
      } else if (d.type === 'damage') {
        const r: DamageReport = { ev: d.ev, logT: d.logT, at: Date.now() };
        this.damageReports.push(r);
        if (this.damageReports.length > 30) this.damageReports.shift();
        if (d.ev.fatal) this.failureText = d.ev.title;
        // the snapshot with the new stage arrives after this message → save with the next one
        this.damageDirty = true;
        this.onDamage?.(r);
        this.emit();
      } else if (d.type === 'learnData') {
        this.onLearnData?.(d);
      } else if (d.type === 'soiResult') {
        this.onSoiResult?.(d.result);
      }
    };
    this.audio.onStateChange = () => this.emit();
    void loadSetting<TestCellSettings>(TESTCELL_KEY).then((t) => {
      if (t) this.testCell = { ...this.testCell, ...t };
      this.applyTestCell();
      this.emit();
    });
    void this.loadEngineState();
    void loadSetting<SavedDamage>(this.damageKey).then((d) => {
      this.damageLoaded = true;
      this.damageSavedAt = performance.now();
      if (!d || !d.load?.length) return;
      this.damageReports = d.reports ?? [];
      this.failureText = d.failureText ?? '';
      this.send({ type: 'damageRestore', load: d.load, stage: d.stage, failureText: this.failureText, gearboxGear: d.gearboxGear ?? 0 });
      this.emit();
    });
  }

  // ---------------------------------------------------------------- persistent engine state (Phase 4a)

  /** km, hours, wear, oil, service history of this slot (no effect on the physics yet) */
  engineState: EngineState | null = null;
  private stateSavedAt = 0;

  private get stateKey(): string {
    return `state:${this.def.id}`;
  }

  private async loadEngineState(): Promise<void> {
    const ids = damageParts(this.def).map((p) => p.id);
    this.engineState = upgradeEngineState(await loadSetting<EngineState>(this.stateKey), this.def.id, ids);
    const st = this.engineState;
    const parts: Record<string, { wear: number }> = {};
    for (const [id, p] of Object.entries(st.parts)) parts[id] = { wear: p.wear };
    this.send({ type: 'engineState', hours: st.hours, km: st.odometerKm, parts });
    this.stateSavedAt = performance.now();
    window.addEventListener('pagehide', () => this.saveEngineState());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.saveEngineState();
      else this.audio.resumeIfNeeded();
    });
  }

  /** counters come from the worker; saved every 30 s and when the page is hidden */
  saveEngineState(): Promise<void> {
    const st = this.engineState;
    const s = this.snap;
    if (!st || !s) return Promise.resolve();
    st.hours = s.hours;
    st.odometerKm = s.odometerKm;
    this.stateSavedAt = performance.now();
    return saveSetting(this.stateKey, st);
  }

  /** save counters + damage right now (before switching the engine) */
  persistNow(): Promise<void> {
    return Promise.all([this.saveEngineState(), this.saveDamage()]).then(() => undefined);
  }

  private get damageKey(): string {
    return `damage:${this.def.id}`;
  }

  /** persist loads every 10 s when they changed noticeably (damage survives a reload) */
  private maybeSaveDamage(s: SimSnapshot): void {
    if (!this.damageLoaded) return;
    const now = performance.now();
    if (now - this.damageSavedAt < 10000) return;
    if (Math.abs(s.damageMaxPct - this.damageSavedPct) < 1) return;
    this.saveDamage();
  }

  private saveDamage(): Promise<void> {
    const s = this.snap;
    if (!s || !this.damageLoaded) return Promise.resolve();
    this.damageSavedAt = performance.now();
    this.damageSavedPct = s.damageMaxPct;
    return saveSetting<SavedDamage>(this.damageKey, {
      load: s.damageLoad.slice(),
      stage: s.damageStage.slice(),
      failureText: this.failureText,
      gearboxGear: s.damagedGear,
      reports: this.damageReports,
    });
  }

  /** "Reparieren": every part back to new, engine can be started again */
  repair(): void {
    this.send({ type: 'repair' });
    this.damageReports = [];
    this.failureText = '';
    this.damageSavedPct = 0;
    this.damageSavedAt = performance.now();
    void saveSetting<SavedDamage>(this.damageKey, { load: [], stage: [], failureText: '', reports: [] });
    this.log.addEvent({ t: this.log.tLast, kind: 'damage', text: 'Repariert' });
    this.emit();
  }

  /** jump into the data log at a log time (cursor set, live paused) */
  openLogsAt(t: number): void {
    this.setScreen('logs');
    this.logsAt?.(t);
  }

  setTestCell(p: Partial<TestCellSettings>): void {
    this.testCell = { ...this.testCell, ...p };
    this.applyTestCell();
    void saveSetting(TESTCELL_KEY, this.testCell);
    this.emit();
  }

  private applyTestCell(): void {
    const t = this.testCell;
    this.send({ type: 'ambient', pMbar: t.pMbar, tC: t.tC });
    this.send({ type: 'damageEnabled', on: t.damage });
    this.send({ type: 'shiftMode', mode: t.shiftMode });
    this.send({ type: 'ron', ron: t.ron ?? 98 });
  }

  private recordPull(s: SimSnapshot): void {
    if (s.dynoMode === 'pull' && s.pedalEffective >= 99.5 && s.runState === 'run') {
      this.pullRec.push({ rpm: s.rpm, lambda: s.lambda, egtC: s.egtC, airMg: s.airMg, mg: s.mg, limiter: s.limiter });
    }
    if (s.pullFinished) {
      if (this.pullRec.length >= 30) {
        this.lastPull = this.pullRec;
        this.emit();
      }
      this.pullRec = [];
    } else if (s.dynoMode !== 'pull' && this.pullRec.length) {
      this.pullRec = [];
    }
  }

  /** start audio on the first user gesture (iOS requirement) */
  ensureAudio(): void {
    if (this.audioRequested) {
      this.audio.resumeIfNeeded();
      return;
    }
    this.audioRequested = true;
    void this.audio.unlock((port) => this.send({ type: 'audioPort', port }, [port]));
  }

  send(m: MainToWorker, transfer: Transferable[] = []): void {
    this.worker.postMessage(m, transfer);
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(): void {
    for (const fn of this.listeners) fn();
  }

  openLogs(): void {
    this.logsLive?.();
    this.setScreen('logs');
  }

  openTuneAt(tableId: string, axes: Record<AxisKind, number>): void {
    this.setScreen('tune');
    this.tuneJump?.(tableId, axes);
  }

  setScreen(s: ScreenId): void {
    this.screen = s;
    this.emit();
  }

  toggleKey(): void {
    this.ensureAudio();
    this.send({ type: 'key', on: !(this.snap?.keyOn ?? false) });
  }

  startStop(): void {
    this.ensureAudio();
    const st = this.snap?.runState;
    if (st === 'run' || st === 'crank') this.send({ type: 'stop' });
    else this.send({ type: 'start' });
  }

  setPedal(v: number): void {
    this.pedal = Math.round(Math.min(100, Math.max(0, v)));
    this.send({ type: 'pedal', value: this.pedal });
  }

  setDynoMode(m: DynoMode): void {
    this.ensureAudio();
    this.send({ type: 'dynoMode', mode: m });
  }

  stepTarget(delta: number): void {
    const cur = this.snap?.dynoTargetRpm ?? 2000;
    this.send({ type: 'dynoTarget', rpm: Math.round((cur + delta) / 100) * 100 });
  }

  // ---------------------------------------------------------------- roller dyno (Phase 3b)

  get stand(): Stand {
    return this.snap?.stand ?? 'engine';
  }

  setStand(st: Stand): void {
    this.ensureAudio();
    this.pedal = 0;
    this.send({ type: 'pedal', value: 0 });
    this.clutch = 0;
    this.send({ type: 'clutch', pedal: 0 });
    this.send({ type: 'stand', stand: st });
  }

  setRollerMode(m: RollerMode): void {
    this.ensureAudio();
    this.send({ type: 'rollerMode', mode: m });
  }

  stepRollerTarget(delta: number): void {
    const cur = this.snap?.targetKmh ?? 60;
    this.send({ type: 'rollerTarget', kmh: Math.round((cur + delta) / 5) * 5 });
  }

  /** gear up/down (delta) */
  shift(delta: number): void {
    this.ensureAudio();
    const g = (this.snap?.gear ?? 0) + delta;
    this.send({ type: 'gear', gear: g });
  }

  setGear(g: number): void {
    this.ensureAudio();
    this.send({ type: 'gear', gear: g });
  }

  /** clutch pedal 0 (released) … 1 (pressed) */
  clutch = 0;
  setClutch(p: number): void {
    this.clutch = Math.max(0, Math.min(1, p));
    this.send({ type: 'clutch', pedal: this.clutch });
  }

  toggleXray(): void {
    this.xray = !this.xray;
    this.emit();
  }

  nextView(): void {
    this.viewIndex = (this.viewIndex + 1) % 3;
    this.emit();
  }

  resetEngine(tempC: number): void {
    this.pedal = 0;
    this.send({ type: 'pedal', value: 0 });
    this.send({ type: 'dynoMode', mode: 'free' });
    this.send({ type: 'reset', tempC });
  }
}
