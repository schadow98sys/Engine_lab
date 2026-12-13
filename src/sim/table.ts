/**
 * Lookup tables with bilinear interpolation, as used by real ECUs.
 * Axis values must be strictly increasing. Values outside the axis are clamped.
 */
export interface Table1D {
  x: readonly number[];
  v: readonly number[];
}

export interface Table2D {
  /** column axis (e.g. rpm) */
  x: readonly number[];
  /** row axis (e.g. load, mg/stroke, pedal %) */
  y: readonly number[];
  /** row-major values: v[row][col] */
  v: readonly (readonly number[])[];
}

function locate(axis: readonly number[], value: number): [number, number] {
  const n = axis.length;
  if (value <= axis[0]) return [0, 0];
  if (value >= axis[n - 1]) return [n - 2, 1];
  let i = 0;
  while (i < n - 2 && value > axis[i + 1]) i++;
  const t = (value - axis[i]) / (axis[i + 1] - axis[i]);
  return [i, t];
}

export function lookup1D(t: Table1D, x: number): number {
  if (t.x.length === 1) return t.v[0];
  const [i, f] = locate(t.x, x);
  return t.v[i] + (t.v[i + 1] - t.v[i]) * f;
}

export function lookup2D(t: Table2D, x: number, y: number): number {
  const [i, fx] = locate(t.x, x);
  const [j, fy] = locate(t.y, y);
  const r0 = t.v[j];
  const r1 = t.v[j + 1] ?? r0;
  const a = r0[i] + (r0[i + 1] - r0[i]) * fx;
  const b = r1[i] + (r1[i + 1] - r1[i]) * fx;
  return a + (b - a) * fy;
}
