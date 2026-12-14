/// <reference lib="webworker" />
import type { BuildCal, BuildSpec } from '../data/engines/builder/spec';
import { runTestBench } from './builder-cal';

/** Prüflauf in its own worker: the main simulation and the UI keep running meanwhile. */
declare const self: DedicatedWorkerGlobalScope;

export type BuilderWorkerIn = { type: 'run'; spec: BuildSpec };
export type BuilderWorkerOut =
  | { type: 'progress'; frac: number; text: string }
  | { type: 'done'; cal: BuildCal }
  | { type: 'error'; message: string };

self.onmessage = (ev: MessageEvent<BuilderWorkerIn>) => {
  if (ev.data.type !== 'run') return;
  try {
    let last = 0;
    const cal = runTestBench(ev.data.spec, (p) => {
      const now = performance.now();
      if (now - last < 80 && p.frac < 1) return;
      last = now;
      self.postMessage({ type: 'progress', frac: p.frac, text: p.text } satisfies BuilderWorkerOut);
    });
    self.postMessage({ type: 'done', cal } satisfies BuilderWorkerOut);
  } catch (e) {
    self.postMessage({ type: 'error', message: (e as Error).message } satisfies BuilderWorkerOut);
  }
};
