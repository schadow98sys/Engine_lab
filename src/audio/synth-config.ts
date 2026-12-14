import type { EngineDefinition } from '../data/engines/types';
import type { SynthEngineConfig } from './dsp/engine-synth';

/** teeth of the input-shaft gear from the ratio (constant centre distance, ~55 teeth per pair) */
function meshTeethOf(gears: readonly number[]): number[] {
  return gears.map((r) => Math.max(9, Math.round(55 / (1 + r))));
}

export function synthConfigFor(def: EngineDefinition): SynthEngineConfig {
  const spacing = 720 / def.cylinders;
  const offsets: number[] = [];
  for (let c = 1; c <= def.cylinders; c++) offsets.push(def.firingOrder.indexOf(c) * spacing);
  const banks = def.banks && def.banks.length > 1 ? def.banks : null;
  const bankOf: number[] = [];
  for (let c = 1; c <= def.cylinders; c++) bankOf.push(banks ? Math.max(0, banks.findIndex((b) => b.includes(c))) : 0);
  const nb = banks ? Math.min(2, banks.length) : 1;
  const bankDownpipes: number[] = [];
  for (let b = 0; b < nb; b++) bankDownpipes.push(def.exhaust.bankDownpipes?.[b] ?? def.exhaust.downpipeLength);
  const dt = def.drivetrain;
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
    banks: nb,
    bankOf,
    bankDownpipes,
    valvetrain: def.valvetrainDrive ?? 'belt',
    flowRef: def.turbo.flowRef ?? 0.13,
    turboRefRpm: def.turbo.refRpm,
    turbo2Blades: def.turbo2 ? def.turbo2.compressorBlades : 0,
    turbo2RefRpm: def.turbo2 ? def.turbo2.refRpm : 1,
    eBoostBlades: def.eBooster ? def.eBooster.blades : 0,
    eBoostMaxRpm: def.eBooster ? def.eBooster.maxRpm : 1,
    petrol: def.fuel === 'petrol',
    meshTeeth: dt ? [...(dt.meshTeeth ?? meshTeethOf(dt.gears))] : [11, 18, 25, 31, 35],
  };
}
