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
  // 170 ms frames, zero-padded 4× so the low idle firing frequency (~30 Hz) is resolved
  const frame = 8192;
  const size = 32768;
  const hop = 2048;
  const win = new Float64Array(frame);
  for (let i = 0; i < frame; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (frame - 1));
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const mag = new Float64Array(size / 2);
  const times: number[] = [];
  const rpms: number[] = [];
  const frames: number[][] = [];
  let prev = 0;
  for (let p = start; p + frame <= end; p += hop) {
    re.fill(0);
    im.fill(0);
    for (let i = 0; i < frame; i++) re[i] = x[p + i] * win[i];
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
      for (let k = Math.max(1, b - 3); k <= Math.min(mag.length - 1, b + 3); k++) m = Math.max(m, mag[k]);
      row.push(m);
    }
    frames.push(row);
  }
  const head = rpms.slice(0, Math.max(1, Math.floor(rpms.length / 5))).sort((a, b) => a - b);
  const startRpm = head.length ? head[Math.floor(head.length / 2)] : 0;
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
