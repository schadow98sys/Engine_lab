import { AF } from '../app/protocol';
import { fillFrame } from '../app/frame';
import type { EngineDefinition, SoundProfile } from '../data/engines/types';
import { EngineSim } from '../sim/engine-sim';
import { EngineSynth } from './dsp/engine-synth';
import { synthConfigFor } from './synth-config';

export type ScenarioAction = (sim: EngineSim, synth: EngineSynth) => void;
export interface ScenarioEvent {
  at: number;
  do: ScenarioAction;
}

export interface OfflineResult {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  /** averaged rpm per audio block (128 samples) for analysis */
  rpmTrack: Float32Array;
}

/**
 * Runs simulation + synthesis faster than real time, exactly like worker + worklet
 * would (sim at simRate, frames to the synth every 4 ms, 128-sample blocks).
 */
export function renderOffline(
  def: EngineDefinition,
  seconds: number,
  events: ScenarioEvent[],
  opts: { sampleRate?: number; simRate?: number; profile?: Partial<SoundProfile>; sim?: EngineSim; warmup?: number } = {},
): OfflineResult {
  const sr = opts.sampleRate ?? 48000;
  const simRate = opts.simRate ?? 20000;
  const sim = opts.sim ?? new EngineSim(def);
  const synth = new EngineSynth(sr, synthConfigFor(def), { ...def.sound, ...opts.profile });
  const total = Math.round(seconds * sr);
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  const block = 128;
  const rpmTrack = new Float32Array(Math.ceil(total / block));
  const frame = new Float32Array(AF.SIZE);
  const bl = new Float32Array(block);
  const br = new Float32Array(block);
  const sorted = [...events].sort((a, b) => a.at - b.at);
  let ev = 0;
  let simT = 0;
  let nextFrame = 0;
  const dtSim = 1 / simRate;
  let snap = sim.snapshot();
  for (let pos = 0, bi = 0; pos < total; pos += block, bi++) {
    const tEnd = (pos + block) / sr;
    while (simT < tEnd) {
      while (ev < sorted.length && sorted[ev].at <= simT) sorted[ev++].do(sim, synth);
      sim.step(dtSim);
      simT += dtSim;
      if (simT >= nextFrame) {
        nextFrame += 0.004;
        sim.tools(0.004);
        snap = sim.snapshot(snap);
        fillFrame(frame, sim, snap);
        synth.setFrame(frame);
      }
    }
    const n = Math.min(block, total - pos);
    synth.process(bl, br, n);
    left.set(bl.subarray(0, n), pos);
    right.set(br.subarray(0, n), pos);
    rpmTrack[bi] = snap.rpm;
  }
  return { left, right, sampleRate: sr, rpmTrack };
}
