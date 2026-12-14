import type { EngineDefinition } from '../../data/engines/types';

/**
 * Kennfeld-System: generische Tabellen-Definitionen, unabhängig vom Kraftstoff.
 * Werte liegen flach (row-major) vor: v[row * x.length + col].
 */

export type AxisKind = 'rpm' | 'pedal' | 'mg' | 'air' | 'coolant' | 'map' | 'iat' | 'dmap' | 'boost';

export interface AxisInfo {
  label: string;
  unit: string;
  /** compact label for grid axes, e.g. 1250 → "1.25k" */
  format: (v: number) => string;
}

/** Serien-Tabelle in den Motordaten (src/data/engines). */
export interface TableData {
  x: readonly number[];
  /** fehlt = 1D-Kurve */
  y?: readonly number[];
  /** row-major, Länge x.length · (y?.length ?? 1) */
  v: readonly number[];
}

export type TableGroup = 'FUEL' | 'TIMING' | 'BOOST' | 'EMISSION' | 'START / IDLE' | 'IGNITION' | 'IDLE' | 'LIMITS';

/** Live-Kacheln über dem Grid (alle Werte aus der Simulation). */
export type TileId = 'rpm' | 'boost' | 'lambda' | 'soi' | 'mg' | 'egt' | 'vtg' | 'egr' | 'air' | 'pmax' | 'duration' | 'coolant' | 'pedal' | 'pilot' | 'rail' | 'charge'
  | 'map' | 'knock' | 'duty' | 'cltrim' | 'throttle' | 'wg';

/** Werkzeuge, die mit echten Messungen arbeiten. */
export type QuickTuneKind = 'soi-mbt' | 'vtg-actual' | 'lambda' | 'duration-match' | 've-lambda' | 'ign-mbt';

export interface TableSpec {
  id: string;
  group: TableGroup;
  title: string;
  unit: string;
  decimals: number;
  /** Schrittweite für − / + */
  step: number;
  min: number;
  max: number;
  xAxis: AxisKind;
  yAxis?: AxisKind;
  help: string;
  tiles: readonly TileId[];
  quickTune?: QuickTuneKind;
  /** Grund, warum Quick tune hier nichts tut */
  quickTuneNone?: string;
  fixFromPull?: boolean;
  learn?: boolean;
  /** only engines this returns true for have the table (injection system, charging) */
  when?: (def: EngineDefinition) => boolean;
}

/** Ein Satz Kennfelder für einen Motor ("Serie", "Stage 1", …). */
export interface MapSet {
  id: string;
  name: string;
  engineId: string;
  readOnly: boolean;
  tables: Record<string, number[]>;
  created: number;
  modified: number;
}

/** JSON-Exportformat */
export interface MapExport {
  format: 'engine-lab-map';
  schema: 2;
  engineId: string;
  name: string;
  axes: Record<string, { x: number[]; y?: number[] }>;
  tables: Record<string, number[]>;
}

export function tableSize(t: { x: readonly number[]; y?: readonly number[] }): number {
  return t.x.length * (t.y?.length ?? 1);
}
