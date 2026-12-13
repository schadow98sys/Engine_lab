import { writeFileSync } from 'node:fs';
import { renderOffline } from '../src/audio/offline';
import { VW_19_TDI_PD } from '../src/data/engines/vw-19-tdi-pd';

const out = process.argv[2] ?? '/tmp/tdi.wav';
const res = renderOffline(VW_19_TDI_PD, 16, [
  { at: 0.0, do: (s) => s.setKey(true) },
  { at: 0.3, do: (s) => s.start() },
  { at: 4.0, do: (s) => s.setPedal(100) },
  { at: 4.8, do: (s) => s.setPedal(0) },
  { at: 7.5, do: (s) => s.setPedal(100) },
  { at: 9.5, do: (s) => s.setPedal(0) },
  { at: 13.0, do: (s) => s.stop() },
]);
const { left, right, sampleRate } = res;
let peak = 0, sum = 0, maxD = 0;
for (let i = 0; i < left.length; i++) { const v = left[i]; peak = Math.max(peak, Math.abs(v)); sum += v * v; if (i) maxD = Math.max(maxD, Math.abs(v - left[i - 1])); }
console.log('peak', peak.toFixed(3), 'rms', Math.sqrt(sum / left.length).toFixed(4), 'maxDelta', maxD.toFixed(3));
// per-second rms
const secs: string[] = [];
for (let s = 0; s < 16; s++) { let a = 0, p = 0; for (let i = s * sampleRate; i < (s + 1) * sampleRate; i++) { a += left[i] ** 2; p = Math.max(p, Math.abs(left[i])); } secs.push(`${s}:${Math.sqrt(a / sampleRate).toFixed(3)}/${p.toFixed(2)}`); }
console.log(secs.join(' '));
const n = left.length;
const buf = Buffer.alloc(44 + n * 4);
buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22); buf.writeUInt32LE(sampleRate, 24);
buf.writeUInt32LE(sampleRate * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 4, 40);
for (let i = 0; i < n; i++) { buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, left[i])) * 32767), 44 + i * 4); buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, right[i])) * 32767), 46 + i * 4); }
writeFileSync(out, buf);
console.log('wrote', out);
