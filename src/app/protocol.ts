import type { LogBlock } from '../sim/log-recorder';
import type { DynoRun } from '../sim/pull-recorder';
import type { DamageEvent } from '../sim/damage';
import type { DynoMode } from '../sim/dyno';
import type { RollerMode, ShiftMode, Stand } from '../sim/drivetrain';
import type { SimSnapshot } from '../sim/engine-sim';
import type { SoiSearchResult } from '../sim/tools';

export type MainToWorker =
  | { type: 'init'; baseId: string; slotId: string; name: string }
  | { type: 'engineState'; hours: number; km: number; parts: Record<string, { wear: number }> }
  | { type: 'audioPort'; port: MessagePort }
  | { type: 'key'; on: boolean }
  | { type: 'start' }
  | { type: 'stop' }
  | { type: 'pedal'; value: number }
  | { type: 'dynoMode'; mode: DynoMode }
  | { type: 'dynoTarget'; rpm: number }
  | { type: 'reset'; tempC: number }
  | { type: 'rateMode'; mode: 'auto' | number }
  /** replace all maps (map switch) */
  | { type: 'maps'; tables: Record<string, number[]> }
  /** one edited table */
  | { type: 'mapPatch'; id: string; values: number[] }
  | { type: 'learn'; on: boolean }
  | { type: 'learnReset' }
  | { type: 'learnGet' }
  | { type: 'soiSearch' }
  | { type: 'ambient'; pMbar: number; tC: number }
  | { type: 'damageEnabled'; on: boolean }
  | { type: 'repair' }
  | { type: 'damageRestore'; load: number[]; stage: number[]; failureText: string; gearboxGear?: number }
  // roller dyno / drivetrain (Phase 3b)
  | { type: 'stand'; stand: Stand }
  | { type: 'rollerMode'; mode: RollerMode }
  | { type: 'rollerTarget'; kmh: number }
  | { type: 'gear'; gear: number }
  | { type: 'clutch'; pedal: number }
  | { type: 'shiftMode'; mode: ShiftMode }
  | { type: 'pullGear'; gear: number };

export interface SimPerf {
  /** current physics rate in Hz */
  rate: number;
  /** share of real time spent computing physics (0..1), averaged over ~1 s */
  load: number;
  auto: boolean;
  /** number of automatic rate reductions since start */
  downgrades: number;
}

export type WorkerToMain =
  | { type: 'snapshot'; snap: SimSnapshot; perf: SimPerf }
  | { type: 'learnData'; tableId: string; sum: number[]; weight: number[] }
  | { type: 'soiResult'; result: SoiSearchResult; error?: string }
  | { type: 'log'; block: LogBlock }
  | { type: 'damage'; ev: DamageEvent; logT: number }
  | { type: 'pullRun'; run: Omit<DynoRun, 'id' | 'name' | 'engineId' | 'mapName' | 'createdAt' | 'pinned'> };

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
  /** damage sounds (phase 3) */
  KNOCK: 27,
  KNOCK_CYL: 28,
  TURBO_GRIND: 29,
  HISS: 30,
  HISS_CYL: 31,
  /** counter: increments on every fatal failure (clank) */
  FAIL: 32,
  /** drivetrain on the roller (phase 3b) */
  DT_ON: 33,
  GEAR: 34,
  /** gearbox input shaft rpm (from the wheels) */
  IN_RPM: 35,
  /** clutch torque / 250 Nm */
  GEAR_LOAD: 36,
  KMH: 37,
  /** clutch slip power, normalised 0..1 */
  SLIP: 38,
  /** counter: increments on every grinding shift (crunch) */
  GRIND: 39,
  /** damaged gear whine 0..1 */
  WHINE_DMG: 40,
  SIZE: 41,
} as const;

/** Messages from main thread to the worklet (sound profile changes, analysis). */
export type MainToWorklet =
  | { type: 'profile'; profile: Record<string, number> }
  | { type: 'engine'; cylinders: number; firingOffsets: number[]; evoDeg: number; runnerLengths: number[]; downpipe: number; midpipe: number; tailpipe: number; injection: string }
  | { type: 'mute'; muted: boolean };
