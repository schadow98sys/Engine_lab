import type { EngineDefinition, FuelType } from '../data/engines/types';
import type { SimSnapshot } from './engine-sim';

/** One data-log channel. `get` reads the value from a snapshot (worker side). */
export interface LogChannel {
  id: string;
  label: string;
  unit: string;
  decimals: number;
  color: string;
  /** default y range for drawing (auto-expands if the data leaves it) */
  min: number;
  max: number;
  get: (s: SimSnapshot) => number;
}

const C = {
  white: '#e8ecf2', grey: '#8b95a5', blue: '#5ab8ff', yellow: '#f5c84c', green: '#9be15d', red: '#ff6b5a',
  purple: '#c58bff', teal: '#5fe0c0', orange: '#ff9a4d', sky: '#7fc8ff', pink: '#ff7ac6', lime: '#d4f06a',
};

/** Diesel channels (order = order in the channel picker and CSV). */
export const DIESEL_CHANNELS: readonly LogChannel[] = [
  { id: 'rpm', label: 'Drehzahl', unit: 'rpm', decimals: 0, color: C.white, min: 0, max: 5000, get: (s) => s.rpm },
  { id: 'pedal', label: 'Gaspedal', unit: '%', decimals: 0, color: C.grey, min: 0, max: 100, get: (s) => s.pedalEffective },
  { id: 'mg', label: 'Menge Soll', unit: 'mg/H', decimals: 1, color: C.purple, min: 0, max: 60, get: (s) => s.mg },
  { id: 'mgActual', label: 'Menge Ist', unit: 'mg/H', decimals: 1, color: C.teal, min: 0, max: 60, get: (s) => s.mgActual },
  { id: 'duration', label: 'PD-Dauer', unit: '°KW', decimals: 1, color: C.lime, min: 0, max: 40, get: (s) => s.injDurationDeg },
  { id: 'soi', label: 'Spritzbeginn', unit: '° v.OT', decimals: 1, color: C.green, min: -5, max: 25, get: (s) => s.soiBtdc },
  { id: 'pilot', label: 'Pilot-Abstand', unit: '°KW', decimals: 1, color: C.grey, min: 0, max: 20, get: (s) => s.pilotSepDeg },
  { id: 'injP', label: 'Einspritzdruck', unit: 'bar', decimals: 0, color: C.orange, min: 0, max: 2200, get: (s) => s.injPressureBar },
  { id: 'lambda', label: 'Lambda', unit: 'λ', decimals: 2, color: C.yellow, min: 1, max: 3, get: (s) => Math.min(4, s.lambda) },
  { id: 'lambdaMin', label: 'Rauchgrenze', unit: 'λ', decimals: 2, color: C.grey, min: 1, max: 3, get: (s) => s.lambdaMin },
  { id: 'smoke', label: 'Trübung', unit: '1/m', decimals: 2, color: C.pink, min: 0, max: 3, get: (s) => s.smokeK },
  { id: 'boost', label: 'Ladedruck', unit: 'bar', decimals: 2, color: C.blue, min: 0, max: 1.5, get: (s) => s.boostBar },
  { id: 'boostTarget', label: 'Ladedruck Soll', unit: 'bar', decimals: 2, color: C.grey, min: 0, max: 1.5, get: (s) => s.boostTargetBar },
  { id: 'vtg', label: 'VTG zu', unit: '%', decimals: 0, color: C.sky, min: 0, max: 100, get: (s) => 100 - s.vtgPos * 100 },
  { id: 'egr', label: 'AGR', unit: '%', decimals: 0, color: C.green, min: 0, max: 50, get: (s) => s.egrPct },
  { id: 'turbo', label: 'Turbo', unit: 'krpm', decimals: 0, color: C.sky, min: 0, max: 220, get: (s) => s.turboRpm / 1000 },
  { id: 'egt', label: 'EGT', unit: '°C', decimals: 0, color: C.orange, min: 100, max: 900, get: (s) => s.egtC },
  { id: 'iat', label: 'IAT', unit: '°C', decimals: 0, color: C.sky, min: 0, max: 80, get: (s) => s.iatC },
  { id: 'coolant', label: 'Kühlmittel', unit: '°C', decimals: 0, color: C.teal, min: 0, max: 120, get: (s) => s.coolantC },
  { id: 'oil', label: 'Öl', unit: '°C', decimals: 0, color: C.yellow, min: 0, max: 150, get: (s) => s.oilC },
  { id: 'oilP', label: 'Öldruck', unit: 'bar', decimals: 1, color: C.lime, min: 0, max: 6, get: (s) => s.oilPressureBar },
  { id: 'pmax', label: 'Spitzendruck', unit: 'bar', decimals: 0, color: C.red, min: 40, max: 200, get: (s) => s.pMaxBar },
  { id: 'rate', label: 'Druckanstieg', unit: 'bar/°', decimals: 1, color: C.pink, min: 0, max: 16, get: (s) => s.combRateMax },
  { id: 'torque', label: 'Drehmoment', unit: 'Nm', decimals: 0, color: C.white, min: 0, max: 300, get: (s) => s.torqueNm },
  { id: 'power', label: 'Leistung', unit: 'PS', decimals: 0, color: C.orange, min: 0, max: 130, get: (s) => s.powerPs },
  { id: 'brake', label: 'Bremsmoment', unit: 'Nm', decimals: 0, color: C.grey, min: 0, max: 300, get: (s) => s.brakeTorqueNm },
  { id: 'air', label: 'Luftmasse', unit: 'mg/H', decimals: 0, color: C.sky, min: 0, max: 1200, get: (s) => s.airMg },
  { id: 'damage', label: 'Belastung max', unit: '%', decimals: 0, color: C.red, min: 0, max: 100, get: (s) => s.damageMaxPct },
];

