import { describe, expect, it } from 'vitest';
import { analyzeSegment } from '../../src/audio/analysis/orders';
import { renderOffline } from '../../src/audio/offline';
import { VW_19_TDI_PD } from '../../src/data/engines/vw-19-tdi-pd';

const SR = 48000;

/** max absolute second difference = "click energy" of a segment */
function clickMetric(x: Float32Array, a: number, b: number): number {
  let m = 0;
  for (let i = Math.max(2, a); i < b; i++) {
    const d2 = Math.abs(x[i] - 2 * x[i - 1] + x[i - 2]);
    if (d2 > m) m = d2;
  }
  return m;
}

describe('engine synth (offline, same code as the AudioWorklet)', () => {
  const full = renderOffline(VW_19_TDI_PD, 14, [
    { at: 0, do: (s) => s.setKey(true) },
    { at: 0.2, do: (s) => s.start() },
    { at: 3, do: (s) => s.setPedal(100) },
    { at: 3.8, do: (s) => s.setPedal(0) },
    { at: 6, do: (s) => { s.setDynoMode('hold'); s.setDynoTarget(2500); s.setPedal(100); } },
    { at: 9, do: (s) => s.setPedal(0) },
    { at: 11, do: (s) => s.stop() },
  ]);

  it('produces finite samples that never hit full scale', () => {
    let peak = 0;
    for (const ch of [full.left, full.right]) {
      for (let i = 0; i < ch.length; i++) {
        expect(Number.isFinite(ch[i])).toBe(true);
        peak = Math.max(peak, Math.abs(ch[i]));
      }
    }
    expect(peak).toBeLessThan(0.99);
    expect(peak).toBeGreaterThan(0.05);
  });

  it('is louder under load than at idle and goes silent after stop', () => {
    const rms = (a: number, b: number) => {
      let s = 0;
      for (let i = a * SR; i < b * SR; i++) s += full.left[i] ** 2;
      return Math.sqrt(s / ((b - a) * SR));
    };
    const idle = rms(1.5, 2.8);
    const wot = rms(7.5, 8.8);
    expect(wot).toBeGreaterThan(idle * 2);
    expect(rms(13.5, 14)).toBeLessThan(idle * 0.2);
  });

  it('idle spectrum is dominated by the 2nd/4th engine order (R4 firing frequency)', () => {
    const a = analyzeSegment(full.left, SR, Math.round(1.6 * SR), Math.round(2.9 * SR), 4);
    let sum = 0;
    const b0 = Math.round((1.6 * SR) / 128);
    const b1 = Math.round((2.9 * SR) / 128);
    for (let i = b0; i < b1; i++) sum += full.rpmTrack[i];
    const simRpm = sum / (b1 - b0);
    // the analysis finds the simulated speed from the sound alone (±3 %)
    expect(Math.abs(a.rpm - simRpm) / simRpm).toBeLessThan(0.03);
    const o = (k: number) => a.orders.find((x) => x.order === k)!.db;
    expect(Math.max(o(2), o(4))).toBeGreaterThan(-3);
    expect(o(2)).toBeGreaterThan(o(1.5) + 10);
    expect(o(4)).toBeGreaterThan(o(3) + 10);
  });

  it('parameter jumps (sliders, mute) do not click', () => {
    // only tonal layers that should not contain intentional impulses
    const base = { nail: 0, pdTick: 0, mechanical: 0, starter: 0, reverb: 0.3 };
    const res = renderOffline(VW_19_TDI_PD, 5, [
      { at: 0, do: (s) => { s.setKey(true); s.start(); } },
      { at: 2.5, do: (_s, y) => y.setProfile({ exhaust: 3, exhaustDepth: 0, exhaustResonance: 1, intake: 3, reverb: 1 }) },
      { at: 3.5, do: (_s, y) => y.setMuted(true) },
      { at: 4.2, do: (_s, y) => y.setMuted(false) },
    ], { profile: base });
    const steady = clickMetric(res.left, 1.5 * SR, 2.4 * SR);
    const afterJump = clickMetric(res.left, 2.5 * SR, 2.55 * SR);
    const afterMute = clickMetric(res.left, 3.5 * SR, 3.6 * SR);
    const afterUnmute = clickMetric(res.left, 4.2 * SR, 4.3 * SR);
    // smoothed changes: the steepest sample-to-sample curvature stays within the range of the normal signal
    expect(afterJump).toBeLessThan(steady * 3 + 1e-3);
    expect(afterMute).toBeLessThan(steady * 2 + 1e-3);
    expect(afterUnmute).toBeLessThan(steady * 2 + 1e-3);
  });

  it('start and stop of the engine have no hard discontinuity', () => {
    const res = renderOffline(VW_19_TDI_PD, 6, [
      { at: 0, do: (s) => s.setKey(true) },
      { at: 0.5, do: (s) => s.start() },
      { at: 3.5, do: (s) => s.stop() },
    ], { profile: { nail: 0, pdTick: 0, mechanical: 0, reverb: 0 } });
    let maxStep = 0;
    for (let i = 1; i < res.left.length; i++) maxStep = Math.max(maxStep, Math.abs(res.left[i] - res.left[i - 1]));
    expect(maxStep).toBeLessThan(0.25);
  });
});
