import type { TableSpec } from './types';

/**
 * Benzin-Kennfelder: nur die Struktur. Physik und Serienwerte kommen mit dem ersten
 * Benzinmotor (Phase 4). Solange es keinen gibt, wird dieser Satz nirgends angezeigt.
 */
export const PETROL_TABLES: readonly TableSpec[] = [
  { id: 'fuel.ve', group: 'FUEL', title: 'Fuel VE', unit: '%', decimals: 1, step: 0.5, min: 0, max: 130, xAxis: 'rpm', yAxis: 'map', help: 'Füllungsgrad', tiles: ['rpm', 'boost', 'lambda', 'egt'] },
  { id: 'fuel.lambda', group: 'FUEL', title: 'Lambda-Soll', unit: 'λ', decimals: 2, step: 0.01, min: 0.7, max: 1.1, xAxis: 'rpm', yAxis: 'map', help: 'Ziel-Lambda', tiles: ['rpm', 'boost', 'lambda', 'egt'] },
  { id: 'ign.base', group: 'IGNITION', title: 'Zündung', unit: '°v.OT', decimals: 1, step: 0.5, min: -10, max: 50, xAxis: 'rpm', yAxis: 'map', help: 'Zündzeitpunkt', tiles: ['rpm', 'boost', 'lambda', 'egt'] },
  { id: 'boost.target', group: 'BOOST', title: 'Ladedruck-Soll', unit: 'bar abs', decimals: 2, step: 0.05, min: 0.9, max: 3.2, xAxis: 'rpm', help: 'Ziel-Ladedruck', tiles: ['rpm', 'boost'] },
  { id: 'idle.target', group: 'IDLE', title: 'Leerlauf-Soll', unit: 'rpm', decimals: 0, step: 10, min: 600, max: 1400, xAxis: 'coolant', help: 'Leerlaufdrehzahl', tiles: ['rpm', 'coolant'] },
];
