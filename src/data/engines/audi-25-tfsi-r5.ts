import { buildPetrolCal } from './petrol-cal';
import type { EngineDefinition } from './types';

/**
 * Audi 2.5 TFSI R5 (CEPA), 340 PS, TT RS 8J (2009–2013).
 * Public data: 2480 cm³, bore 82.5 mm, stroke 92.8 mm, CR 10.0:1, DOHC 4 valves, chain drive,
 * firing order 1-2-4-5-3 (144° spacing → the R5 warble with a strong 2.5th order),
 * direct injection (up to ~120 bar), large turbo (BorgWarner K16) with wastegate, diverter valve.
 * Rated: 250 kW (340 PS) @ 5400–6500 rpm, 450 Nm @ 1600–5300 rpm (Audi press data TT RS 2009).
 * Conrod length, inertias, turbo, injector, pump and friction data are typical values (estimated).
 * ECU maps: our own calibration of the simulation model.
 */

const RPM = [800, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000, 5500, 6000, 6500, 7000];
const MAP = [0.2, 0.3, 0.4, 0.6, 0.8, 1.0, 1.3, 1.6, 1.9, 2.2, 2.5];
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

const cal = buildPetrolCal({
  rpm: RPM,
  map: MAP,
  veRpm: [0.76, 0.78, 0.83, 0.86, 0.88, 0.89, 0.9, 0.9, 0.9, 0.9, 0.89, 0.87, 0.84, 0.8],
  veBoostGain: 0.02,
  veVacuumLoss: 0.12,
  boostFull: [1.0, 1.05, 1.5, 2.08, 2.08, 2.08, 2.08, 2.08, 2.08, 2.08, 2.05, 1.94, 1.82, 1.7],
  boostPedalStart: 40,
  wgFull: [100, 100, 100, 100, 92, 82, 74, 68, 63, 59, 56, 53, 50, 48],
  boostLimitMargin: 0.3,
  boost: [1.0, 1.2, 1.4, 1.6, 1.8, 2.0, 2.2, 2.4],
  lambdaFull: [1, 1, 0.92, 0.86, 0.84, 0.83, 0.82, 0.81, 0.8, 0.79, 0.78, 0.78, 0.77, 0.77],
  ign: (r, b) => {
    // part load: towards MBT; boost: knock-limited (calibrated with the knock model on ROZ 98)
    const mbt = 15 + 23 * clamp01((r - 800) / 2700) - 8 * clamp01((b - 0.3) / 0.7);
    const kl = 2.5 + 15 * clamp01((r - 1500) / 4500) + 1.5 * clamp01((r - 2000) / 1000) + 3 * clamp01((r - 3000) / 2000) + 18 * clamp01((2.4 - b) / 1.2) - 2.5 * clamp01((2600 - r) / 1100);
    const idle = r <= 1000 && b < 0.6 ? 6 + 8 * clamp01((r - 800) / 200) : 99;
    return Math.min(mbt, kl, idle);
  },
  idleRpm: 800,
  idleThrottleWarm: 4.6,
  revLimit: 6800,
  overrunCutRpm: 1300,
  crankMgWarm: 28,
  dwellMs: 3.0,
});

