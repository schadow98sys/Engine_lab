/**
 * Pure Tabellen-Werkzeuge (−, +, %, =, Interp, Smooth) und Auswertungen
 * (Fix from pull, Apply learn). Kein DOM, damit sie getestet werden können.
 */
import type { EngineDefinition } from '../data/engines/types';
import { AFR_STOICH_DIESEL } from '../sim/constants';
import type { TableSpec } from '../sim/maps/types';
import type { PullSample } from './controller';

export interface Grid {
  cols: number;
  rows: number;
}

export type Op =
  | { kind: 'add'; value: number }
  | { kind: 'pct'; value: number }
  | { kind: 'set'; value: number }
  | { kind: 'interp' }
  | { kind: 'smooth' };

/** apply an op to all selected cells (mask[i] = 1); returns new array */
export function applyOp(values: readonly number[], g: Grid, mask: Uint8Array, op: Op): number[] {
  const out = [...values];
  if (op.kind === 'add' || op.kind === 'pct' || op.kind === 'set') {
    for (let i = 0; i < out.length; i++) {
      if (!mask[i]) continue;
      if (op.kind === 'add') out[i] = values[i] + op.value;
      else if (op.kind === 'pct') out[i] = values[i] * (1 + op.value / 100);
      else out[i] = op.value;
    }
    return out;
  }
  // bounding box of the selection
  let c0 = g.cols;
  let c1 = -1;
  let r0 = g.rows;
  let r1 = -1;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const c = i % g.cols;
    const r = Math.floor(i / g.cols);
    if (c < c0) c0 = c;
    if (c > c1) c1 = c;
    if (r < r0) r0 = r;
    if (r > r1) r1 = r;
  }
  if (c1 < 0) return out;
  const at = (c: number, r: number) => values[r * g.cols + c];
  if (op.kind === 'interp') {
    // bilinear from the four corners of the selection box (1D: linear between the ends)
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const i = r * g.cols + c;
        if (!mask[i]) continue;
        const fx = c1 > c0 ? (c - c0) / (c1 - c0) : 0;
        const fy = r1 > r0 ? (r - r0) / (r1 - r0) : 0;
        const top = at(c0, r0) + (at(c1, r0) - at(c0, r0)) * fx;
        const bot = at(c0, r1) + (at(c1, r1) - at(c0, r1)) * fx;
        out[i] = top + (bot - top) * fy;
      }
    }
    return out;
  }
  // smooth: 3×3 (1D: 3-point) average, blended 50 % with the original
  for (let i = 0; i < out.length; i++) {
    if (!mask[i]) continue;
    const c = i % g.cols;
    const r = Math.floor(i / g.cols);
    let s = 0;
    let n = 0;
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const cc = c + dc;
        const rr = r + dr;
        if (cc < 0 || rr < 0 || cc >= g.cols || rr >= g.rows) continue;
        s += at(cc, rr);
        n++;
      }
    }
    out[i] = 0.5 * values[i] + 0.5 * (s / n);
  }
  return out;
}

export interface Proposal {
  values: number[];
  changed: number;
  message: string;
}

const FIX_LAMBDA = 1.2;
const FIX_EGT = 780;

/**
 * Fix from pull: wo λ zu klein oder die EGT zu hoch war, wird die Menge so weit reduziert,
 * dass λ ≥ 1,20 und EGT ≤ 780 °C erreicht werden. Es wird nur korrigiert, nie erhöht.
 */
export function fixFromPull(spec: TableSpec, def: EngineDefinition, values: readonly number[], pull: readonly PullSample[]): Proposal {
  const t = def.ecu.tables[spec.id];
  const out = [...values];
  const xs = t.x;
  let changed = 0;
  const near = (rpm: number) => pull.filter((p) => Math.abs(p.rpm - rpm) < 80);
  for (let i = 0; i < xs.length; i++) {
    const samples = near(xs[i]);
    if (samples.length < 2) continue;
    const avg = (f: (p: PullSample) => number) => samples.reduce((a, p) => a + f(p), 0) / samples.length;
    const lam = avg((p) => p.lambda);
    const egt = avg((p) => p.egtC);
    const mg = avg((p) => p.mg);
    const air = avg((p) => p.airMg);
    if (lam >= FIX_LAMBDA && egt <= FIX_EGT) continue;
    // quantity that meets both limits (EGT above ambient scales ≈ with fuel at constant air)
    let target = mg;
    if (lam < FIX_LAMBDA) target = Math.min(target, (mg * lam) / FIX_LAMBDA);
    if (egt > FIX_EGT) target = Math.min(target, (mg * (FIX_EGT - 200)) / Math.max(1, egt - 200));
    if (spec.id === 'fuel.torque') {
      if (target < out[i] - 0.05) {
        out[i] = Math.max(spec.min, target);
        changed++;
      }
    } else if (spec.id === 'fuel.smoke' && t.y) {
      // nearest air row at this rpm: limit to the fuel the air there allows
      let j = 0;
      for (let k = 1; k < t.y.length; k++) if (Math.abs(t.y[k] - air) < Math.abs(t.y[j] - air)) j = k;
      const idx = j * xs.length + i;
      const lim = Math.min(target * (t.y[j] / Math.max(1, air)), t.y[j] / (AFR_STOICH_DIESEL * FIX_LAMBDA));
      if (lim < out[idx] - 0.05) {
        out[idx] = Math.max(spec.min, lim);
        changed++;
      }
    }
  }
  const message = changed
    ? `${changed} Stützstelle${changed > 1 ? 'n' : ''} korrigiert (Ziel: λ ≥ ${FIX_LAMBDA.toFixed(2)}, EGT ≤ ${FIX_EGT} °C).`
    : `Pull ist sauber: überall λ ≥ ${FIX_LAMBDA.toFixed(2)} und EGT ≤ ${FIX_EGT} °C – nichts zu korrigieren.`;
  return { values: out, changed, message };
}

/** Apply learn: Mittelwert der gelernten Stellung für Zellen mit genug Daten (≥ 0,5 s) */
export function applyLearn(values: readonly number[], sum: readonly number[], weight: readonly number[]): Proposal {
  const out = [...values];
  let changed = 0;
  for (let i = 0; i < out.length; i++) {
    if (weight[i] < 0.5) continue;
    const v = sum[i] / weight[i];
    if (Math.abs(v - out[i]) >= 0.5) {
      out[i] = v;
      changed++;
    }
  }
  const message = changed
    ? `${changed} Zelle${changed > 1 ? 'n' : ''} aus den Lerndaten übernommen.`
    : 'Keine Zelle mit genug Lerndaten (mind. 0,5 s stationär) oder alles passt schon.';
  return { values: out, changed, message };
}
