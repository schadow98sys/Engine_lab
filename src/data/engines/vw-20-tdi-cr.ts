import { buildDieselCal } from './diesel-cal';
import type { EngineDefinition } from './types';

/**
 * VW 2.0 TDI EA288 (CRBC/CUNA), 150 PS, Golf VII.
 * Public data: 1968 cm³, bore 81.0 mm, stroke 95.5 mm, CR 16.2:1, DOHC 4 valves, toothed belt,
 * firing order 1-3-4-2, common rail with solenoid injectors (up to ~2000 bar), VTG turbo,
 * water-cooled charge-air cooler in the intake manifold.
 * Rated: 110 kW @ 3500–4000 rpm, 320 Nm @ 1750–3000 rpm (Golf VII 2.0 TDI BMT data sheet, angurten.de).
 * Conrod length, inertias, turbo and friction data are typical values (estimated).
 * ECU maps: our own calibration of the simulation model.
 */

const RPM = [600, 800, 1000, 1250, 1500, 1750, 2000, 2500, 3000, 3500, 4000, 4500, 5000];
const MG = [0, 5, 10, 15, 20, 30, 40, 50, 60, 70];
const AIR = [200, 350, 500, 650, 800, 950, 1100, 1250, 1400];
const BAR = [0.8, 1.0, 1.4, 1.8, 2.2, 2.6];
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

const cal = buildDieselCal({
  rpm: RPM,
  mg: MG,
  air: AIR,
  bar: BAR,
  torqueLimit: [20, 26, 33, 44.5, 50, 52.5, 53, 54.5, 55.5, 54, 50, 44, 34],
  demandMaxMg: 66,
  lambdaMin: { rpm: [600, 1000, 1500, 2000, 3000, 4000, 5000], v: [1.45, 1.35, 1.25, 1.18, 1.18, 1.2, 1.25] },
  boostFull: [1.05, 1.15, 1.4, 1.7, 2.05, 2.3, 2.4, 2.4, 2.4, 2.35, 2.25, 2.1, 1.95],
  boostLoadMg: [8, 42],
  soi: (r, m) => 0.5 + 9 * clamp01((r - 700) / 3600) + 4 * Math.min(1, m / 55) * (r / 5000) + 1 * Math.min(1, m / 55),
  pilotDeg: 10,
  rail: (r, m) => Math.min(2000, 300 + 1700 * clamp01((r - 700) / 2800) * (0.35 + 0.65 * Math.min(1, m / 45))),
  egr: { maxPct: 32, mgEnd: 28, rpmEnd: 3500 },
  veRpm: [0.86, 0.88, 0.9, 0.92, 0.93, 0.94, 0.945, 0.95, 0.95, 0.94, 0.93, 0.91, 0.89],
  veBoostGain: 0.02,
  vtg: { r0: 1830, r1: 4950, maxClosedAtHighRpm: 0.75 },
  boostLimitAbs: 2.8,
  glow: { x: [-20, 0, 15, 25], v: [8, 4, 1.5, 0] },
  startMg: { x: [-20, 0, 20, 80], v: [20, 18, 15, 15] },
  idle: { x: [-20, -10, 20, 50, 80, 110], v: [950, 950, 900, 850, 800, 800] },
});