/** Petrol channels (Phase 4b). */
export const PETROL_CHANNELS: readonly LogChannel[] = [
  { id: 'rpm', label: 'Drehzahl', unit: 'rpm', decimals: 0, color: C.white, min: 0, max: 7500, get: (s) => s.rpm },
  { id: 'pedal', label: 'Gaspedal', unit: '%', decimals: 0, color: C.grey, min: 0, max: 100, get: (s) => s.pedalEffective },
  { id: 'throttle', label: 'Drosselklappe', unit: '%', decimals: 1, color: C.lime, min: 0, max: 100, get: (s) => s.throttlePct },
  { id: 'map', label: 'Saugrohrdruck', unit: 'bar abs', decimals: 2, color: C.sky, min: 0, max: 2.2, get: (s) => s.mapBarAbs },
  { id: 'charge', label: 'Ladedruck', unit: 'bar', decimals: 2, color: C.blue, min: -0.8, max: 1.2, get: (s) => s.chargeBarAbs - s.ambientMbar / 1000 },
  { id: 'boostTarget', label: 'Ladedruck Soll', unit: 'bar', decimals: 2, color: C.grey, min: -0.8, max: 1.2, get: (s) => s.boostTargetBar },
  { id: 'wg', label: 'Wastegate zu', unit: '%', decimals: 0, color: C.sky, min: 0, max: 100, get: (s) => 100 - s.vtgPos * 100 },
  { id: 'wgDuty', label: 'WG Vorsteuerung', unit: '%', decimals: 0, color: C.grey, min: 0, max: 100, get: (s) => s.wgDutyPct },
  { id: 'bov', label: 'Schubumluftventil', unit: '%', decimals: 0, color: C.pink, min: 0, max: 100, get: (s) => s.bovOpen * 100 },
  { id: 'lambda', label: 'Lambda', unit: 'λ', decimals: 2, color: C.yellow, min: 0.7, max: 1.3, get: (s) => Math.min(2, s.lambda) },
  { id: 'lambdaTarget', label: 'Lambda Soll', unit: 'λ', decimals: 2, color: C.grey, min: 0.7, max: 1.3, get: (s) => s.lambdaTarget },
  { id: 'clTrim', label: 'Lambda-Regelung', unit: '%', decimals: 1, color: C.green, min: -15, max: 15, get: (s) => s.clTrimPct },
  { id: 'mg', label: 'Menge Soll', unit: 'mg/H', decimals: 1, color: C.purple, min: 0, max: 100, get: (s) => s.mg },
  { id: 'duty', label: 'Einspritz-Duty', unit: '%', decimals: 0, color: C.teal, min: 0, max: 100, get: (s) => s.injDutyPct },
  { id: 'pulse', label: 'Einspritzzeit', unit: 'ms', decimals: 2, color: C.lime, min: 0, max: 20, get: (s) => s.pulseMs },
  { id: 'injP', label: 'Kraftstoffdruck', unit: 'bar', decimals: 0, color: C.orange, min: 0, max: 120, get: (s) => s.injPressureBar },
  { id: 'ign', label: 'Zündung', unit: '° v.OT', decimals: 1, color: C.green, min: -10, max: 45, get: (s) => s.soiBtdc - s.knockRetardMax },
  { id: 'knockRetard', label: 'Klopfrücknahme', unit: '°', decimals: 1, color: C.red, min: 0, max: 15, get: (s) => s.knockRetardMax },
  { id: 'knock', label: 'Klopfintensität', unit: 'KI', decimals: 2, color: C.pink, min: 0, max: 1, get: (s) => s.knockLevel },
  { id: 'turbo', label: 'Turbo', unit: 'krpm', decimals: 0, color: C.sky, min: 0, max: 220, get: (s) => s.turboRpm / 1000 },
  { id: 'egt', label: 'EGT', unit: '°C', decimals: 0, color: C.orange, min: 100, max: 1050, get: (s) => s.egtC },
  { id: 'iat', label: 'IAT', unit: '°C', decimals: 0, color: C.sky, min: 0, max: 80, get: (s) => s.iatC },
  { id: 'coolant', label: 'Kühlmittel', unit: '°C', decimals: 0, color: C.teal, min: 0, max: 120, get: (s) => s.coolantC },
  { id: 'oil', label: 'Öl', unit: '°C', decimals: 0, color: C.yellow, min: 0, max: 150, get: (s) => s.oilC },
  { id: 'oilP', label: 'Öldruck', unit: 'bar', decimals: 1, color: C.lime, min: 0, max: 6, get: (s) => s.oilPressureBar },
  { id: 'pmax', label: 'Spitzendruck', unit: 'bar', decimals: 0, color: C.red, min: 0, max: 140, get: (s) => s.pMaxBar },
  { id: 'torque', label: 'Drehmoment', unit: 'Nm', decimals: 0, color: C.white, min: 0, max: 350, get: (s) => s.torqueNm },
  { id: 'power', label: 'Leistung', unit: 'PS', decimals: 0, color: C.orange, min: 0, max: 250, get: (s) => s.powerPs },
  { id: 'brake', label: 'Bremsmoment', unit: 'Nm', decimals: 0, color: C.grey, min: 0, max: 350, get: (s) => s.brakeTorqueNm },
  { id: 'air', label: 'Luftmasse', unit: 'mg/H', decimals: 0, color: C.sky, min: 0, max: 1200, get: (s) => s.airMg },
  { id: 'damage', label: 'Belastung max', unit: '%', decimals: 0, color: C.red, min: 0, max: 100, get: (s) => s.damageMaxPct },
];

