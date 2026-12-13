import type { EngineDefinition } from './types';
import { VW_19_TDI_PD } from './vw-19-tdi-pd';

/** All preset engines (read-only). Order = order in the garage's "new slot" list. */
export const PRESETS: readonly EngineDefinition[] = [VW_19_TDI_PD];

export const DEFAULT_PRESET_ID = VW_19_TDI_PD.id;

export function presetById(id: string): EngineDefinition | undefined {
  return PRESETS.find((p) => p.id === id);
}

/**
 * The engine of a garage slot: the preset's data with the slot's id (storage key for maps, runs,
 * logs, damage and engine state) and the slot's name. The first slot of a preset keeps the preset
 * id, so data saved before the garage existed (Phase 1–3) belongs to it without migration.
 */
export function defForSlot(baseId: string, slotId: string, name: string): EngineDefinition {
  const p = presetById(baseId) ?? presetById(DEFAULT_PRESET_ID)!;
  return { ...p, id: slotId, baseId: p.id, displayName: name || p.displayName };
}
