import { PRESETS, presetById, DEFAULT_PRESET_ID, CUSTOM_BASE_ID } from '../data/engines';
import { BUILD_SPEC_VERSION, type SlotBuild } from '../data/engines/builder/spec';
import { analyze, canBuild } from '../data/engines/builder/validate';
import { deleteRecordsOf, deleteSetting, loadSetting, saveSetting } from './storage';

/** One engine in the garage. Maps, runs, logs, damage and engine state are stored under its id. */
export interface Slot {
  id: string;
  name: string;
  /** preset it is based on */
  baseId: string;
  createdAt: number;
  lastUsedAt: number;
  /** Builder engine (baseId 'custom'): its BuildSpec + test-run calibration */
  build?: SlotBuild;
}

const validBuild = (b: unknown): b is SlotBuild => {
  const o = b as SlotBuild | undefined;
  return !!o && !!o.spec && !!o.cal && o.spec.v === BUILD_SPEC_VERSION && Array.isArray(o.cal.boostFull);
};

interface GarageData {
  slots: Slot[];
  /** slot id loaded last (opened on start) */
  last: string;
  /** presets that already got their first slot (a deleted one is not re-added) */
  seeded: string[];
}

const KEY = 'garage';
export const MAX_SLOTS = 24;

/**
 * Garage slots (IndexedDB). Every preset gets one first slot whose id is the preset id – so the
 * 1.9 TDI slot owns everything saved before the garage existed (maps, runs, logs, damage).
 */
export class GarageStore {
  data: GarageData = { slots: [], last: DEFAULT_PRESET_ID, seeded: [] };

  async load(): Promise<void> {
    const d = await loadSetting<GarageData>(KEY);
    if (d && Array.isArray(d.slots)) this.data = { slots: d.slots.filter((s) => (s.baseId === CUSTOM_BASE_ID ? validBuild(s.build) : presetById(s.baseId))), last: d.last, seeded: d.seeded ?? [] };
    let changed = !d;
    for (const p of PRESETS) {
      if (this.data.seeded.includes(p.id)) continue;
      this.data.seeded.push(p.id);
      if (!this.data.slots.some((s) => s.id === p.id)) this.data.slots.push({ id: p.id, name: p.displayName, baseId: p.id, createdAt: Date.now(), lastUsedAt: 0 });
      changed = true;
    }
    if (!this.data.slots.length) {
      // everything deleted: give the default preset back (one engine must exist)
      const p = presetById(DEFAULT_PRESET_ID)!;
      this.data.slots.push({ id: `${p.id}-${Date.now().toString(36)}`, name: p.displayName, baseId: p.id, createdAt: Date.now(), lastUsedAt: 0 });
      changed = true;
    }
    if (!this.get(this.data.last)) {
      this.data.last = this.data.slots[0].id;
      changed = true;
    }
    if (changed) await this.save();
  }

  get slots(): readonly Slot[] {
    return this.data.slots;
  }

  get(id: string): Slot | undefined {
    return this.data.slots.find((s) => s.id === id);
  }

  get current(): Slot {
    return this.get(this.data.last) ?? this.data.slots[0];
  }

  save(): Promise<void> {
    return saveSetting(KEY, this.data);
  }

  async markLoaded(id: string): Promise<void> {
    const s = this.get(id);
    if (!s) return;
    s.lastUsedAt = Date.now();
    this.data.last = id;
    await this.save();
  }

  /** new slot from a preset (factory state) */
  async create(baseId: string, name?: string): Promise<Slot> {
    const p = presetById(baseId);
    if (!p) throw new Error('Unbekannter Motor.');
    if (this.data.slots.length >= MAX_SLOTS) throw new Error(`Maximal ${MAX_SLOTS} Slots.`);
    const slot: Slot = { id: `${p.id}-${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`, name: this.uniqueName(name || p.displayName), baseId: p.id, createdAt: Date.now(), lastUsedAt: 0 };
    this.data.slots.push(slot);
    await this.save();
    return slot;
  }

  /** new slot with a Builder engine (factory state) */
  async createBuilt(build: SlotBuild, name: string): Promise<Slot> {
    if (this.data.slots.length >= MAX_SLOTS) throw new Error(`Maximal ${MAX_SLOTS} Slots.`);
    const slot: Slot = {
      id: `custom-${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`,
      name: this.uniqueName(name.trim().slice(0, 32) || 'Eigenbau'),
      baseId: CUSTOM_BASE_ID,
      createdAt: Date.now(),
      lastUsedAt: 0,
      build: structuredClone(build),
    };
    this.data.slots.push(slot);
    await this.save();
    return slot;
  }

  /**
   * Rebuild a Builder slot in place ("Überschreiben"): new engine data, the maps and the damage
   * start from the new series map, the parts are new – operating hours and km stay.
   */
  async rebuild(id: string, build: SlotBuild): Promise<void> {
    const s = this.get(id);
    if (!s || s.baseId !== CUSTOM_BASE_ID) throw new Error('Nur Eigenbauten können umgebaut werden.');
    s.build = structuredClone(build);
    await this.save();
    const state = await loadSetting<{ parts?: unknown; oil?: unknown }>('state:' + id);
    await deleteSetting('maps:' + id);
    await deleteSetting('damage:' + id);
    if (state && typeof state === 'object') {
      // new parts: wear back to zero, counters stay
      delete state.parts;
      await saveSetting('state:' + id, state);
    }
  }