export const PETROL_DEFAULT_LANES: readonly (readonly string[])[] = [
  ['rpm', 'pedal'],
  ['charge', 'boostTarget'],
  ['lambda', 'lambdaTarget'],
  ['ign', 'knockRetard'],
  ['wg', 'throttle'],
  ['egt', 'iat'],
  ['duty', 'clTrim'],
];

/** Roller-dyno channels (Phase 3b), only for engines with drivetrain data; 0 on the engine dyno. */
export const DRIVETRAIN_CHANNELS: readonly LogChannel[] = [
  { id: 'gear', label: 'Gang', unit: '', decimals: 0, color: C.white, min: 0, max: 5, get: (s) => s.gear },
  { id: 'kmh', label: 'Geschwindigkeit', unit: 'km/h', decimals: 1, color: C.sky, min: 0, max: 200, get: (s) => s.speedKmh },
  { id: 'clutch', label: 'Kupplungspedal', unit: '%', decimals: 0, color: C.yellow, min: 0, max: 100, get: (s) => s.clutchPedal * 100 },
  { id: 'slip', label: 'Kupplungsschlupf', unit: '%', decimals: 0, color: C.orange, min: 0, max: 100, get: (s) => s.slipPct },
  { id: 'clutchT', label: 'Kupplung Temp', unit: '°C', decimals: 0, color: C.red, min: 0, max: 300, get: (s) => s.clutchTempC },
  { id: 'wheelNm', label: 'Radmoment', unit: 'Nm', decimals: 0, color: C.green, min: 0, max: 3000, get: (s) => s.wheelNm },
  { id: 'wheelPs', label: 'Radleistung', unit: 'PS', decimals: 0, color: C.lime, min: 0, max: 130, get: (s) => s.wheelPs },
];

