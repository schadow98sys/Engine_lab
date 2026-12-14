import type { TableData } from '../../sim/maps/types';
import type { Table2D } from '../../sim/table';

/**
 * Shared builder for the series calibration of the Phase-4a diesels.
 * Same structure as the hand-written 1.9 TDI maps (see vw-19-tdi-pd.ts), parameterised per engine.
 * All maps are our own calibration of the simulation model, not copied from a real ECU.
 */
export interface DieselCalInput {
  rpm: readonly number[];
  pedal?: readonly number[];
  /** mg/stroke axis (rows of 2D maps) */
  mg: readonly number[];
  /** fresh air per cylinder and stroke (mg) axis of the smoke limiter */
  air: readonly number[];
  /** manifold pressure axis of the VE table (bar abs) */
  bar: readonly number[];
  /** full-load quantity per rpm point (mg/stroke) */
  torqueLimit: readonly number[];
  /** quantity at 100 % pedal and low rpm (mg/stroke) */
  demandMaxMg: number;
  /** minimum lambda of the smoke limiter over rpm */
  lambdaMin: { rpm: readonly number[]; v: readonly number[] };
  /** full-load boost target (bar abs) per rpm point */
  boostFull: readonly number[];
  /** boost rises from 1.0 bar abs at mg0 to boostFull at mg1 */
  boostLoadMg: readonly [number, number];
  /** start of injection (° BTDC) */
  soi: (rpm: number, mg: number) => number;
  /** pilot separation (°CA); undefined = system without pilot injection (VP44) */
  pilotDeg?: number;
  /** common rail: rail pressure target (bar) */
  rail?: (rpm: number, mg: number) => number;
  egr: { maxPct: number; mgEnd: number; rpmEnd: number };
  /** VE over rpm at 1 bar, + gain at high boost */
  veRpm: readonly number[];
  veBoostGain: number;
  /** VTG pre-control: closes with rpm from r0 to r1 */
  vtg: { r0: number; r1: number; maxClosedAtHighRpm: number };
  /** optional: full-load vane opening (0 closed … 1 open) per rpm point, replaces the r0/r1 ramp */
  vtgOpenFull?: readonly number[];
  boostLimitAbs: number;
  /** register valve (%) / electric compressor power (%) per rpm point */
  register?: readonly number[];
  ebooster?: readonly number[];
  glow: TableData;
  startMg: TableData;
  idle: TableData;
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

function interp(xs: readonly number[], ys: readonly number[], x: number): number {
  let i = 0;
  while (i < xs.length - 2 && x > xs[i + 1]) i++;
  const t = clamp01((x - xs[i]) / (xs[i + 1] - xs[i]));
  return ys[i] + (ys[i + 1] - ys[i]) * t;
}

export function buildDieselCal(c: DieselCalInput): { ve: Table2D; tables: Record<string, TableData> } {
  const RPM = c.rpm;
  const PEDAL = c.pedal ?? [0, 10, 20, 30, 40, 50, 60, 80, 100];
  const grid = (ys: readonly number[], f: (x: number, y: number, i: number) => number) => ys.flatMap((y) => RPM.map((x, i) => f(x, y, i)));
  const rMax = RPM[RPM.length - 1];
  const demand = grid(PEDAL, (r, p) => r1(c.demandMaxMg * Math.pow(p / 100, 1.15) * (1 - 0.12 * Math.max(0, (r - 2000) / (rMax - 2000)))));
  const smoke = grid(c.air, (r, air) => Math.min(100, r1(air / (14.5 * interp(c.lambdaMin.rpm, c.lambdaMin.v, r)))));
  const [m0, m1] = c.boostLoadMg;
  const boostAt = (i: number, m: number) => 1.0 + (c.boostFull[i] - 1.0) * clamp01((m - m0) / (m1 - m0));
  const boostTarget = grid(c.mg, (_r, m, i) => r2(boostAt(i, m)));
  const vtgPilot = grid(c.mg, (r, m, i) => {
    const w = clamp01((r2(boostAt(i, m)) - 1.05) / 0.5);
    const ffLoad = c.vtgOpenFull
      ? c.vtgOpenFull[i]
      : Math.min(c.vtg.maxClosedAtHighRpm, Math.max(0.1, 0.15 + (0.55 * (r - c.vtg.r0)) / (c.vtg.r1 - c.vtg.r0)));
    return Math.round((1 - (0.6 * (1 - w) + ffLoad * w)) * 100);
  });
  const soi = grid(c.mg, (r, m) => r1(c.soi(r, m)));
  const egr = grid(c.mg, (r, m) => Math.round(c.egr.maxPct * clamp01((c.egr.mgEnd - m) / 15) * clamp01((c.egr.rpmEnd - r) / 1500)));
  const ve = c.bar.map((b) => c.veRpm.map((v) => Math.round((v + c.veBoostGain * clamp01((b - 1) / 1.2)) * 1000) / 1000));

  const tables: Record<string, TableData> = {
    'fuel.demand': { x: RPM, y: PEDAL, v: demand },
    'fuel.torque': { x: RPM, v: c.torqueLimit },
    'fuel.smoke': { x: RPM, y: c.air, v: smoke },
    'timing.soi': { x: RPM, y: c.mg, v: soi },
    'boost.target': { x: RPM, y: c.mg, v: boostTarget },
    'boost.vtg': { x: RPM, y: c.mg, v: vtgPilot },
    'boost.limit': { x: RPM, v: RPM.map(() => c.boostLimitAbs) },
    'egr.rate': { x: RPM, y: c.mg, v: egr },
    'start.glow': c.glow,
    'start.mg': c.startMg,
    'idle.target': c.idle,
  };
  if (c.pilotDeg !== undefined) tables['timing.pilot'] = { x: RPM, y: c.mg, v: grid(c.mg, () => c.pilotDeg!) };
  if (c.rail) tables['fuel.rail'] = { x: RPM, y: c.mg, v: grid(c.mg, (r, m) => Math.round(c.rail!(r, m) / 10) * 10) };
  if (c.register) tables['boost.register'] = { x: RPM, v: c.register };
  if (c.ebooster) tables['boost.ebooster'] = { x: RPM, v: c.ebooster };
  return { ve: { x: RPM, y: c.bar, v: ve }, tables };
}
