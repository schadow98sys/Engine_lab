import { buildDieselCal } from './diesel-cal';
import type { EngineDefinition } from './types';

/**
 * Audi 2.5 TDI V6 (AKE), 180 PS, A6 C5.
 * Public data (Audi data sheet A6 2.5 TDI, 03/2002): 2496 cm³, bore 78.3 mm, stroke 86.4 mm, CR 18.5:1,
 * 132 kW @ 4000 rpm, 370 Nm @ 1500–2500 rpm. 90° V6, 4 valves/cyl., camshafts driven by toothed belt,
 * firing order 1-4-3-6-2-5, Bosch VP44 radial-piston distributor pump (no pilot injection),
 * one VTG turbo in the V (fed from both banks; the left bank reaches it via a longer crossover pipe).
 * Conrod length, inertias, turbo and friction data are typical values (estimated).
 * ECU maps: our own calibration of the simulation model.
 */

const RPM = [600, 800, 1000, 1250, 1500, 1750, 2000, 2500, 3000, 3500, 4000, 4500, 5000];
const MG = [0, 5, 10, 15, 20, 30, 40, 50, 60, 70];
const AIR = [150, 300, 450, 550, 650, 750, 850, 1000, 1150];
const BAR = [0.8, 1.0, 1.4, 1.8, 2.2, 2.6];
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

const cal = buildDieselCal({
  rpm: RPM,
  mg: MG,
  air: AIR,
  bar: BAR,
  torqueLimit: [16, 20, 26, 33, 40, 40.5, 40.6, 41, 41, 40.2, 38.6, 33, 24],
  demandMaxMg: 55,
  lambdaMin: { rpm: [600, 1000, 1500, 2000, 3000, 4000, 5000], v: [1.45, 1.35, 1.25, 1.2, 1.2, 1.22, 1.28] },
  boostFull: [1.05, 1.12, 1.3, 1.6, 1.95, 2.1, 2.15, 2.15, 2.15, 2.15, 2.1, 2.0, 1.9],
  boostLoadMg: [8, 36],
  // the VP44 injects a bit earlier than the PD (no pilot: earlier start keeps the premix short)
  soi: (r, m) => 2 + 11 * clamp01((r - 700) / 3600) + 5 * Math.min(1, m / 45) * (r / 5000) + 1.5 * Math.min(1, m / 45),
  egr: { maxPct: 28, mgEnd: 24, rpmEnd: 3200 },
  veRpm: [0.85, 0.87, 0.89, 0.91, 0.92, 0.93, 0.935, 0.94, 0.94, 0.93, 0.915, 0.9, 0.88],
  veBoostGain: 0.02,
  vtg: { r0: 1790, r1: 4690, maxClosedAtHighRpm: 0.72 },
  boostLimitAbs: 2.5,
  glow: { x: [-20, 0, 15, 25], v: [12, 6, 2, 0] },
  startMg: { x: [-20, 0, 20, 80], v: [16, 14, 12, 12] },
  idle: { x: [-20, -10, 20, 50, 80, 110], v: [900, 900, 850, 800, 750, 750] },
});

