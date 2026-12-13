import type { EngineDefinition } from '../data/engines/types';
import type { SynthEngineConfig } from './dsp/engine-synth';

export function synthConfigFor(def: EngineDefinition): SynthEngineConfig {
  const spacing = 720 / def.cylinders;
  const offsets: number[] = [];
  for (let c = 1; c <= def.cylinders; c++) offsets.push(def.firingOrder.indexOf(c) * spacing);
  return {
    cylinders: def.cylinders,
    firingOffsets: offsets,
    evoDeg: def.valveTiming.evo,
    ivcDeg: def.valveTiming.ivc,
    evcDeg: def.valveTiming.evc,
    runnerLengths: [...def.exhaust.runnerLengths],
    downpipe: def.exhaust.downpipeLength,
    midpipe: def.exhaust.midpipeLength,
    tailpipe: def.exhaust.tailpipeLength,
    injection: def.injection.system,
    turboBlades: def.turbo.compressorBlades,
  };
}
