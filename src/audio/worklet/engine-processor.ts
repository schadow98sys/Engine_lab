import type { SoundProfile } from '../../data/engines/types';
import { EngineSynth, type SynthEngineConfig } from '../dsp/engine-synth';

// Minimal AudioWorklet global scope typings (not part of TS's DOM lib).
declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: unknown);
}

export type WorkletMessage =
  | { type: 'init'; config: SynthEngineConfig; profile: SoundProfile }
  | { type: 'simPort'; port: MessagePort }
  | { type: 'profile'; profile: Partial<SoundProfile> }
  | { type: 'mute'; muted: boolean };

class EngineProcessor extends AudioWorkletProcessor {
  private synth: EngineSynth | null = null;
  private underruns = 0;
  private lastFrameAt = 0;
  private blocks = 0;

  constructor() {
    super();
    this.port.onmessage = (ev: MessageEvent<WorkletMessage>) => this.onMessage(ev.data);
  }

  private onMessage(m: WorkletMessage): void {
    switch (m.type) {
      case 'init':
        this.synth = new EngineSynth(sampleRate, m.config, m.profile);
        break;
      case 'simPort':
        m.port.onmessage = (ev: MessageEvent<Float32Array>) => {
          this.synth?.setFrame(ev.data);
          this.lastFrameAt = this.blocks;
        };
        break;
      case 'profile':
        this.synth?.setProfile(m.profile);
        break;
      case 'mute':
        this.synth?.setMuted(m.muted);
        break;
    }
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    const l = out[0];
    const r = out[1] ?? out[0];
    this.blocks++;
    if (!this.synth) {
      l.fill(0);
      if (r !== l) r.fill(0);
      return true;
    }
    // frames arrive every ~4 ms (≈1.5 blocks); count gaps > 50 ms as sim stalls
    if (this.blocks - this.lastFrameAt > 19 && this.lastFrameAt > 0) {
      this.underruns++;
      this.lastFrameAt = this.blocks;
      this.port.postMessage({ type: 'stall', count: this.underruns });
    }
    this.synth.process(l, r, l.length);
    return true;
  }
}

registerProcessor('engine-processor', EngineProcessor);
