import { buildDieselCal } from './diesel-cal';
import type { EngineDefinition } from './types';

/**
 * Audi 4.0 TDI V8 (EA898), 435 PS, SQ7 (4M).
 * Public data (Audi SQ7 TDI technical data 12/2016): 3956 cm³, bore 83.0 mm, stroke 91.4 mm, CR 16.0:1,
 * 320 kW @ 3750–5000 rpm, 900 Nm @ 1000–3250 rpm, 90° V8, sequential (register) biturbo plus an
 * electrically powered compressor (48 V, 7 kW, up to 70 000 rpm in ~250 ms) in series before the turbos.
 * Chain-driven camshafts, common rail with piezo injectors (up to 2500 bar), Audi V8 firing order 1-5-4-8-6-3-7-2.
 * Below ~2500 rpm only one turbo works; above, valves bring in the second one.
 * Conrod length, inertias, turbo and friction data are typical values (estimated).
 * ECU maps: our own calibration of the simulation model.
 */

const RPM = [600, 800, 1000, 1250, 1500, 1750, 2000, 2500, 3000, 3500, 4000, 4500, 5000, 5300];
const MG = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90];
const AIR = [200, 400, 600, 800, 1000, 1200, 1400, 1600, 1800];
const BAR = [0.8, 1.0, 1.5, 2.0, 2.5, 3.0, 3.4];
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

const cal = buildDieselCal({
  rpm: RPM,
  mg: MG,
  air: AIR,
  bar: BAR,
  torqueLimit: [24, 42, 75, 75, 75, 76, 77, 79, 79, 79, 70, 64, 60, 45],
  demandMaxMg: 85,
  lambdaMin: { rpm: [600, 1000, 1500, 2000, 3000, 4000, 5300], v: [1.35, 1.2, 1.18, 1.16, 1.16, 1.18, 1.22] },
  boostFull: [1.1, 1.6, 2.6, 2.85, 2.9, 2.95, 3.0, 3.05, 3.05, 3.05, 2.95, 2.85, 2.75, 2.5],
  boostLoadMg: [10, 60],
  soi: (r, m) => 0 + 9 * clamp01((r - 700) / 3800) + 10 * Math.min(1, m / 70) * (r / 5300) + 1 * Math.min(1, m / 70),
  pilotDeg: 9,
  rail: (r, m) => Math.min(2500, 300 + 2200 * clamp01((r - 700) / 3000) * (0.35 + 0.65 * Math.min(1, m / 60))),
  egr: { maxPct: 28, mgEnd: 35, rpmEnd: 3500 },
  veRpm: [0.86, 0.88, 0.9, 0.92, 0.93, 0.94, 0.945, 0.95, 0.95, 0.945, 0.935, 0.92, 0.9, 0.89],
  veBoostGain: 0.02,
  vtg: { r0: 2550, r1: 7800, maxClosedAtHighRpm: 0.74 },
  // single turbo up to ~2200 rpm, then both: the vanes open further before the switch than after it
  vtgOpenFull: [0.1, 0.1, 0.1, 0.1, 0.14, 0.2, 0.27, 0.13, 0.19, 0.26, 0.29, 0.33, 0.39, 0.42],
  boostLimitAbs: 3.3,
  register: [0, 0, 0, 0, 0, 0, 0, 100, 100, 100, 100, 100, 100, 100],
  ebooster: [0, 100, 100, 100, 100, 80, 50, 0, 0, 0, 0, 0, 0, 0],
  glow: { x: [-20, 0, 15, 25], v: [6, 3, 1, 0] },
  startMg: { x: [-20, 0, 20, 80], v: [22, 20, 17, 17] },
  idle: { x: [-20, -10, 20, 50, 80, 110], v: [850, 850, 760, 700, 650, 650] },
});

