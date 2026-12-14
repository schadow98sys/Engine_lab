import { CRANKS, type BuildSpec } from './spec';

const mod = (a: number, m: number): number => ((a % m) + m) % m;

/** base TDC angle (mod 360) of every cylinder (index = cylinder − 1) from crank + bank geometry */
export function cylinderBaseAngles(spec: Pick<BuildSpec, 'layout' | 'cylinders' | 'crank' | 'bankAngle' | 'splitPinDeg'>): number[] | null {
  const crank = CRANKS.find((c) => c.id === spec.crank && c.layout === spec.layout && c.cylinders === spec.cylinders);
  if (!crank) return null;
  if (spec.layout !== 'V') return crank.throws.map((t) => mod(t, 360));
  // V: the right bank reaches TDC later by bank angle + split-pin offset
  const off = spec.bankAngle + spec.splitPinDeg;
  return [...crank.throws.map((t) => mod(t, 360)), ...crank.throws.map((t) => mod(t + off, 360))];
}

export interface FiringResult {
  /** firing TDC per cylinder (index = cylinder − 1), cylinder 1 at 0 */
  tdc: number[];
  /** intervals in firing order (°), sum 720 */
  intervals: number[];
  ok: boolean;
  /** all intervals equal (±0.5°) */
  even: boolean;
  /** why not ok */
  error?: string;
}

/**
 * Firing TDCs for a given firing order: every cylinder can fire at its base angle or 360° later;
 * the next cylinder in the order takes the first possibility after the previous one.
 */
export function firingFor(spec: Pick<BuildSpec, 'layout' | 'cylinders' | 'crank' | 'bankAngle' | 'splitPinDeg' | 'firingOrder'>): FiringResult {
  const n = spec.cylinders;
  const base = cylinderBaseAngles(spec);
  const order = spec.firingOrder;
  const bad = (error: string): FiringResult => ({ tdc: [], intervals: [], ok: false, even: false, error });
  if (!base) return bad('Die Kurbelwelle passt nicht zur Bauform.');
  if (order.length !== n || new Set(order).size !== n || order.some((c) => !Number.isInteger(c) || c < 1 || c > n)) {
    return bad(`Die Zündfolge muss jeden Zylinder 1–${n} genau einmal enthalten.`);
  }
  const t0 = base[order[0] - 1];
  const tdc = new Array<number>(n).fill(0);
  let prev = 0;
  tdc[order[0] - 1] = 0;
  for (let k = 1; k < n; k++) {
    const c = order[k] - 1;
    let a = mod(base[c] - t0, 360);
    while (a <= prev + 1e-6) a += 360;
    tdc[c] = a;
    prev = a;
  }
  if (prev >= 720 - 1e-6) return bad('Mit dieser Kurbelwelle kann die Zündfolge nicht funktionieren: Ein Zylinder müsste in einer Umdrehung zweimal zünden.');
  // relative to cylinder 1
  const t1 = tdc[0];
  for (let c = 0; c < n; c++) tdc[c] = mod(tdc[c] - t1, 720);
  const sorted = order.map((c) => tdc[c - 1]);
  const intervals: number[] = [];
  for (let k = 0; k < n; k++) {
    const a = sorted[k];
    const b = k + 1 < n ? sorted[k + 1] : sorted[0] + 720;
    intervals.push(Math.round(mod(b - a, 720) * 10) / 10 || 720);
  }
  const even = intervals.every((iv) => Math.abs(iv - 720 / n) < 0.5);
  const tiny = intervals.some((iv) => iv < 1);
  if (tiny) return { tdc, intervals, ok: false, even: false, error: 'Zwei Zylinder würden gleichzeitig zünden.' };
  return { tdc, intervals, ok: true, even };
}

/**
 * Suggest a firing order for the crank: tries every combination of "base angle or +360°",
 * prefers even intervals, then avoids neighbouring cylinders of one bank firing back to back.
 */
export function suggestFiringOrder(spec: Pick<BuildSpec, 'layout' | 'cylinders' | 'crank' | 'bankAngle' | 'splitPinDeg'>): number[] | null {
  const n = spec.cylinders;
  const base = cylinderBaseAngles(spec);
  if (!base) return null;
  const half = spec.layout === 'V' ? n / 2 : n;
  const bankOf = (c: number) => (spec.layout === 'V' && c > half ? 1 : 0);
  let best: number[] | null = null;
  let bestScore = Infinity;
  const combos = 1 << (n - 1);
  const ang = new Array<number>(n);
  for (let m = 0; m < combos; m++) {
    ang[0] = 0;
    for (let c = 1; c < n; c++) ang[c] = mod(base[c] - base[0], 360) + ((m >> (c - 1)) & 1 ? 360 : 0);
    const order = Array.from({ length: n }, (_, i) => i + 1).sort((a, b) => ang[a - 1] - ang[b - 1] || a - b);
    let dev = 0;
    let zero = false;
    for (let k = 0; k < n; k++) {
      const a = ang[order[k] - 1];
      const b = k + 1 < n ? ang[order[k + 1] - 1] : 720;
      const iv = b - a;
      if (iv < 1) zero = true;
      dev = Math.max(dev, Math.abs(iv - 720 / n));
    }
    if (zero) continue;
    let adj = 0;
    for (let k = 0; k < n; k++) {
      const a = order[k];
      const b = order[(k + 1) % n];
      if (bankOf(a) === bankOf(b)) {
        adj += Math.abs(a - b) === 1 ? 2 : 0.5;
      }
    }
    // tie-break: lexicographically smallest order
    const lex = order.reduce((s, c, i) => s + c * Math.pow(0.07, i), 0);
    const score = Math.round(dev * 10) * 1000 + adj * 10 + lex;
    if (score < bestScore) {
      bestScore = score;
      best = order;
    }
  }
  return best;
}
