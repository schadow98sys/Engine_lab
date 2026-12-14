import { buildDieselCal } from './diesel-cal';
import type { EngineDefinition } from './types';

/**
 * Audi 3.0 TDI V6 (BMK, first generation), 225 PS, A6 4F.
 * Public data: 2967 cm³, bore 83.0 mm, stroke 91.4 mm, CR 17.0:1, 165 kW @ 4000 rpm, 450 Nm @ 1400–3250 rpm,
 * 90° V6, 4 valves/cyl., camshafts driven by chains (at the gearbox side), firing order 1-4-3-6-2-5,
 * common rail with piezo injectors (1600 bar), one VTG turbo.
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
  torqueLimit: [18, 24, 32, 42, 48.5, 49.5, 50, 50.5, 51.5, 52, 49.5, 43, 32],
  demandMaxMg: 62,
  lambdaMin: { rpm: [600, 1000, 1500, 2000, 3000, 4000, 5000], v: [1.45, 1.35, 1.25, 1.18, 1.18, 1.2, 1.25] },
  boostFull: [1.05, 1.15, 1.4, 1.85, 2.2, 2.35, 2.4, 2.4, 2.4, 2.35, 2.25, 2.1, 1.95],
  boostLoadMg: [8, 40],
  soi: (r, m) => 0.5 + 9 * clamp01((r - 700) / 3600) + 4 * Math.min(1, m / 50) * (r / 5000) + 1 * Math.min(1, m / 50),
  pilotDeg: 9,
  rail: (r, m) => Math.min(1600, 250 + 1350 * clamp01((r - 700) / 2800) * (0.35 + 0.65 * Math.min(1, m / 45))),
  egr: { maxPct: 30, mgEnd: 26, rpmEnd: 3500 },
  veRpm: [0.86, 0.88, 0.9, 0.92, 0.93, 0.94, 0.945, 0.95, 0.95, 0.94, 0.93, 0.91, 0.89],
  veBoostGain: 0.02,
  vtg: { r0: 1900, r1: 4650, maxClosedAtHighRpm: 0.74 },
  boostLimitAbs: 2.8,
  glow: { x: [-20, 0, 15, 25], v: [6, 3, 1, 0] },
  startMg: { x: [-20, 0, 20, 80], v: [20, 18, 15, 15] },
  idle: { x: [-20, -10, 20, 50, 80, 110], v: [900, 900, 820, 760, 720, 720] },
});

export const AUDI_30_TDI_V6: EngineDefinition = {
  id: 'audi-30-tdi-v6-225',
  name: '3.0 TDI V6 225 PS',
  displayName: '3.0 TDI V6',
  description: 'V6 90° Diesel, Common Rail Piezo, VTG-Turbo, 165 kW / 450 Nm',
  fuel: 'diesel',
  layout: 'V',
  bankAngle: 90,
  banks: [[1, 2, 3], [4, 5, 6]],
  valvetrainDrive: 'chain',
  cylinders: 6,
  firingOrder: [1, 4, 3, 6, 2, 5],
  bore: 0.083,
  stroke: 0.0914,
  conrod: 0.16,
  compressionRatio: 17.0,
  valvesPerCylinder: 4,
  valveTiming: { evo: 132, evc: 368, ivo: 352, ivc: 570 },
  inertia: 0.28,

  rated: { powerKw: 165, powerRpm: 4000, torqueNm: 450, torqueRpm: 2000 },
  idleRpm: 720,
  governor: { startRpm: 4550, endRpm: 5000 },

  injection: {
    system: 'common-rail-piezo',
    pressureBase: 250,
    pressurePerRpm: 0.3,
    pressurePerMg: 9,
    pressureMax: 1600,
    flowCoeff: 1.0,
    pilotMg: 1.4,
    pilots: 2,
    rail: { tauS: 0.1, maxBar: 1600 },
    maxMg: 75,
    pilotMaxRpm: 5500,
  },

  ve: cal.ve,
  ecu: { tables: cal.tables, soiColdAdvancePerK: 0.04 },

  warnings: {
    lights: ['GLOW', 'SMOKE', 'EGT', 'BOOST', 'PRESS', 'HOT', 'LIMIT'],
    smokeK: [1.5, 3.0],
    egtC: [820, 870],
    pMaxBar: [195, 215],
    pRiseBarPerDeg: [12, 16],
    coolantC: [105, 115],
    oilC: [130, 145],
    overboostBar: [0.25, 0.3],
    turboRel: [1.0, 1.08],
    minOnS: 0.3,
  },

  damage: {
    cylinderHeat: [1.0, 1.02, 1.03, 1.0, 1.02, 1.03],
    limits: { rodFatigueBar: 200, rodBendBar: 250, rodBreakBentBar: 215, gasketBar: 205, gasketBoostAbs: 2.8 },
  },

  turbo: {
    inertia: 5.5e-5,
    maxRpm: 195000,
    prCoeff: 1.4,
    refRpm: 155000,
    compressorEff: 0.72,
    turbineEffPeak: 0.7,
    areaClosed: 1.8e-4,
    areaOpen: 1.35e-3,
    friction: 3.5e-6,
    compressorBlades: 9,
    intercoolerEff: 0.68,
    vtgKp: 0.55,
    vtgKi: 0.45,
    flowRef: 0.27,
    pemLimitBar: 3.2,
  },

  service: { oilKm: 30000, oilMonths: 24, airFilterKm: 60000, fuelFilterKm: 60000, glowPlugsKm: 150000 },

  friction: { a: 0.48, b: 0.004, c: 0.095, d: 0.001, coldFactor: 1.8 },

  thermal: { coolantShare: 0.27, coolantCapacity: 85000, oilCapacity: 26000, thermostatOpenC: 87, radiatorWperK: 1600 },

  exhaust: {
    runnerLengths: [0.26, 0.3, 0.34, 0.26, 0.3, 0.34],
    downpipeLength: 0.5,
    bankDownpipes: [0.5, 0.7],
    midpipeLength: 2.6,
    tailpipeLength: 0.55,
  },

  sound: {
    master: 0.6, exhaust: 1, exhaustDepth: 0.75, exhaustResonance: 0.5, intake: 1, nail: 1, pdTick: 1,
    turboWhistle: 0.8, turboWhoosh: 1, mechanical: 1, starter: 1, reverb: 0.25,
  },

  /**
   * Audi A6 Avant (4F) 3.0 TDI quattro, 6-Gang-Schaltgetriebe: 3,667 / 2,050 / 1,276 / 0,882 / 0,659 / 0,547,
   * Achse 3,700, 225/50 R17, cw 0,32 · A 2,26 m², Leergewicht 1820 kg (Audi Datenblatt A6 Avant 3.0 TDI quattro
   * 09/2008 – gleiches Getriebe, dort 240-PS-Motor). Wirkungsgrade, Schleppmomente, Kupplung, Trägheiten geschätzt.
   */
  drivetrain: {
    vehicle: 'A6 Avant 4F quattro, 6-Gang',
    gears: [3.667, 2.05, 1.276, 0.882, 0.659, 0.547],
    finalDrive: 3.7,
    tyreRadius: 0.318,
    tyre: '225/50 R17',
    massKg: 1820 + 75,
    cwA: 0.32 * 2.26,
    rollRoad: 0.011,
    rollRoller: 0.014,
    drivenAxleShare: 1,
    drive: 'awd',
    wheelbase: 2.84,
    track: 1.61,
    tyreWidth: 0.225,
    efficiency: [0.95, 0.955, 0.96, 0.963, 0.96, 0.958],
    dragNm: { c0: 17, c1: 0.14 },
    clutch: { maxTorqueNm: 650, biteStart: 0.75, biteEnd: 0.25, heatCapacityJK: 3800, coolingWK: 15 },
    inertia: { gearboxInput: 0.018, wheels: 3.8, roller: 18 },
    rollerDiameter: 0.5,
  },
};