export const AUDI_25_TDI_V6: EngineDefinition = {
  id: 'audi-25-tdi-v6-180',
  name: '2.5 TDI V6 180 PS',
  displayName: '2.5 TDI V6',
  description: 'V6 90° Diesel, Verteilerpumpe VP44, VTG-Turbo, 132 kW / 370 Nm',
  fuel: 'diesel',
  layout: 'V',
  bankAngle: 90,
  banks: [[1, 2, 3], [4, 5, 6]],
  valvetrainDrive: 'belt',
  cylinders: 6,
  firingOrder: [1, 4, 3, 6, 2, 5],
  bore: 0.0783,
  stroke: 0.0864,
  conrod: 0.152,
  compressionRatio: 18.5,
  valvesPerCylinder: 4,
  valveTiming: { evo: 132, evc: 368, ivo: 352, ivc: 572 },
  inertia: 0.25,

  rated: { powerKw: 132, powerRpm: 4000, torqueNm: 370, torqueRpm: 2000 },
  idleRpm: 750,
  governor: { startRpm: 4450, endRpm: 4850 },

  injection: {
    system: 'distributor-pump',
    // VP44: pump pressure rises with pump speed and delivery, ~1500 bar mean at the nozzle
    pressureBase: 300,
    pressurePerRpm: 0.25,
    pressurePerMg: 9,
    pressureMax: 1500,
    flowCoeff: 0.85,
    pilotMg: 0,
    maxMg: 62,
    pilotMaxRpm: 0,
    // one pump for six cylinders: the delivery spreads more between cylinders than with unit injectors
    cylinderTrims: [1.03, 0.97, 1.02, 0.98, 1.025, 0.975],
  },

  ve: cal.ve,
  ecu: { tables: cal.tables, soiColdAdvancePerK: 0.05 },

  warnings: {
    lights: ['GLOW', 'SMOKE', 'EGT', 'BOOST', 'PRESS', 'HOT', 'LIMIT'],
    smokeK: [1.5, 3.0],
    egtC: [780, 850],
    pMaxBar: [180, 205],
    // no pilot injection: the VP44 V6 burns harder at full load by design (the well-known rattle)
    pRiseBarPerDeg: [18, 22],
    coolantC: [105, 115],
    oilC: [130, 145],
    overboostBar: [0.25, 0.3],
    turboRel: [1.0, 1.08],
    minOnS: 0.3,
  },

  damage: {
    // the rear cylinder of each bank gets the least coolant flow
    cylinderHeat: [1.0, 1.02, 1.03, 1.0, 1.02, 1.03],
  },

  turbo: {
    inertia: 4.5e-5,
    maxRpm: 200000,
    prCoeff: 1.25,
    refRpm: 160000,
    compressorEff: 0.71,
    turbineEffPeak: 0.69,
    areaClosed: 1.45e-4,
    areaOpen: 1.1e-3,
    friction: 3.0e-6,
    compressorBlades: 8,
    intercoolerEff: 0.65,
    vtgKp: 0.55,
    vtgKi: 0.45,
    flowRef: 0.22,
  },

  service: { oilKm: 30000, oilMonths: 24, timingBeltKm: 120000, airFilterKm: 60000, fuelFilterKm: 60000, glowPlugsKm: 120000 },

  friction: { a: 0.5, b: 0.004, c: 0.1, d: 0.001, coldFactor: 1.9 },

  thermal: { coolantShare: 0.28, coolantCapacity: 78000, oilCapacity: 23000, thermostatOpenC: 87, radiatorWperK: 1400 },

  exhaust: {
    runnerLengths: [0.3, 0.34, 0.38, 0.3, 0.34, 0.38],
    downpipeLength: 0.45,
    bankDownpipes: [0.45, 0.85],
    midpipeLength: 2.4,
    tailpipeLength: 0.55,
  },

  sound: {
    master: 0.6, exhaust: 1, exhaustDepth: 0.7, exhaustResonance: 0.55, intake: 1, nail: 1, pdTick: 1,
    turboWhistle: 0.9, turboWhoosh: 1, mechanical: 1, starter: 1, reverb: 0.25,
  },

  /**
   * Audi A6 C5 2.5 TDI quattro, 6-Gang-Schaltgetriebe: 3,750 / 2,059 / 1,320 / 0,933 / 0,711 / 0,561,
   * Achse 3,889. Leergewicht 1675 kg, Vmax 223 km/h, 0–100 8,9 s, 205/55 R16, cw 0,32 · A 2,19 m²
   * (Audi Datenblatt A6 2.5 TDI 03/2002). quattro: beide Achsen auf der Rolle.
   * Wirkungsgrade, Schleppmomente, Kupplung und Trägheiten geschätzt (Allrad: Mittendiff + 2 Achsen).
   */
  drivetrain: {
    vehicle: 'A6 C5 quattro, 6-Gang',
    gears: [3.75, 2.059, 1.32, 0.933, 0.711, 0.561],
    finalDrive: 3.889,
    tyreRadius: 0.307,
    tyre: '205/55 R16',
    massKg: 1675 + 75,
    cwA: 0.32 * 2.19,
    rollRoad: 0.011,
    rollRoller: 0.014,
    drivenAxleShare: 1,
    drive: 'awd',
    wheelbase: 2.76,
    track: 1.54,
    tyreWidth: 0.205,
    efficiency: [0.95, 0.955, 0.96, 0.963, 0.96, 0.958],
    dragNm: { c0: 16, c1: 0.13 },
    clutch: { maxTorqueNm: 540, biteStart: 0.75, biteEnd: 0.25, heatCapacityJK: 3400, coolingWK: 14 },
    inertia: { gearboxInput: 0.016, wheels: 3.4, roller: 18 },
    rollerDiameter: 0.5,
  },
};
