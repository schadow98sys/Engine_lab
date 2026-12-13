import type { EngineDefinition } from '../data/engines/types';
import { exportMap, SERIE_ID, serieMap, specById, tablesFor, validateImport } from '../sim/maps/registry';
import type { MapExport, MapSet, TableSpec } from '../sim/maps/types';
import { loadSetting, saveSetting } from './storage';

interface UndoEntry {
  tableId: string;
  before: number[];
  after: number[];
  label: string;
}

interface UndoStack {
  undo: UndoEntry[];
  redo: UndoEntry[];
}

const UNDO_MAX = 100;

/**
 * Map-Verwaltung: Serie (schreibgeschützt) + eigene Maps, aktive Map, Undo/Redo pro Map,
 * Speichern in IndexedDB, JSON Export/Import. Jede Änderung geht sofort an die Simulation.
 */
export class MapManager {
  readonly def: EngineDefinition;
  readonly specs: readonly TableSpec[];
  private readonly serie: MapSet;
  private user: MapSet[] = [];
  private activeId = SERIE_ID;
  private readonly stacks = new Map<string, UndoStack>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly listeners = new Set<() => void>();
  /** sends tables to the simulation */
  private readonly push: (m: { type: 'maps'; tables: Record<string, number[]> } | { type: 'mapPatch'; id: string; values: number[] }) => void;
  /** last info message for the UI (e.g. "Serie ist schreibgeschützt …") */
  notice: { text: string; t: number } | null = null;
  ready: Promise<void>;

  constructor(def: EngineDefinition, push: MapManager['push']) {
    this.def = def;
    this.specs = tablesFor(def);
    this.serie = serieMap(def);
    this.push = push;
    this.ready = this.load();
  }

  private get storeKey(): string {
    return `maps:${this.def.id}`;
  }