/** default lanes (2 channels each), like the reference layout */
export const DIESEL_DEFAULT_LANES: readonly (readonly string[])[] = [
  ['rpm', 'pedal'],
  ['boost', 'boostTarget'],
  ['lambda', 'lambdaMin'],
  ['soi', 'mg'],
  ['vtg', 'egr'],
  ['egt', 'iat'],
  ['pmax', 'smoke'],
];

/** channels that only exist with a certain injection system / charging (Phase 4a) */
const RAIL_CHANNEL: LogChannel = { id: 'railTarget', label: 'Raildruck Soll', unit: 'bar', decimals: 0, color: C.grey, min: 0, max: 2200, get: (s) => s.railTargetBar };
const TURBO2_CHANNELS: readonly LogChannel[] = [
  { id: 'turbo2', label: 'Turbo 2', unit: 'krpm', decimals: 0, color: C.purple, min: 0, max: 220, get: (s) => s.turbo2Rpm / 1000 },
  { id: 'register', label: 'Registerklappe', unit: '%', decimals: 0, color: C.yellow, min: 0, max: 100, get: (s) => s.registerPct },
];
const EBOOST_CHANNELS: readonly LogChannel[] = [
  { id: 'eboost', label: 'E-Verdichter', unit: 'krpm', decimals: 0, color: C.teal, min: 0, max: 80, get: (s) => s.eBoostRpm / 1000 },
  { id: 'eboostP', label: 'E-Verdichter Leistung', unit: '%', decimals: 0, color: C.green, min: 0, max: 100, get: (s) => s.eBoostPct },
];

const channelCache = new WeakMap<object, readonly LogChannel[]>();

/** The same definition always gives the same list (worker and main thread must agree on the order). */
/** channels that only exist with a charger (hidden for naturally aspirated Builder engines) */
const CHARGER_IDS = new Set(['boost', 'boostTarget', 'vtg', 'turbo', 'wg', 'wgDuty', 'bov', 'charge']);

export function channelsFor(def: Pick<EngineDefinition, 'fuel' | 'injection' | 'turbo2' | 'eBooster' | 'drivetrain' | 'aspiration'>): readonly LogChannel[] {
  const hit = channelCache.get(def);
  if (hit) return hit;
  const na = def.aspiration === 'na';
  if (def.fuel === 'petrol') {
    const out: LogChannel[] = PETROL_CHANNELS.filter((c) => !na || !CHARGER_IDS.has(c.id));
    if (def.drivetrain) out.push(...DRIVETRAIN_CHANNELS);
    channelCache.set(def, out);
    return out;
  }
  const sys = def.injection.system;
  const cr = sys === 'common-rail-solenoid' || sys === 'common-rail-piezo';
  const out: LogChannel[] = [];
  for (const c of DIESEL_CHANNELS) {
    if (na && CHARGER_IDS.has(c.id)) continue;
    if (c.id === 'duration' && sys !== 'pumpe-duese') continue;
    if (c.id === 'pilot' && def.injection.pilotMg <= 0) continue;
    out.push(c);
    if (c.id === 'injP' && cr) out.push(RAIL_CHANNEL);
    if (c.id === 'turbo') {
      if (def.turbo2) out.push(...TURBO2_CHANNELS);
      if (def.eBooster) out.push(...EBOOST_CHANNELS);
    }
  }
  if (def.drivetrain) out.push(...DRIVETRAIN_CHANNELS);
  channelCache.set(def, out);
  return out;
}

/** naturally aspirated: the boost lanes show manifold pressure / air mass instead */
const NA_LANE: Record<string, string> = { boost: 'air', boostTarget: 'oilP', charge: 'map', vtg: 'oilP', wg: 'mg' };

export function defaultLanes(fuel: FuelType, aspiration?: 'turbo' | 'na'): readonly (readonly string[])[] {
  const lanes = fuel === 'diesel' ? DIESEL_DEFAULT_LANES : PETROL_DEFAULT_LANES;
  if (aspiration !== 'na') return lanes;
  return lanes.map((l) => l.map((id) => NA_LANE[id] ?? id));
}

/** sample rate of the data log */
export const LOG_HZ = 50;
