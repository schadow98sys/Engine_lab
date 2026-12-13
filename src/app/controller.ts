import { AudioEngine } from '../audio/audio-engine';
import type { EngineDefinition } from '../data/engines/types';
import type { DynoMode } from '../sim/dyno';
import type { SimSnapshot } from '../sim/engine-sim';
import type { MainToWorker, SimPerf, WorkerToMain } from './protocol';
import SimWorker from '../sim/worker.ts?worker';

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
  private readonly listeners = new Set<() => void>();
  private audioRequested = false;

  constructor(def: EngineDefinition) {
    this.def = def;
    this.audio = new AudioEngine(def, def.sound);
    this.worker = new SimWorker();
    this.worker.onmessage = (ev: MessageEvent<WorkerToMain>) => {
      if (ev.data.type === 'snapshot') {
        this.snap = ev.data.snap;
        this.perf = ev.data.perf;
        if (this.snap.pullFinished) {
          this.pedal = 0;
          this.send({ type: 'pedal', value: 0 });
        }
      }
    };
    this.audio.onStateChange = () => this.emit();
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
