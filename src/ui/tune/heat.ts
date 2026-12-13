/** Heatmap colours like the reference: blue → green → yellow → orange → red (muted). */
const STOPS: [number, number, number, number][] = [
  [0.0, 52, 112, 156],
  [0.18, 62, 140, 120],
  [0.36, 104, 160, 74],
  [0.56, 186, 178, 74],
  [0.76, 206, 128, 62],
  [1.0, 196, 72, 56],
];

export function heatRgb(t: number, out: [number, number, number] = [0, 0, 0]): [number, number, number] {
  const x = t < 0 ? 0 : t > 1 ? 1 : t;
  let i = 0;
  while (i < STOPS.length - 2 && x > STOPS[i + 1][0]) i++;
  const a = STOPS[i];
  const b = STOPS[i + 1];
  const f = (x - a[0]) / (b[0] - a[0]);
  out[0] = a[1] + (b[1] - a[1]) * f;
  out[1] = a[2] + (b[2] - a[2]) * f;
  out[2] = a[3] + (b[3] - a[3]) * f;
  return out;
}

export function heatCss(t: number): string {
  const [r, g, b] = heatRgb(t);
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}

/** value range used for colouring (never zero-width) */
export function rangeOf(values: readonly number[]): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  if (!(hi - lo > 1e-9)) return [lo - 1, hi + 1];
  return [lo, hi];
}
