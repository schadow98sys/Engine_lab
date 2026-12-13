import { fft } from './fft';
import { estimateRpm } from './orders';

export interface RunUpAnalysis {
  times: number[];
  rpms: number[];
  /** dB relative to the strongest order, averaged over frames above idle + 300 rpm */
  orders: { order: number; db: number }[];
  peakRpm: number;
  startRpm: number;
  /** seconds from 10 % to 90 % of the speed rise */
  riseTime: number;
}

/**
 * Order tracking for a throttle blip: per frame (85 ms) the engine speed is
 * estimated from the firing frequency, then order levels are read at that speed.
 */
export function analyzeRunUp(x: Float32Array, sr: number, start: number, end: number, cylinders: number, maxOrder = 12): RunUpAnalysis {
  const size = 4096;
  const hop = 1024;
  const win = new Float64Array(size);
  for (let i = 0; i < size; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1));
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const mag = new Float64Array(size / 2);
  const times: number[] = [];
  const rpms: number[] = [];
  const frames: number[][] = [];
  let prev = 0;
  for (let p = start; p + size <= end; p += hop) {
    for (let i = 0; i < size; i++) {
      re[i] = x[p + i] * win[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k < size / 2; k++) mag[k] = Math.hypot(re[k], im[k]);
    const lo = prev ? Math.max(500, prev - 700) : 500;
    const hi = prev ? Math.min(6000, prev + 900) : 5500;
    const rpm = estimateRpm(mag, sr, size, cylinders, lo, hi);
    prev = rpm;
    times.push((p - start) / sr);
    rpms.push(rpm);
    const f0 = rpm / 60;
    const row: number[] = [];
    for (let o = 0.5; o <= maxOrder + 1e-9; o += 0.5) {
      const b = Math.round((f0 * o * size) / sr);
      let m = 0;
      for (let k = Math.max(1, b - 1); k <= Math.min(mag.length - 1, b + 1); k++) m = Math.max(m, mag[k]);
      row.push(m);
    }
    frames.push(row);
  }
  const startRpm = rpms.length ? Math.min(...rpms.slice(0, Math.max(1, Math.floor(rpms.length / 5)))) : 0;
  const peakRpm = rpms.length ? Math.max(...rpms) : 0;
  const acc = new Array<number>(maxOrder * 2).fill(0);
  let used = 0;
  frames.forEach((row, i) => {
    if (rpms[i] > startRpm + 300) {
      row.forEach((v, j) => (acc[j] += v * v));
      used++;
    }
  });
  const lin = acc.map((v) => Math.sqrt(v / Math.max(1, used)));
  const mx = Math.max(1e-12, ...lin);
  const orders = lin.map((v, j) => ({ order: 0.5 * (j + 1), db: 20 * Math.log10(Math.max(1e-12, v) / mx) }));
  const lo10 = startRpm + 0.1 * (peakRpm - startRpm);
  const hi90 = startRpm + 0.9 * (peakRpm - startRpm);
  const t10 = times[rpms.findIndex((r) => r >= lo10)] ?? 0;
  const t90 = times[rpms.findIndex((r) => r >= hi90)] ?? 0;
  return { times, rpms, orders, peakRpm, startRpm, riseTime: Math.max(0, t90 - t10) };
}