export const AUDI_25_TFSI_R5: EngineDefinition = {
  id: 'audi-25-tfsi-r5-340',
  name: '2.5 TFSI R5 340 PS',
  displayName: '2.5 TFSI R5',
  description: 'R5 Benziner, Direkteinspritzung, großer Turbo mit Wastegate, 250 kW / 450 Nm',
  fuel: 'petrol',
  layout: 'inline',
  valvetrainDrive: 'chain',
  cylinders: 5,
  firingOrder: [1, 2, 4, 5, 3],
  bore: 0.0825,
  stroke: 0.0928,
  conrod: 0.144,
  compressionRatio: 10.0,
  valvesPerCylinder: 4,
  valveTiming: { evo: 128, evc: 372, ivo: 350, ivc: 585 },
  inertia: 0.19,

  rated: { powerKw: 250, powerRpm: 5400, torqueNm: 450, torqueRpm: 1600 },
  idleRpm: 800,
  governor: { startRpm: 6800, endRpm: 7000 },

  injection: {
    system: 'petrol-direct',
    pressureBase: 50,
    pressurePerRpm: 0,
    pressurePerMg: 0,
    pressureMax: 120,
    flowCoeff: 0,
    pilotMg: 0,
    maxMg: 120,
    pilotMaxRpm: 0,
  },

  petrol: {
    injection: 'direct',
    injectorMgPerMs: 26,
    fuelPressureBar: 120,
    hpPumpMgPerRev: 420,
    throttleDiameter: 0.074,
    manifoldVolume: 4.2e-3,
    burnDeg: 48,
    knockFactor: 4.0,
    bov: true,
  },

  ve: cal.ve,
  ecu: { tables: cal.tables, soiColdAdvancePerK: 0 },

  warnings: {
    lights: ['KNOCK', 'LEAN', 'FUEL', 'EGT', 'BOOST', 'HOT', 'LIMIT'],
    smokeK: [1.5, 3.0],
    egtC: [980, 1030],
    pMaxBar: [130, 145],
    pRiseBarPerDeg: [8, 12],
    coolantC: [110, 120],
    oilC: [130, 145],
    overboostBar: [0.25, 0.3],
    turboRel: [1.0, 1.08],
    minOnS: 0.3,
  },

  damage: {
    cylinderHeat: [0.99, 1.01, 1.03, 1.04, 1.0],
    limits: { rodFatigueBar: 140, rodBendBar: 175, rodBreakBentBar: 150, gasketBar: 150, gasketBoostAbs: 3.0 },
  },

  turbo: {
    inertia: 4.5e-5,
    maxRpm: 185000,
    prCoeff: 1.5,
    refRpm: 150000,
    compressorEff: 0.7,
    turbineEffPeak: 0.66,
    areaClosed: 3.8e-4,
    areaOpen: 1.2e-3,
    friction: 2.6e-6,
    compressorBlades: 7,
    intercoolerEff: 0.65,
    vtgKp: 0.8,
    vtgKi: 0.8,
    wastegate: true,
    flowRef: 0.3,
    pemLimitBar: 3.4,
  },

  service: { oilKm: 15000, oilMonths: 12, airFilterKm: 60000, fuelFilterKm: 60000, sparkPlugsKm: 30000 },

  friction: { a: 0.7, b: 0.005, c: 0.09, d: 0.0009, coldFactor: 1.8 },

  thermal: { coolantShare: 0.3, coolantCapacity: 62000, oilCapacity: 18000, thermostatOpenC: 87, radiatorWperK: 1500 },

  exhaust: { runnerLengths: [0.26, 0.3, 0.33, 0.3, 0.27], downpipeLength: 0.55, midpipeLength: 1.7, tailpipeLength: 0.45 },

  sound: {
    master: 0.6, exhaust: 1, exhaustDepth: 0.5, exhaustResonance: 0.6, intake: 1, nail: 0, pdTick: 0,
    turboWhistle: 1, turboWhoosh: 1, mechanical: 1, starter: 1, reverb: 0.25,
  },

  /**
   * Audi TT RS Coupé 8J (2009), 6-Gang-Schaltgetriebe 02Q quattro (Haldex, Motor quer).
   * Achse laut Audi-Technikdaten 3,65 (1.–4. Gang) / 3,25 (5./6. Gang); Gangstufen wie das 02Q der
   * starken TFSI (3,357 / 2,087 / 1,469 / 1,098 / 1,108 / 0,927), 5. + 6. Gang hier auf Achse 3,65
   * umgerechnet (0,987 / 0,825) – die genauen Stufen des TT RS sind nicht verifiziert (geschätzt).
   * Leergewicht 1450 kg (Coupé, Schalter), Radstand 2468 mm, Spur 1555 mm, Reifen 245/40 R18,
   * Vmax 250 km/h (abgeregelt, optional 280), 0–100 4,6 s (Audi). cw 0,34 · A 2,05 m² (geschätzt).
   */
  drivetrain: {
    vehicle: 'TT RS 8J quattro, 6-Gang',
    gears: [3.357, 2.087, 1.469, 1.098, 0.987, 0.825],
    finalDrive: 3.65,
    tyreRadius: 0.318,
    tyre: '245/40 R18',
    massKg: 1450 + 75,
    cwA: 0.34 * 2.05,
    rollRoad: 0.011,
    rollRoller: 0.014,
    drivenAxleShare: 1,
    drive: 'awd',
    mount: 'transverse',
    speedLimitKmh: 250,
    wheelbase: 2.468,
    track: 1.555,
    tyreWidth: 0.245,
    efficiency: [0.95, 0.955, 0.96, 0.963, 0.962, 0.96],
    dragNm: { c0: 14, c1: 0.12 },
    clutch: { maxTorqueNm: 620, biteStart: 0.75, biteEnd: 0.25, heatCapacityJK: 3200, coolingWK: 14 },
    inertia: { gearboxInput: 0.014, wheels: 3.0, roller: 18 },
    rollerDiameter: 0.5,
  },
};