  /** copy of a slot: same engine, maps, condition and counters (logs and dyno runs stay with the original) */
  async duplicate(id: string): Promise<Slot> {
    const src = this.get(id);
    if (!src) throw new Error('Slot nicht gefunden.');
    const slot = src.build ? await this.createBuilt(src.build, src.name) : await this.create(src.baseId, src.name);
    await writeSlotData(slot.id, await readSlotData(src.id));
    return slot;
  }

  async importSlot(x: SlotExport): Promise<Slot> {
    const slot = x.build ? await this.createBuilt(x.build, x.name) : await this.create(x.baseId, x.name);
    await writeSlotData(slot.id, x.data);
    return slot;
  }

  async exportSlot(id: string): Promise<SlotExport> {
    const s = this.get(id);
    if (!s) throw new Error('Slot nicht gefunden.');
    const out: SlotExport = { format: 'engine-lab-slot', schema: 1, baseId: s.baseId, name: s.name, data: await readSlotData(id) };
    if (s.build) out.build = structuredClone(s.build);
    return out;
  }

  rename(id: string, name: string): Promise<void> {
    const s = this.get(id);
    if (s && name.trim()) s.name = name.trim().slice(0, 32);
    return this.save();
  }

  async remove(id: string): Promise<void> {
    if (this.data.slots.length <= 1) throw new Error('Der letzte Motor kann nicht gelöscht werden.');
    this.data.slots = this.data.slots.filter((s) => s.id !== id);
    if (this.data.last === id) this.data.last = this.data.slots[0].id;
    await this.save();
    await deleteSlotData(id);
  }

  uniqueName(base: string): string {
    const names = new Set(this.data.slots.map((s) => s.name));
    if (!names.has(base)) return base;
    for (let i = 2; ; i++) if (!names.has(`${base} (${i})`)) return `${base} (${i})`;
  }
}

/** settings keys that belong to one slot (value stored under `${prefix}${slotId}`) */
const SLOT_KEYS = ['maps:', 'state:', 'damage:', 'soundProfile:', 'logLanes:'] as const;

/** Everything of a slot that travels with "Kopieren" and the JSON export (not the logs/runs history). */
export interface SlotData {
  maps?: { maps: { engineId: string }[]; active: string };
  state?: unknown;
  damage?: unknown;
  soundProfile?: unknown;
  logLanes?: unknown;
}

export interface SlotExport {
  format: 'engine-lab-slot';
  schema: 1;
  baseId: string;
  name: string;
  data: SlotData;
  /** Builder engines: the BuildSpec travels with the export */
  build?: SlotBuild;
}

const FIELD: Record<(typeof SLOT_KEYS)[number], keyof SlotData> = {
  'maps:': 'maps', 'state:': 'state', 'damage:': 'damage', 'soundProfile:': 'soundProfile', 'logLanes:': 'logLanes',
};

export async function readSlotData(id: string): Promise<SlotData> {
  const out: SlotData = {};
  for (const k of SLOT_KEYS) {
    const v = await loadSetting<unknown>(k + id);
    if (v !== undefined) (out as Record<string, unknown>)[FIELD[k]] = v;
  }
  return out;
}

/** write slot data under a (new) slot id; map sets are re-assigned to that slot */
export async function writeSlotData(id: string, d: SlotData): Promise<void> {
  for (const k of SLOT_KEYS) {
    let v = (d as Record<string, unknown>)[FIELD[k]];
    if (v === undefined) continue;
    if (k === 'maps:' && v && typeof v === 'object') {
      const m = structuredClone(v) as NonNullable<SlotData['maps']>;
      if (Array.isArray(m.maps)) for (const set of m.maps) set.engineId = id;
      v = m;
    }
    if (k === 'state:' && v && typeof v === 'object') v = { ...(v as object), slotId: id };
    await saveSetting(k + id, v);
  }
}

export async function deleteSlotData(id: string): Promise<void> {
  for (const k of SLOT_KEYS) await deleteSetting(k + id);
  await deleteRecordsOf('logs', id);
  await deleteRecordsOf('runs', id);
}

/** checks an imported slot file completely before anything is written */
export function validateSlotImport(raw: unknown): SlotExport {
  if (!raw || typeof raw !== 'object') throw new Error('Keine gültige Datei.');
  const o = raw as Partial<SlotExport>;
  if (o.format !== 'engine-lab-slot') throw new Error('Das ist kein Engine-Lab-Motor.');
  if (o.schema !== 1) throw new Error(`Version ${String(o.schema)} wird nicht unterstützt.`);
  const custom = o.baseId === CUSTOM_BASE_ID;
  if (custom && !validBuild(o.build)) throw new Error('Die Bauanleitung des Eigenbaus fehlt oder ist kaputt.');
  if (custom) {
    let ok = false;
    try {
      ok = canBuild(analyze(o.build!.spec).issues);
    } catch {
      ok = false;
    }
    if (!ok) throw new Error('Der Eigenbau in der Datei lässt sich so nicht bauen (rote Punkte im Builder).');
  }
  if (typeof o.baseId !== 'string' || (!custom && !presetById(o.baseId))) throw new Error(`Unbekannter Motor "${String(o.baseId)}".`);
  if (!o.data || typeof o.data !== 'object') throw new Error('Daten fehlen.');
  const name = typeof o.name === 'string' && o.name.trim() ? o.name.trim().slice(0, 32) : custom ? o.build!.spec.name : presetById(o.baseId)!.displayName;
  const out: SlotExport = { format: 'engine-lab-slot', schema: 1, baseId: o.baseId, name, data: o.data };
  if (custom) out.build = o.build;
  return out;
}
