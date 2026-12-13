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
}

const TESTCELL_KEY = 'testcell';

export type ScreenId = 'garage' | 'tune' | 'dyno' | 'logs' | 'sound' | 'builder' | 'learn' | 'career' | 'settings';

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
  onLearnData: ((d: { tableId: string; sum: number[]; weight: number[] }) => void) | null = null;
  onSoiResult: ((r: SoiSearchResult) => void) | null = null;
  private readonly listeners = new Set<() => void>();
  private audioRequested = false;
  /** live data log (10 min ring buffer) */
  readonly log: LogBuffer;
  readonly runs: RunManager;
  readonly logChannels: readonly LogChannel[];
  private lastMapName = '';
  testCell: TestCellSettings = { pMbar: 1013, tC: 20, norm: 'ewg', damage: true };

  constructor(def: EngineDefinition) {
    this.def = def;
    this.audio = new AudioEngine(def, def.sound);
    this.worker = new SimWorker();
    this.maps = new MapManager(def, (m) => this.send(m));
    this.logChannels = channelsFor(def.fuel);
    this.log = new LogBuffer(this.logChannels.length);
    this.runs = new RunManager(def.id);
    this.worker.onmessage = (ev: MessageEvent<WorkerToMain>) => {
      const d = ev.data;
      if (d.type === 'snapshot') {
        this.snap = d.snap;
        this.perf = d.perf;
        this.recordPull(d.snap);
        if (this.snap.pullFinished) {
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
    if (this.audioRequested) return;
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
