/**
 * Persistent condition of one engine (one garage slot): mileage, operating hours, wear per part,
 * oil and service history. Phase 4a only lays the foundation – nothing here wears yet and nothing
 * changes the physics (wear = 0, oil = fresh). The Service phase (5) fills it with life.
 *
 * Wear (slow, 0…1, ageing/mileage) is kept apart from the acute load of the damage model
 * (overheating, peak pressure). The damage model reads wear as a pre-load: at wear 0 it behaves
 * exactly as before.
 */

export const ENGINE_STATE_SCHEMA = 1;

/** Oil grades: viscosity class + approval (data only in 4a; effect comes with the Service phase) */
export interface OilGrade {
  id: string;
  /** SAE class, e.g. "5W-40" */
  viscosity: string;
  /** manufacturer approval, e.g. "VW 505 01" */
  approval: string;
}

export const OIL_GRADES: readonly OilGrade[] = [
  { id: '5w40-50501', viscosity: '5W-40', approval: 'VW 505 01' },
  { id: '5w30-50700', viscosity: '5W-30', approval: 'VW 507 00' },
  { id: '0w30-50700', viscosity: '0W-30', approval: 'VW 507 00' },
  { id: '10w40-50500', viscosity: '10W-40', approval: 'VW 505 00' },
  { id: '15w40-50500', viscosity: '15W-40', approval: 'VW 505 00' },
];

export interface PartState {
  /** slow wear 0 (new) … 1 (worn out) */
  wear: number;
  /** when the part was fitted */
  installedAtHours: number;
  installedAtKm: number;
}

export interface OilState {
  gradeId: string;
  /** hours since the last oil change */
  ageHours: number;
  kmSinceChange: number;
  /** soot load (diesel), % by mass */
  sootPct: number;
  /** viscosity loss from shear/oxidation, 0 … 1 */
  viscosityLoss: number;
  /** fuel dilution, % */
  fuelDilutionPct: number;
}

export interface ServiceEntry {
  at: number;
  hours: number;
  km: number;
  /** what was done, e.g. "oil", "timing-belt", "repair" */
  kind: string;
  note: string;
}

export interface EngineState {
  schema: number;
  slotId: string;
  /** distance driven on the roller dyno (road / hold / pull) */
  odometerKm: number;
  /** engine running time */
  hours: number;
  /** by damage part id (piston_1, rod_1, bearing, turbo, gasket, gearbox, clutch, …) */
  parts: Record<string, PartState>;
  oil: OilState;
  history: ServiceEntry[];
}

export function newEngineState(slotId: string, partIds: readonly string[]): EngineState {
  const parts: Record<string, PartState> = {};
  for (const id of partIds) parts[id] = { wear: 0, installedAtHours: 0, installedAtKm: 0 };
  return {
    schema: ENGINE_STATE_SCHEMA,
    slotId,
    odometerKm: 0,
    hours: 0,
    parts,
    oil: { gradeId: OIL_GRADES[0].id, ageHours: 0, kmSinceChange: 0, sootPct: 0, viscosityLoss: 0, fuelDilutionPct: 0 },
    history: [],
  };
}

/** load a saved state; unknown/old data is upgraded, missing parts are added as new */
export function upgradeEngineState(raw: unknown, slotId: string, partIds: readonly string[]): EngineState {
  const fresh = newEngineState(slotId, partIds);
  if (!raw || typeof raw !== 'object') return fresh;
  const o = raw as Partial<EngineState>;
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const parts: Record<string, PartState> = { ...fresh.parts };
  if (o.parts && typeof o.parts === 'object') {
    for (const id of partIds) {
      const p = (o.parts as Record<string, Partial<PartState>>)[id];
      if (p) parts[id] = { wear: Math.min(1, Math.max(0, num(p.wear, 0))), installedAtHours: num(p.installedAtHours, 0), installedAtKm: num(p.installedAtKm, 0) };
    }
  }
  const oil = { ...fresh.oil, ...(o.oil ?? {}) };
  return {
    schema: ENGINE_STATE_SCHEMA,
    slotId,
    odometerKm: Math.max(0, num(o.odometerKm, 0)),
    hours: Math.max(0, num(o.hours, 0)),
    parts,
    oil,
    history: Array.isArray(o.history) ? o.history.slice(-200) : [],
  };
}

/** Service intervals of an engine (data in src/data/engines/, used from the Service phase on) */
export interface ServiceIntervals {
  oilKm: number;
  oilMonths: number;
  timingBeltKm?: number;
  timingChain?: boolean;
  airFilterKm: number;
  fuelFilterKm: number;
  /** diesels */
  glowPlugsKm?: number;
  /** petrol engines */
  sparkPlugsKm?: number;
}

/**
 * Worker-side counters: hours always while the engine runs, km only on the roller dyno.
 * No allocation per step.
 */
export class UsageCounter {
  hours = 0;
  km = 0;

  step(dt: number, running: boolean, speedKmh: number, onRoller: boolean): void {
    if (running) this.hours += dt / 3600;
    if (onRoller && speedKmh > 0.5) this.km += (speedKmh * dt) / 3600;
  }
}
