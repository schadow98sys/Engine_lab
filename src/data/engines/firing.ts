import type { EngineDefinition } from './types';

/**
 * Firing TDC of every cylinder (index = cylinder − 1) in crank degrees 0…720.
 * Presets fire evenly (720/n in firing order); Builder engines can carry uneven intervals.
 */
export function tdcOffsets(def: Pick<EngineDefinition, 'cylinders' | 'firingOrder' | 'firingTdc'>): number[] {
  const out: number[] = [];
  if (def.firingTdc && def.firingTdc.length === def.cylinders) {
    for (let c = 0; c < def.cylinders; c++) out.push(def.firingTdc[c]);
    return out;
  }
  const spacing = 720 / def.cylinders;
  for (let c = 1; c <= def.cylinders; c++) out.push(def.firingOrder.indexOf(c) * spacing);
  return out;
}

export const isNA = (def: Pick<EngineDefinition, 'aspiration'>): boolean => def.aspiration === 'na';
