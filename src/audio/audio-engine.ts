import type { SoundProfile } from '../data/engines/types';
import type { EngineDefinition } from '../data/engines/types';
import { synthConfigFor } from './synth-config';
import type { WorkletMessage } from './worklet/engine-processor';
import workletUrl from './worklet/engine-processor.ts?worker&url';

/**
 * Main-thread side of the sound: creates the AudioContext (48 kHz), loads the
 * worklet and connects it directly to the simulation worker via a MessagePort.
 * iOS needs a user gesture before audio may start: call unlock() from a tap.
 */
export class AudioEngine {
  ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private readonly def: EngineDefinition;
  private profile: SoundProfile;
  private muted = false;
  stalls = 0;
  state: 'idle' | 'starting' | 'running' | 'error' = 'idle';
  error = '';
  onStateChange: (() => void) | null = null;

  constructor(def: EngineDefinition, profile: SoundProfile) {
    this.def = def;
    this.profile = { ...profile };
  }

  /** must be called from a user gesture (tap). Returns a port for the sim worker. */
  async unlock(connectWorker: (port: MessagePort) => void): Promise<void> {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') await this.ctx.resume();
      return;
    }
    this.state = 'starting';
    this.onStateChange?.();
    try {
      // iOS 17+: play through the silent switch like a media app
      const nav = navigator as Navigator & { audioSession?: { type: string } };
      if (nav.audioSession) nav.audioSession.type = 'playback';
      const ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
      this.ctx = ctx;
      const resumed = ctx.resume();
      await ctx.audioWorklet.addModule(workletUrl);
      const node = new AudioWorkletNode(ctx, 'engine-processor', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
      this.node = node;
      node.port.onmessage = (ev: MessageEvent<{ type: string; count: number }>) => {
        if (ev.data.type === 'stall') this.stalls = ev.data.count;
      };
      this.post({ type: 'init', config: synthConfigFor(this.def), profile: this.profile });
      this.post({ type: 'mute', muted: this.muted });
      const ch = new MessageChannel();
      node.port.postMessage({ type: 'simPort', port: ch.port1 } satisfies WorkletMessage, [ch.port1]);
      connectWorker(ch.port2);
      node.connect(ctx.destination);
      await resumed;
      this.state = 'running';
    } catch (e) {
      this.state = 'error';
      this.error = e instanceof Error ? e.message : String(e);
    }
    this.onStateChange?.();
  }

  /**
   * iOS keeps a context 'suspended' (or 'interrupted' after a call/other app) when it was
   * created outside a real gesture, e.g. right after a reload. Every later tap retries.
   */
  resumeIfNeeded(): void {
    const c = this.ctx;
    if (!c || c.state === 'running' || c.state === 'closed') return;
    c.resume().then(
      () => {
        if (this.state !== 'error') this.state = 'running';
        this.onStateChange?.();
      },
      () => undefined,
    );
  }

  /** release the audio hardware before a reload (iOS otherwise may keep the old session busy) */
  async close(): Promise<void> {
    const c = this.ctx;
    if (!c || c.state === 'closed') return;
    try {
      await c.close();
    } catch {
      /* already gone */
    }
  }

  private post(m: WorkletMessage): void {
    this.node?.port.postMessage(m);
  }

  setProfile(p: Partial<SoundProfile>): void {
    Object.assign(this.profile, p);
    this.post({ type: 'profile', profile: p });
  }

  getProfile(): SoundProfile {
    return { ...this.profile };
  }

  setMuted(m: boolean): void {
    this.muted = m;
    this.post({ type: 'mute', muted: m });
  }

  get isMuted(): boolean {
    return this.muted;
  }

  get sampleRate(): number {
    return this.ctx?.sampleRate ?? 0;
  }

  get outputLatencyMs(): number {
    const c = this.ctx;
    if (!c) return 0;
    return ((c.baseLatency || 0) + (c.outputLatency || 0)) * 1000;
  }
}
