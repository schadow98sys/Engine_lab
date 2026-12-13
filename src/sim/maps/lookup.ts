/** Interpolation auf flachen Tabellen (keine Allokation, für den Physik-Takt). */

/** writes index into out[0] and fraction into out[1] */
function locate(axis: ArrayLike<number>, value: number, out: Float64Array, o: number): void {
  const n = axis.length;
  if (n < 2 || value <= axis[0]) {
    out[o] = 0;
    out[o + 1] = 0;
    return;
  }
  if (value >= axis[n - 1]) {
    out[o] = n - 2;
    out[o + 1] = 1;
    return;
  }
  let i = 0;
  while (i < n - 2 && value > axis[i + 1]) i++;
  out[o] = i;
  out[o + 1] = (value - axis[i]) / (axis[i + 1] - axis[i]);
}

/** Zur Laufzeit änderbare Tabelle. Werte werden in-place überschrieben. */
export class LiveTable {
  readonly x: Float64Array;
  readonly y: Float64Array | null;
  readonly v: Float64Array;
  private readonly tmp = new Float64Array(4);

  constructor(x: readonly number[], y: readonly number[] | undefined, v: readonly number[]) {
    this.x = Float64Array.from(x);
    this.y = y ? Float64Array.from(y) : null;
    this.v = Float64Array.from(v);
  }

  get cols(): number {
    return this.x.length;
  }

  get rows(): number {
    return this.y ? this.y.length : 1;
  }

  set(values: ArrayLike<number>): void {
    if (values.length !== this.v.length) return;
    this.v.set(values);
  }

  lookup(xv: number, yv = 0): number {
    const t = this.tmp;
    locate(this.x, xv, t, 0);
    const i = t[0];
    const fx = t[1];
    const nx = this.x.length;
    const v = this.v;
    if (nx === 1) return v[0];
    if (!this.y) return v[i] + (v[i + 1] - v[i]) * fx;
    locate(this.y, yv, t, 2);
    const j = t[2];
    const fy = t[3];
    const r0 = j * nx;
    const r1 = (this.y.length > 1 ? j + 1 : j) * nx;
    const a = v[r0 + i] + (v[r0 + i + 1] - v[r0 + i]) * fx;
    const b = v[r1 + i] + (v[r1 + i + 1] - v[r1 + i]) * fx;
    return a + (b - a) * fy;
  }

  /**
   * Bilineare Gewichte der 4 Nachbarzellen eines Punkts (für Lernen/Live-Cursor).
   * out: [idx00, w00, idx10, w10, idx01, w01, idx11, w11]
   */
  weights(xv: number, yv: number, out: Float64Array): void {
    const t = this.tmp;
    locate(this.x, xv, t, 0);
    const nx = this.x.length;
    const i = t[0];
    const fx = nx > 1 ? t[1] : 0;
    let j = 0;
    let fy = 0;
    if (this.y) {
      locate(this.y, yv, t, 2);
      j = t[2];
      fy = this.y.length > 1 ? t[3] : 0;
    }
    const i1 = Math.min(nx - 1, i + 1);
    const j1 = this.y ? Math.min(this.y.length - 1, j + 1) : 0;
    out[0] = j * nx + i;
    out[1] = (1 - fx) * (1 - fy);
    out[2] = j * nx + i1;
    out[3] = fx * (1 - fy);
    out[4] = j1 * nx + i;
    out[5] = (1 - fx) * fy;
    out[6] = j1 * nx + i1;
    out[7] = fx * fy;
  }
}

/** Fractional grid position of a value on an axis (0 … n-1), clamped. */
export function axisPos(axis: ArrayLike<number>, value: number): number {
  const n = axis.length;
  if (n < 2 || value <= axis[0]) return 0;
  if (value >= axis[n - 1]) return n - 1;
  let i = 0;
  while (i < n - 2 && value > axis[i + 1]) i++;
  return i + (value - axis[i]) / (axis[i + 1] - axis[i]);
}
