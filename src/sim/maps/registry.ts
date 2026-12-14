import type { EngineDefinition } from '../../data/engines/types';
import { DIESEL_TABLES } from './diesel-tables';
import { PETROL_TABLES } from './petrol-tables';
import type { MapExport, MapSet, TableSpec } from './types';

const cache = new WeakMap<EngineDefinition, readonly TableSpec[]>();

/**
 * Tabellensatz nach Kraftstoff, gefiltert nach Einspritzsystem und Aufladung
 * (PD-Dauer nur bei Pumpe-Düse, Raildruck nur bei Common Rail, Register nur beim Biturbo …).
 */
export function tablesFor(def: EngineDefinition): readonly TableSpec[] {
  let t = cache.get(def);
  if (!t) {
    t = (def.fuel === 'diesel' ? DIESEL_TABLES : PETROL_TABLES).filter((s) => !s.when || s.when(def));
    cache.set(def, t);
  }
  return t;
}

export function specById(def: EngineDefinition, id: string): TableSpec | undefined {
  return tablesFor(def).find((t) => t.id === id);
}

export const SERIE_ID = 'serie';

/** Die schreibgeschützte Serien-Map aus den Motordaten. */
export function serieMap(def: EngineDefinition): MapSet {
  const tables: Record<string, number[]> = {};
  for (const spec of tablesFor(def)) {
    const t = def.ecu.tables[spec.id];
    if (!t) throw new Error(`Motordaten ${def.id}: Tabelle ${spec.id} fehlt`);
    tables[spec.id] = [...t.v];
  }
  return { id: SERIE_ID, name: 'Serie', engineId: def.id, readOnly: true, tables, created: 0, modified: 0 };
}

export function clampToSpec(spec: TableSpec, v: number): number {
  return v < spec.min ? spec.min : v > spec.max ? spec.max : v;
}

export function exportMap(def: EngineDefinition, map: MapSet): MapExport {
  const axes: MapExport['axes'] = {};
  for (const spec of tablesFor(def)) {
    const t = def.ecu.tables[spec.id];
    axes[spec.id] = t.y ? { x: [...t.x], y: [...t.y] } : { x: [...t.x] };
  }
  return { format: 'engine-lab-map', schema: 2, engineId: def.baseId ?? def.id, name: map.name, axes, tables: { ...map.tables } };
}

/** Prüft einen Import vollständig. Wirft mit klarer Meldung, nichts wird halb übernommen. */
export function validateImport(def: EngineDefinition, raw: unknown): { name: string; tables: Record<string, number[]> } {
  if (!raw || typeof raw !== 'object') throw new Error('Keine gültige JSON-Map.');
  const o = raw as Partial<MapExport>;
  if (o.format !== 'engine-lab-map') throw new Error('Das ist keine Engine-Lab-Map.');
  if (o.schema !== 2) throw new Error(`Map-Version ${String(o.schema)} wird nicht unterstützt.`);
  if (o.engineId !== def.id && o.engineId !== (def.baseId ?? def.id)) throw new Error(`Die Map ist für "${String(o.engineId)}", nicht für ${def.name}.`);
  if (!o.tables || typeof o.tables !== 'object') throw new Error('Tabellen fehlen.');
  const tables: Record<string, number[]> = {};
  for (const spec of tablesFor(def)) {
    const t = def.ecu.tables[spec.id];
    const vals = (o.tables as Record<string, unknown>)[spec.id];
    if (!Array.isArray(vals)) throw new Error(`Tabelle "${spec.title}" fehlt.`);
    if (vals.length !== t.v.length) throw new Error(`Tabelle "${spec.title}" hat ${vals.length} statt ${t.v.length} Werte.`);
    const ax = o.axes?.[spec.id];
    if (ax && (!sameAxis(ax.x, t.x) || !sameAxis(ax.y, t.y))) throw new Error(`Achsen von "${spec.title}" passen nicht.`);
    const out: number[] = [];
    for (const v of vals) {
      if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`Tabelle "${spec.title}" enthält ungültige Werte.`);
      if (v < spec.min - 1e-9 || v > spec.max + 1e-9) {
        throw new Error(`Tabelle "${spec.title}": Wert ${v} liegt außerhalb ${spec.min} … ${spec.max} ${spec.unit}.`);
      }
      out.push(v);
    }
    tables[spec.id] = out;
  }
  const name = typeof o.name === 'string' && o.name.trim() ? o.name.trim().slice(0, 40) : 'Import';
  return { name, tables };
}

function sameAxis(a: readonly number[] | undefined, b: readonly number[] | undefined): boolean {
  if (!a && !b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((v, i) => Math.abs(v - b[i]) < 1e-6);
}