export const AUDI_40_TDI_V8: EngineDefinition = {
  id: 'audi-40-tdi-v8-435',
  name: '4.0 TDI V8 435 PS',
  displayName: '4.0 TDI V8',
  description: 'V8 90° Diesel, Common Rail Piezo, Register-Biturbo + E-Verdichter, 320 kW / 900 Nm',
  fuel: 'diesel',
  layout: 'V',
  bankAngle: 90,
  banks: [[1, 2, 3, 4], [5, 6, 7, 8]],
  valvetrainDrive: 'chain',
  cylinders: 8,
  firingOrder: [1, 5, 4, 8, 6, 3, 7, 2],
  bore: 0.083,
  stroke: 0.0914,
  conrod: 0.16,
  compressionRatio: 16.0,
  valvesPerCylinder: 4,
  valveTiming: { evo: 132, evc: 368, ivo: 352, ivc: 570 },
  inertia: 0.36,

  rated: { powerKw: 320, powerRpm: 4500, torqueNm: 900, torqueRpm: 2000 },
  idleRpm: 650,
  governor: { startRpm: 5100, endRpm: 5400 },

  injection: {
    system: 'common-rail-piezo',
    pressureBase: 300,
    pressurePerRpm: 0.35,
    pressurePerMg: 12,
    pressureMax: 2500,
    flowCoeff: 1.05,
    pilotMg: 1.5,
    pilots: 2,
    rail: { tauS: 0.1, maxBar: 2500 },
    maxMg: 95,
    pilotMaxRpm: 5500,
  },

  ve: cal.ve,
  ecu: { tables: cal.tables, soiColdAdvancePerK: 0.04 },

  warnings: {
    lights: ['GLOW', 'SMOKE', 'EGT', 'BOOST', 'PRESS', 'HOT', 'LIMIT'],
    smokeK: [1.5, 3.0],
    egtC: [860, 910],
    pMaxBar: [215, 235],
    pRiseBarPerDeg: [12, 16],
    coolantC: [105, 115],
    oilC: [130, 145],
    overboostBar: [0.25, 0.3],
    turboRel: [1.0, 1.08],
    minOnS: 0.3,
  },

  damage: {
    // hot-V layout: the exhaust side is inside the V, the inner cylinders of each bank run hottest
    cylinderHeat: [1.0, 1.02, 1.03, 1.01, 1.0, 1.02, 1.03, 1.01],
    limits: { rodFatigueBar: 225, rodBendBar: 275, rodBreakBentBar: 240, gasketBar: 230, gasketBoostAbs: 3.4 },
  },

  turbo: {
    inertia: 4.5e-5,
    maxRpm: 210000,
    prCoeff: 1.75,
    refRpm: 165000,
    compressorEff: 0.73,
    turbineEffPeak: 0.7,
    areaClosed: 2.1e-4,
    areaOpen: 1.5e-3,
    friction: 3.0e-6,
    compressorBlades: 7,
    intercoolerEff: 0.72,
    vtgKp: 0.35,
    vtgKi: 0.3,
    vtgKd: 0.06,
    flowRef: 0.5,
    pemLimitBar: 3.6,
  },
  turbo2: {
    inertia: 4.5e-5,
    maxRpm: 210000,
    prCoeff: 1.75,
    refRpm: 165000,
    compressorEff: 0.73,
    turbineEffPeak: 0.7,
    areaClosed: 2.1e-4,
    areaOpen: 1.5e-3,
    friction: 3.0e-6,
    compressorBlades: 9,
    intercoolerEff: 0.72,
    vtgKp: 0.5,
    vtgKi: 0.45,
  },
  eBooster: { powerW: 7000, maxRpm: 70000, inertia: 3.7e-5, prCoeff: 0.4, refRpm: 70000, efficiency: 0.68, blades: 11 },

  service: { oilKm: 30000, oilMonths: 24, airFilterKm: 60000, fuelFilterKm: 60000, glowPlugsKm: 150000 },

  friction: { a: 0.5, b: 0.004, c: 0.1, d: 0.001, coldFactor: 1.8 },

  thermal: { coolantShare: 0.26, coolantCapacity: 120000, oilCapacity: 34000, thermostatOpenC: 87, radiatorWperK: 2600 },

  exhaust: {
    runnerLengths: [0.24, 0.28, 0.28, 0.24, 0.24, 0.28, 0.28, 0.24],
    downpipeLength: 0.4,
    bankDownpipes: [0.4, 0.55],
    midpipeLength: 2.9,
    tailpipeLength: 0.6,
  },

  sound: {
    master: 0.6, exhaust: 1.1, exhaustDepth: 0.8, exhaustResonance: 0.55, intake: 1, nail: 1, pdTick: 1,
    turboWhistle: 0.8, turboWhoosh: 1.1, mechanical: 1, starter: 1, reverb: 0.25,
  },

  /**
   * Audi SQ7 TDI (4M), 8-Stufen-tiptronic: 4,714 / 3,143 / 2,106 / 1,667 / 1,285 / 1,000 / 0,839 / 0,667,
   * Achse 2,848, 285/45 R20, Leergewicht 2330 kg, Vmax 250 km/h (abgeregelt), 0–100 4,9 s,
   * cw 0,337 · A 2,86 m² (Audi SQ7 TDI Technical Data 12/2016). In der Simulation: Wandlerüberbrückung
   * als Kupplung, Schalten wie „ohne Kupplung“ (Automatik-Logik kommt später). Wirkungsgrade geschätzt.
   */
  drivetrain: {
    vehicle: 'SQ7 TDI quattro, 8-Stufen',
    gears: [4.714, 3.143, 2.106, 1.667, 1.285, 1.0, 0.839, 0.667],
    finalDrive: 2.848,
    tyreRadius: 0.372,
    tyre: '285/45 R20',
    massKg: 2330 + 75,
    cwA: 0.337 * 2.86,
    rollRoad: 0.012,
    rollRoller: 0.015,
    drivenAxleShare: 1,
    drive: 'awd',
    wheelbase: 3.0,
    track: 1.68,
    tyreWidth: 0.285,
    speedLimitKmh: 250,
    transmission: 'automatic',
    pullGear: 6,
    efficiency: [0.93, 0.935, 0.94, 0.945, 0.95, 0.955, 0.95, 0.948],
    dragNm: { c0: 24, c1: 0.2 },
    clutch: { maxTorqueNm: 1500, biteStart: 0.75, biteEnd: 0.25, heatCapacityJK: 6000, coolingWK: 25 },
    inertia: { gearboxInput: 0.05, wheels: 6.5, roller: 18 },
    rollerDiameter: 0.5,
  },
};
