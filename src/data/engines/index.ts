import { buildEngine } from './builder/generate';
import type { SlotBuild } from './builder/spec';
import { AUDI_25_TDI_V6 } from './audi-25-tdi-v6';
import { AUDI_30_TDI_V6 } from './audi-30-tdi-v6';
import { AUDI_40_TDI_V8 } from './audi-40-tdi-v8';
import type { EngineDefinition } from './types';
import { VW_19_TDI_PD } from './vw-19-tdi-pd';
import { VW_20_TDI_CR } from './vw-20-tdi-cr';
import { VW_18T_20V } from './vw-18t-20v';
import { VW_20_TFSI } from './vw-20-tfsi';
import { AUDI_25_TFSI_R5 } from './audi-25-tfsi-r5';
import { BMW_30_N55_R6 } from './bmw-30-n55-r6';
import { VW_10_TSI_R3 } from './vw-10-tsi-r3';

/** All preset engines (read-only). Order = order in the garage's "new slot" list. */
export const PRESETS: readonly EngineDefinition[] = [VW_19_TDI_PD, VW_20_TDI_CR, AUDI_25_TDI_V6, AUDI_30_TDI_V6, AUDI_40_TDI_V8, VW_18T_20V, VW_20_TFSI, AUDI_25_TFSI_R5, BMW_30_N55_R6, VW_10_TSI_R3];

export const DEFAULT_PRESET_ID = VW_19_TDI_PD.id;

export function presetById(id: string): EngineDefinition | undefined {
  return PRESETS.find((p) => p.id === id);
}

/**
 * The engine of a garage slot: the preset's data with the slot's id (storage key for maps, runs,
 * logs, damage and engine state) and the slot's name. The first slot of a preset keeps the preset
 * id, so data saved before the garage existed (Phase 1–3) belongs to it without migration.
 */
export function defForSlot(baseId: string, slotId: string, name: string, build?: SlotBuild | null): EngineDefinition {
  if (build) {
    // Builder engine: generated from its BuildSpec + test-run calibration (baseId = own slot id)
    const d = buildEngine(build.spec, slotId, build.cal);
    return { ...d, displayName: name || d.displayName };
  }
  const p = presetById(baseId) ?? presetById(DEFAULT_PRESET_ID)!;
  return { ...p, id: slotId, baseId: p.id, displayName: name || p.displayName };
}

/** garage slots of Builder engines use this baseId */
export const CUSTOM_BASE_ID = 'custom';
