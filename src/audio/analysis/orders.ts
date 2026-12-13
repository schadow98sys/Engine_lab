import { averagedSpectrum } from './fft';

export interface SpectrumAnalysis {
  sampleRate: number;
  fftSize: number;
  /** linear magnitude per bin */
  magnitude: Float64Array;
  /** estimated or given engine speed */
  rpm: number;
  rpmEstimated: boolean;
  /** level (dB, relative to strongest order) for orders 0.5, 1, 1.5 … maxOrder */
  orders: { order: number; db: number }[];
  /** energy per octave band (dB relative to total) */
  bands: { from: number; to: number; db: number }[];
}

const BANDS: [number, number][] = [
  [20, 63], [63, 125], [125, 250], [250, 500], [500, 1000], [1000, 2000], [2000, 4000], [4000, 8000], [8000, 16000],
];

function binOf(freq: number, sr: number, size: number): number {
  return Math.round((freq * size) / sr);
}

/** peak magnitude in a small window around a frequency */
function peakNear(mag: Float64Array, freq: number, sr: number, size: number, widthHz: number): number {
  const b0 = Math.max(1, binOf(freq - widthHz, sr, size));
  const b1 = Math.min(mag.length - 1, binOf(freq + widthHz, sr, size));
  let m = 0;
  for (let b = b0; b <= b1; b++) if (mag[b] > m) m = mag[b];
  return m;
}

/**
 * Estimate engine speed from the firing frequency: harmonic sum over the firing
 * order and its multiples (orders cylinders/2 · k for a 4-stroke).
 */
export function estimateRpm(mag: Float64Array, sr: number, size: number, cylinders: number, minRpm = 500, maxRpm = 5500): number {
  const firingOrder = cylinders / 2;
  let best = minRpm;
  let bestScore = -Infinity;
  for (let rpm = minRpm; rpm <= maxRpm; rpm += 5) {
    const f1 = (rpm / 60) * firingOrder;
    const w = Math.max(1.5 * (sr / size), f1 * 0.02);
    // hits on the firing harmonics minus energy between them (rejects sub-/super-harmonic candidates)
    let score = 0;
    for (let k = 1; k <= 8; k++) {
      const f = f1 * k;
      if (f > sr / 2) break;
      score += peakNear(mag, f, sr, size, w) - peakNear(mag, f - f1 * 0.5, sr, size, w);
    }
    if (score > bestScore) {
      bestScore = score;
      best = rpm;
    }
  }
  return best;
}

export function analyzeSegment(
  x: Float32Array, sr: number, start: number, end: number, cylinders: number, rpm?: number, maxOrder = 12,
): SpectrumAnalysis {
  // pick an FFT size that gives < 1.5 Hz resolution if the segment allows it
  let size = 32768;
  while (size > 2048 && size > end - start) size >>= 1;
  const mag = averagedSpectrum(x, start, end, size);
  const est = rpm === undefined;
  const r = rpm ?? estimateRpm(mag, sr, size, cylinders);
  const f0 = r / 60;
  const orders: { order: number; db: number }[] = [];
  let maxLin = 1e-12;
  const lin: number[] = [];
  for (let o = 0.5; o <= maxOrder + 1e-9; o += 0.5) {
    const v = peakNear(mag, f0 * o, sr, size, Math.max(1, f0 * 0.04));
    lin.push(v);
    if (v > maxLin) maxLin = v;
  }
  lin.forEach((v, i) => orders.push({ order: 0.5 * (i + 1), db: 20 * Math.log10(Math.max(1e-12, v) / maxLin) }));
  let total = 1e-18;
  const bandE = BANDS.map(([a, b]) => {
    let e = 0;
    for (let k = binOf(a, sr, size); k < Math.min(mag.length, binOf(b, sr, size)); k++) e += mag[k] * mag[k];
    total += e;
    return e;
  });
  const bands = BANDS.map(([a, b], i) => ({ from: a, to: b, db: 10 * Math.log10(Math.max(1e-18, bandE[i]) / total) }));
  return { sampleRate: sr, fftSize: size, magnitude: mag, rpm: r, rpmEstimated: est, orders, bands };
}

export interface Deviation {
  text: string;
  severity: number;
}

/** Human-readable comparison (German, for the UI). Positive dB = recording stronger. */
export function compareAnalyses(rec: SpectrumAnalysis, syn: SpectrumAnalysis): Deviation[] {
  const out: Deviation[] = [];
  for (let i = 0; i < rec.orders.length; i++) {
    const a = rec.orders[i];
    const b = syn.orders[i];
    if (!b) continue;
    const d = a.db - b.db;
    if (Math.abs(d) >= 6 && (a.db > -30 || b.db > -30)) {
      out.push({
        severity: Math.abs(d),
        text: `${a.order.toFixed(1)}. Ordnung: in der Aufnahme ${d > 0 ? '+' : ''}${d.toFixed(0)} dB ${d > 0 ? 'stärker' : 'schwächer'} als in der Synthese`,
      });
    }
  }
  for (let i = 0; i < rec.bands.length; i++) {
    const d = rec.bands[i].db - syn.bands[i].db;
    if (Math.abs(d) >= 4) {
      const band = rec.bands[i];
      out.push({
        severity: Math.abs(d) * 1.2,
        text: `Band ${band.from}–${band.to} Hz: Synthese ${d > 0 ? 'zu leise' : 'zu laut'} (${d > 0 ? '+' : ''}${d.toFixed(0)} dB in der Aufnahme)`,
      });
    }
  }
  out.sort((x, y) => y.severity - x.severity);
  return out;
}