  private async load(): Promise<void> {
    const saved = await loadSetting<{ maps: MapSet[]; active: string }>(this.storeKey);
    if (saved && Array.isArray(saved.maps)) {
      // keep only maps that still fit the engine definition
      this.user = saved.maps.filter((m) => {
        try {
          validateImport(this.def, { ...exportMap(this.def, m) });
          return true;
        } catch {
          return false;
        }
      });
      if (this.user.some((m) => m.id === saved.active)) this.activeId = saved.active;
    }
    this.pushAll();
    this.emit();
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void saveSetting(this.storeKey, { maps: this.user, active: this.activeId });
    }, 600);
  }

  /** re-send the active map (e.g. after the worker restarted) */
  pushAll(): void {
    this.push({ type: 'maps', tables: this.active.tables });
  }

  get maps(): MapSet[] {
    return [this.serie, ...this.user];
  }

  get active(): MapSet {
    return this.user.find((m) => m.id === this.activeId) ?? this.serie;
  }

  spec(id: string): TableSpec {
    const s = specById(this.def, id);
    if (!s) throw new Error(`unbekannte Tabelle ${id}`);
    return s;
  }

  values(tableId: string): number[] {
    return this.active.tables[tableId];
  }

  serieValues(tableId: string): number[] {
    return this.serie.tables[tableId];
  }

  /** true if the table differs from the series values */
  isModified(tableId: string): boolean {
    const a = this.active.tables[tableId];
    const b = this.serie.tables[tableId];
    for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 1e-9) return true;
    return false;
  }

  select(id: string): void {
    if (id === this.activeId) return;
    if (!this.maps.some((m) => m.id === id)) return;
    this.activeId = id;
    this.pushAll();
    this.scheduleSave();
    this.emit();
  }

  private uniqueName(base: string): string {
    const names = new Set(this.maps.map((m) => m.name));
    if (!names.has(base)) return base;
    for (let i = 2; ; i++) if (!names.has(`${base} (${i})`)) return `${base} (${i})`;
  }

  private nextStageName(): string {
    const names = new Set(this.maps.map((m) => m.name));
    for (let i = 1; ; i++) if (!names.has(`Stage ${i}`)) return `Stage ${i}`;
  }

  /** copy the active map under a new name and activate it */
  duplicate(name?: string): MapSet {
    const src = this.active;
    const now = Date.now();
    const m: MapSet = {
      id: `m${now.toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`,
      name: this.uniqueName((name ?? this.nextStageName()).trim().slice(0, 40) || this.nextStageName()),
      engineId: this.def.id,
      readOnly: false,
      tables: Object.fromEntries(Object.entries(src.tables).map(([k, v]) => [k, [...v]])),
      created: now,
      modified: now,
    };
    this.user.push(m);
    this.activeId = m.id;
    this.pushAll();
    this.scheduleSave();
    this.emit();
    return m;
  }

  rename(id: string, name: string): void {
    const m = this.user.find((x) => x.id === id);
    const n = name.trim().slice(0, 40);
    if (!m || !n) return;
    m.name = n;
    m.modified = Date.now();
    this.scheduleSave();
    this.emit();
  }

  remove(id: string): void {
    const i = this.user.findIndex((x) => x.id === id);
    if (i < 0) return;
    this.user.splice(i, 1);
    this.stacks.delete(id);
    if (this.activeId === id) {
      this.activeId = SERIE_ID;
      this.pushAll();
    }
    this.scheduleSave();
    this.emit();
  }

  private stack(): UndoStack {
    let s = this.stacks.get(this.activeId);
    if (!s) {
      s = { undo: [], redo: [] };
      this.stacks.set(this.activeId, s);
    }
    return s;
  }

  get canUndo(): boolean {
    return (this.stacks.get(this.activeId)?.undo.length ?? 0) > 0;
  }

  get canRedo(): boolean {
    return (this.stacks.get(this.activeId)?.redo.length ?? 0) > 0;
  }

  /**
   * Write a table of the active map. If the active map is Serie, a copy ("Stage N") is
   * created first – Serie always stays untouched.
   */
  setTable(tableId: string, values: number[], label: string): void {
    const spec = this.spec(tableId);
    const p = Math.pow(10, spec.decimals);
    const clean = values.map((v) => {
      const c = v < spec.min ? spec.min : v > spec.max ? spec.max : v;
      return Math.round(c * p) / p;
    });
    if (this.active.readOnly) {
      const m = this.duplicate();
      this.notice = { text: `Serie ist schreibgeschützt – deine Änderungen landen in „${m.name}“.`, t: performance.now() };
    }
    const cur = this.active.tables[tableId];
    if (clean.every((v, i) => v === cur[i])) return;
    const st = this.stack();
    st.undo.push({ tableId, before: [...cur], after: clean, label });
    if (st.undo.length > UNDO_MAX) st.undo.shift();
    st.redo.length = 0;
    this.apply(tableId, clean);
  }

  private apply(tableId: string, values: number[]): void {
    const m = this.active;
    m.tables[tableId] = values;
    m.modified = Date.now();
    this.push({ type: 'mapPatch', id: tableId, values });
    this.scheduleSave();
    this.emit();
  }

  /** returns the table that changed, so the UI can show it */
  undo(): string | null {
    const st = this.stacks.get(this.activeId);
    const e = st?.undo.pop();
    if (!st || !e) return null;
    st.redo.push(e);
    this.apply(e.tableId, [...e.before]);
    return e.tableId;
  }

  redo(): string | null {
    const st = this.stacks.get(this.activeId);
    const e = st?.redo.pop();
    if (!st || !e) return null;
    st.undo.push(e);
    this.apply(e.tableId, [...e.after]);
    return e.tableId;
  }

  exportActive(): MapExport {
    return exportMap(this.def, this.active);
  }

  /** import JSON text as a new map; throws with a readable message */
  importJson(text: string): MapSet {
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new Error('Die Datei ist kein gültiges JSON.');
    }
    const { name, tables } = validateImport(this.def, raw);
    const now = Date.now();
    const m: MapSet = {
      id: `m${now.toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`,
      name: this.uniqueName(name),
      engineId: this.def.id,
      readOnly: false,
      tables,
      created: now,
      modified: now,
    };
    this.user.push(m);
    this.activeId = m.id;
    this.pushAll();
    this.scheduleSave();
    this.emit();
    return m;
  }
}
