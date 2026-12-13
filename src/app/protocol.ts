import type { DynoMode } from '../sim/dyno';
import type { SimSnapshot } from '../sim/engine-sim';

export type MainToWorker =
  | { type: 'audioPort'; port: MessagePort }
  | { type: 'key'; on: boolean }
  | { type: 'start' }
  | { type: 'stop' }
  | { type: 'pedal'; value: number }
  | { type: 'dynoMode'; mode: DynoMode }
  | { type: 'dynoTarget'; rpm: number }
  | { type: 'reset'; tempC: number }
  | { type: 'rateMode'; mode: 'auto' | number };

export interface SimPerf {
  /** current physics rate in Hz */
  rate: number;
  /** share of real time spent computing physics (0..1), averaged over ~1 s */
  load: number;
  auto: boolean;
  /** number of automatic rate reductions since start */
  downgrades: number;
}

export type WorkerToMain = { type: 'snapshot'; snap: SimSnapshot; perf: SimPerf };

/** Allowed physics rates, highest first. */
export const SIM_RATES = [20000, 15000, 10000, 7500] as const;

/**
 * Layout of the Float32Array the worker sends to the audio worklet (~250 Hz).
 * Fixed indices so the worklet never has to allocate or parse objects.
 */
export const AF = {
  RPM: 0,
  CRANK: 1,
  RUNNING: 2,
  STARTER: 3,
  LOAD: 4,
  BOOST: 5,
  TURBO_RPM: 6,
  AIRFLOW: 7,
  PEDAL: 8,
  GOVERNOR: 9,
  OVERRUN: 10,
  MG: 11,
  COOLANT: 12,
  VTG: 13,
  PEM: 14,
  COMB_RATE: 15, // + cylinder index (4)
  PEVO: 19, // + cylinder index (4)
  MISFIRE: 23, // + cylinder index (4)
  SIZE: 27,
} as const;

/** Messages from main thread to the worklet (sound profile changes, analysis). */
export type MainToWorklet =
  | { type: 'profile'; profile: Record<string, number> }
  | { type: 'engine'; cylinders: number; firingOffsets: number[]; evoDeg: number; runnerLengths: number[]; downpipe: number; midpipe: number; tailpipe: number; injection: string }
  | { type: 'mute'; muted: boolean };