export const VW_20_TDI_CR: EngineDefinition = {
  id: 'vw-20-tdi-cr-150',
  name: '2.0 TDI CR 150 PS',
  displayName: '2.0 TDI CR',
  description: 'R4 Diesel, Common Rail (Magnetventil), VTG-Turbo, 110 kW / 320 Nm',
  fuel: 'diesel',
  layout: 'inline',
  valvetrainDrive: 'belt',
  cylinders: 4,
  firingOrder: [1, 3, 4, 2],
  bore: 0.081,
  stroke: 0.0955,
  conrod: 0.144,
  compressionRatio: 16.2,
  valvesPerCylinder: 4,
  valveTiming: { evo: 132, evc: 368, ivo: 352, ivc: 570 },
  inertia: 0.18,

  rated: { powerKw: 110, powerRpm: 3750, torqueNm: 320, torqueRpm: 2000 },
  idleRpm: 800,
  governor: { startRpm: 4600, endRpm: 5100 },

  injection: {
    system: 'common-rail-solenoid',
    pressureBase: 300,
    pressurePerRpm: 0.35,
    pressurePerMg: 10,
    pressureMax: 2000,
    flowCoeff: 0.9,
    pilotMg: 1.6,
    pilots: 2,
    rail: { tauS: 0.12, maxBar: 2000 },
    maxMg: 80,
    pilotMaxRpm: 5500,
  },

  ve: cal.ve,
  ecu: { tables: cal.tables, soiColdAdvancePerK: 0.04 },

  warnings: {
    lights: ['GLOW', 'SMOKE', 'EGT', 'BOOST', 'PRESS', 'HOT', 'LIMIT'],
    smokeK: [1.5, 3.0],
    egtC: [820, 870],
    pMaxBar: [200, 220],
    pRiseBarPerDeg: [12, 16],
    coolantC: [105, 115],
    oilC: [130, 145],
    overboostBar: [0.25, 0.3],
    turboRel: [1.0, 1.08],
    minOnS: 0.3,
  },

  damage: {
    cylinderHeat: [1.0, 1.02, 1.03, 0.99],
    limits: { rodFatigueBar: 200, rodBendBar: 250, rodBreakBentBar: 215, gasketBar: 205, gasketBoostAbs: 2.9 },
  },

  turbo: {
    inertia: 3.2e-5,
    maxRpm: 220000,
    prCoeff: 1.45,
    refRpm: 170000,
    compressorEff: 0.72,
    turbineEffPeak: 0.7,
    areaClosed: 1.15e-4,
    areaOpen: 9.0e-4,
    friction: 2.2e-6,
    compressorBlades: 7,
    intercoolerEff: 0.7,
    vtgKp: 0.6,
    vtgKi: 0.5,
    flowRef: 0.17,
    pemLimitBar: 3.2,
  },

  service: { oilKm: 30000, oilMonths: 24, timingBeltKm: 210000, airFilterKm: 60000, fuelFilterKm: 60000, glowPlugsKm: 150000 },

  friction: { a: 0.42, b: 0.004, c: 0.085, d: 0.0009, coldFactor: 1.8 },

  thermal: { coolantShare: 0.27, coolantCapacity: 56000, oilCapacity: 16000, thermostatOpenC: 87, radiatorWperK: 1100 },

  exhaust: { runnerLengths: [0.26, 0.3, 0.3, 0.26], downpipeLength: 0.5, midpipeLength: 1.9, tailpipeLength: 0.5 },

  sound: {
    master: 0.6, exhaust: 1, exhaustDepth: 0.5, exhaustResonance: 0.45, intake: 1, nail: 1, pdTick: 1,
    turboWhistle: 1, turboWhoosh: 1, mechanical: 1, starter: 1, reverb: 0.25,
  },

  /**
   * Golf VII 2.0 TDI 150 PS, 6-Gang-Schaltgetriebe (MQ350-6F, zwei Achsantriebe 3,450 / 2,760):
   * 3,769 / 1,958 / 1,257 / 0,870 / 0,857 / 0,717. Gänge 5 + 6 hier auf eine Achse 3,450
   * umgerechnet (0,686 / 0,574). Leergewicht 1354 kg, Vmax 216 km/h, 0–100 8,6 s, Reifen 205/55 R16
   * (angurten.de, Golf VII 2.0 TDI BMT 110 kW). cw 0,30 · A 2,19 m² (Literaturwert, geschätzt).
   */
  drivetrain: {
    vehicle: 'Golf VII (5G), 6-Gang',
    gears: [3.769, 1.958, 1.257, 0.87, 0.686, 0.574],
    finalDrive: 3.45,
    tyreRadius: 0.307,
    tyre: '205/55 R16',
    massKg: 1354 + 75,
    cwA: 0.3 * 2.19,
    rollRoad: 0.01,
    rollRoller: 0.013,
    drivenAxleShare: 0.62,
    drive: 'fwd',
    efficiency: [0.975, 0.978, 0.98, 0.983, 0.982, 0.98],
    dragNm: { c0: 9, c1: 0.08 },
    clutch: { maxTorqueNm: 450, biteStart: 0.75, biteEnd: 0.25, heatCapacityJK: 2800, coolingWK: 12 },
    inertia: { gearboxInput: 0.013, wheels: 1.7, roller: 9 },
    rollerDiameter: 0.5,
  },
};
