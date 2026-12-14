import type { TableData } from '../../sim/maps/types';
import type { Table2D } from '../../sim/table';

/**
 * Shared builder for the series calibration of the petrol engines (Phase 4b).
 * All maps are our own calibration of the simulation model, not copied from a real ECU.
 */
export interface PetrolCalInput {
  rpm: readonly number[];
  /** manifold pressure axis (bar abs) of VE / lambda / spark */
  map: readonly number[];
  pedal?: readonly number[];
  /** boost target axis (bar abs) of the wastegate map */
  boost?: readonly number[];
  /** physical VE over rpm at 1 bar */
  veRpm: readonly number[];
  /** VE gain per bar of boost (scavenging), loss in deep vacuum (residual gas) */
  veBoostGain: number;
  veVacuumLoss: number;
  /** full-load boost target per rpm point (bar abs) */
  boostFull: readonly number[];
  /** boost starts at this pedal (%) and reaches full at 100 % */
  boostPedalStart: number;
  /** wastegate duty (% closed) needed for full boost, per rpm point */
  wgFull: readonly number[];
  boostLimitMargin: number;
  /** lambda target: full-load enrichment per rpm point (λ at the highest map point) */
  lambdaFull: readonly number[];
  /** spark advance (° BTDC) */
  ign: (rpm: number, mapBar: number) => number;
  idleRpm: number;
  /** idle throttle base opening (%) warm */
  idleThrottleWarm: number;
  revLimit: number;
  overrunCutRpm: number;
  /** cranking quantity (mg/stroke) warm */
  crankMgWarm: number;
  /** dwell (ms) at low rpm */
  dwellMs: number;
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export function buildPetrolCal(c: PetrolCalInput): { ve: Table2D; tables: Record<string, TableData> } {
  const RPM = c.rpm;
  const MAP = c.map;
  const PEDAL = c.pedal ?? [0, 5, 10, 20, 30, 40, 50, 60, 80, 100];
  const BOOST = c.boost ?? [1.0, 1.2, 1.4, 1.6, 1.8, 2.0, 2.2];
  const grid = (ys: readonly number[], f: (x: number, y: number, i: number) => number) => ys.flatMap((y) => RPM.map((x, i) => f(x, y, i)));

  const vePhys = (i: number, b: number) =>
    c.veRpm[i] * (1 - c.veVacuumLoss * clamp01((1 - b) / 0.8)) + c.veBoostGain * clamp01((b - 1) / 1.0);
  const vePhysRows = MAP.map((b) => RPM.map((_r, i) => Math.round(vePhys(i, b) * 1000) / 1000));

  // the series ECU knows the engine exactly: its VE table equals the physics
  const veEcu = grid(MAP, (_r, b, i) => r1(vePhys(i, b) * 100));
  // stoichiometric up to ~1.1 bar, then enrichment towards the full-load value
  // full enrichment is reached at the full-load boost of that rpm (naturally aspirated range: at 1.0 bar)
  const lambda = grid(MAP, (_r, b, i) => r2(1 - (1 - c.lambdaFull[i]) * clamp01((b - 0.85) / Math.max(0.15, c.boostFull[i] - 0.85))));
  const ign = grid(MAP, (r, b) => r1(c.ign(r, b)));
  const bt = (i: number, p: number) => 1.0 + (c.boostFull[i] - 1.0) * clamp01((p - c.boostPedalStart) / (100 - c.boostPedalStart));
  const boostTarget = grid(PEDAL, (_r, p, i) => r2(bt(i, p)));
  const wg = grid(BOOST, (_r, b, i) => Math.round(Math.min(100, c.wgFull[i] * Math.pow(clamp01((b - 1.0) / Math.max(0.05, c.boostFull[i] - 1.0)), 0.8))));
  // e-gas: progressive pedal, full opening from ~80 % pedal
  const throttle = grid(PEDAL, (_r, p) => Math.round(100 * Math.min(1, Math.pow(p / 80, 1.6))));

  const COOL = [-20, 0, 20, 40, 60, 80, 110];
  const tables: Record<string, TableData> = {
    'fuel.ve': { x: RPM, y: MAP, v: veEcu },
    'fuel.lambda': { x: RPM, y: MAP, v: lambda },
    'fuel.warmup': { x: COOL, v: [40, 28, 16, 8, 3, 0, 0] },
    'fuel.crank': { x: COOL, v: COOL.map((t) => r1(c.crankMgWarm * (1 + 2.2 * clamp01((80 - t) / 100)))) },
    'fuel.accel': { x: [0, 1, 3, 6, 10], v: [0, 3, 8, 14, 18] },
    'ign.base': { x: RPM, y: MAP, v: ign },
    'ign.iat': { x: [-20, 0, 20, 40, 60, 80], v: [1.5, 1, 0, -1, -3, -6] },
    'ign.knock': { x: RPM, v: RPM.map(() => 1) },
    'ign.dwell': { x: RPM, v: RPM.map((r) => r1(c.dwellMs * (r > 5000 ? 1 - 0.25 * clamp01((r - 5000) / 2000) : 1))) },
    // series: normal spark on overrun (the fuel is cut anyway, only a soft burble on lift-off)
    'ign.overrun': { x: RPM, v: RPM.map(() => 8) },
    'boost.target': { x: RPM, y: PEDAL, v: boostTarget },
    'boost.wg': { x: RPM, y: BOOST, v: wg },
    'boost.limit': { x: RPM, v: c.boostFull.map((b) => r2(b + c.boostLimitMargin)) },
    'idle.target': { x: COOL, v: COOL.map((t) => Math.round((c.idleRpm + 350 * clamp01((60 - t) / 80)) / 10) * 10) },
    'idle.throttle': { x: COOL, v: COOL.map((t) => r1(c.idleThrottleWarm * (1 + 0.8 * clamp01((80 - t) / 100)))) },
    'drive.throttle': { x: RPM, y: PEDAL, v: throttle },
    'limit.rev': { x: COOL, v: COOL.map((t) => Math.round((c.revLimit - 2000 * clamp01((50 - t) / 70)) / 50) * 50) },
    'limit.overrun': { x: COOL, v: COOL.map((t) => Math.round((c.overrunCutRpm + 600 * clamp01((50 - t) / 70)) / 50) * 50) },
  };
  return { ve: { x: RPM, y: MAP, v: vePhysRows }, tables };
}
