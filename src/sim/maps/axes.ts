import type { AxisInfo, AxisKind } from './types';

function kfmt(v: number): string {
  if (Math.abs(v) < 1000) return String(Math.round(v));
  const k = v / 1000;
  return `${Number.isInteger(k) ? k.toFixed(0) : k.toFixed(2).replace(/0$/, '')}k`;
}

export const AXES: Record<AxisKind, AxisInfo> = {
  rpm: { label: 'Drehzahl', unit: 'rpm', format: kfmt },
  pedal: { label: 'Pedal', unit: '%', format: (v) => String(Math.round(v)) },
  mg: { label: 'Menge', unit: 'mg', format: (v) => String(Math.round(v)) },
  air: { label: 'Luftmasse', unit: 'mg/Hub', format: (v) => String(Math.round(v)) },
  coolant: { label: 'Kühlmittel', unit: '°C', format: (v) => String(Math.round(v)) },
  map: { label: 'Saugrohrdruck', unit: 'bar abs', format: (v) => v.toFixed(1) },
  iat: { label: 'Ansaugluft', unit: '°C', format: (v) => String(Math.round(v)) },
  dmap: { label: 'Druckanstieg', unit: 'bar/s', format: (v) => v.toFixed(1) },
  boost: { label: 'Ladedruck-Soll', unit: 'bar abs', format: (v) => v.toFixed(1) },
};
