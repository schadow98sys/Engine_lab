import { buildPetrolCal } from './petrol-cal';
import type { EngineDefinition } from './types';

/**
 * VW 1.0 TSI EA211 R3 (DKRF), 115 PS, Polo VI (AW, 2017–).
 * Public data: 999 cm³, bore 74.5 mm, stroke 76.4 mm, CR 10.5:1, DOHC 4 valves, toothed belt,
 * firing order 1-2-3 (240° spacing → the gruff three-pot sound with a strong 1.5th order),
 * direct injection (up to ~250 bar), small turbo with electric wastegate, no balance shaft.
 * Rated: 85 kW (115 PS) @ 5000–5500 rpm, 200 Nm @ 2000–3500 rpm (angurten.de, ADAC Autokatalog).
 * Conrod length, inertias, turbo, injector, pump and friction data are typical values (estimated).
 * ECU maps: our own calibration of the simulation model.
 */

const RPM = [800, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000, 5500, 6000, 6500, 7000];
const MAP = [0.2, 0.3, 0.4, 0.6, 0.8, 1.0, 1.3, 1.6, 1.9, 2.2, 2.5];
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

const cal = buildPetrolCal({
  rpm: RPM,
  map: MAP,
  veRpm: [0.78, 0.8, 0.85, 0.88, 0.9, 0.9, 0.9, 0.89, 0.88, 0.86, 0.84, 0.8, 0.76, 0.7],
  veBoostGain: 0.02,
  veVacuumLoss: 0.12,
  boostFull: [1.0, 1.05, 1.7, 2.35, 2.38, 2.35, 2.3, 2.12, 1.98, 1.87, 1.8, 1.7, 1.6, 1.5],
  boostPedalStart: 40,
  wgFull: [100, 100, 100, 100, 92, 82, 74, 68, 63, 59, 56, 53, 50, 48],
  boostLimitMargin: 0.3,
  boost: [1.0, 1.2, 1.4, 1.6, 1.8, 2.0, 2.2, 2.4],
  lambdaFull: [1, 1, 1, 0.95, 0.92, 0.9, 0.88, 0.86, 0.85, 0.84, 0.83, 0.82, 0.82, 0.82],
  ign: (r, b) => {
    // part load: towards MBT; boost: knock-limited (calibrated with the knock model on ROZ 98)
    const mbt = 15 + 23 * clamp01((r - 800) / 2700) - 8 * clamp01((b - 0.3) / 0.7);
    const kl = 2.5 + 15 * clamp01((r - 1500) / 4500) + 1.5 * clamp01((r - 2000) / 1000) + 3 * clamp01((r - 3000) / 2000) + 18 * clamp01((2.4 - b) / 1.2) - 2.5 * clamp01((2600 - r) / 1100);
    const idle = r <= 1000 && b < 0.6 ? 6 + 8 * clamp01((r - 800) / 200) : 99;
    return Math.min(mbt, kl, idle);
  },
  idleRpm: 800,
  idleThrottleWarm: 4.0,
  revLimit: 6000,
  overrunCutRpm: 1300,
  crankMgWarm: 22,
  dwellMs: 3.0,
});

export const VW_10_TSI_R3: EngineDefinition = {
  id: 'vw-10-tsi-r3-115',
  name: '1.0 TSI R3 115 PS',
  displayName: '1.0 TSI R3',
  description: 'R3 Benziner, Direkteinspritzung, kleiner Turbo mit Wastegate, 85 kW / 200 Nm',
  fuel: 'petrol',
  layout: 'inline',
  valvetrainDrive: 'belt',
  cylinders: 3,
  firingOrder: [1, 2, 3],
  bore: 0.0745,
  stroke: 0.0764,
  conrod: 0.14,
  compressionRatio: 10.5,
  valvesPerCylinder: 4,
  valveTiming: { evo: 128, evc: 372, ivo: 350, ivc: 585 },
  inertia: 0.13,

  rated: { powerKw: 85, powerRpm: 5000, torqueNm: 200, torqueRpm: 2000 },
  idleRpm: 800,
  governor: { startRpm: 6000, endRpm: 6200 },

  injection: {
    system: 'petrol-direct',
    pressureBase: 50,
    pressurePerRpm: 0,
    pressurePerMg: 0,
    pressureMax: 250,
    flowCoeff: 0,
    pilotMg: 0,
    maxMg: 120,
    pilotMaxRpm: 0,
  },

  petrol: {
    injection: 'direct',
    injectorMgPerMs: 16,
    fuelPressureBar: 250,
    hpPumpMgPerRev: 140,
    throttleDiameter: 0.05,
    manifoldVolume: 1.8e-3,
    burnDeg: 46,
    knockFactor: 4.2,
    bov: true,
  },

  ve: cal.ve,
  ecu: { tables: cal.tables, soiColdAdvancePerK: 0 },

  warnings: {
    lights: ['KNOCK', 'LEAN', 'FUEL', 'EGT', 'BOOST', 'HOT', 'LIMIT'],
    smokeK: [1.5, 3.0],
    egtC: [980, 1030],
    pMaxBar: [125, 140],
    pRiseBarPerDeg: [8, 12],
    coolantC: [110, 120],
    oilC: [130, 145],
    overboostBar: [0.2, 0.25],
    turboRel: [1.0, 1.08],
    minOnS: 0.3,
  },

  damage: {
    cylinderHeat: [1.0, 1.03, 0.99],
    limits: { rodFatigueBar: 135, rodBendBar: 165, rodBreakBentBar: 145, gasketBar: 145, gasketBoostAbs: 2.9 },
  },

  turbo: {
    inertia: 1.2e-5,
    maxRpm: 250000,
    prCoeff: 1.5,
    refRpm: 200000,
    compressorEff: 0.7,
    turbineEffPeak: 0.66,
    areaClosed: 1.25e-4,
    areaOpen: 5.0e-4,
    friction: 1.0e-6,
    compressorBlades: 6,
    intercoolerEff: 0.65,
    vtgKp: 0.8,
    vtgKi: 0.8,
    wastegate: true,
    flowRef: 0.1,
    pemLimitBar: 3.2,
  },

  service: { oilKm: 30000, oilMonths: 24, timingBeltKm: 240000, airFilterKm: 60000, fuelFilterKm: 90000, sparkPlugsKm: 60000 },

  friction: { a: 0.62, b: 0.005, c: 0.085, d: 0.0009, coldFactor: 1.8 },

  thermal: { coolantShare: 0.3, coolantCapacity: 35000, oilCapacity: 10000, thermostatOpenC: 87, radiatorWperK: 800 },

  exhaust: { runnerLengths: [0.12, 0.1, 0.12], downpipeLength: 0.5, midpipeLength: 1.6, tailpipeLength: 0.45 },

  sound: {
    master: 0.6, exhaust: 1, exhaustDepth: 0.4, exhaustResonance: 0.55, intake: 1, nail: 0, pdTick: 0,
    turboWhistle: 1, turboWhoosh: 1, mechanical: 1, starter: 1, reverb: 0.25,
  },

  /**
   * VW Polo VI 1.0 TSI 85 kW (2017–), 6-Gang-Schaltgetriebe (MQ200-6F). Die Gangstufen sind nicht
   * offiziell veröffentlicht: typische MQ200-6F-Werte 3,769 / 1,955 / 1,281 / 0,927 / 0,740 / 0,617,
   * Achse 4,167 (geschätzt; Probe: Vmax 200 km/h ≈ 4550/min im 6. Gang).
   * Leergewicht 1175 kg (EU, ADAC), Radstand 2551 mm, Reifen 185/65 R15, 0–100 9,5 s.
   * cw 0,32 · A 2,1 m² (geschätzt). Integrierter Abgaskrümmer im Kopf (kurze Krümmerwege).
   */
  drivetrain: {
    vehicle: 'Polo VI, 6-Gang',
    gears: [3.769, 1.955, 1.281, 0.927, 0.74, 0.617],
    finalDrive: 4.167,
    tyreRadius: 0.3,
    tyre: '185/65 R15',
    massKg: 1175,
    cwA: 0.32 * 2.1,
    rollRoad: 0.011,
    rollRoller: 0.014,
    drivenAxleShare: 0.62,
    drive: 'fwd',
    efficiency: [0.975, 0.978, 0.98, 0.983, 0.982, 0.98],
    dragNm: { c0: 7, c1: 0.06 },
    clutch: { maxTorqueNm: 300, biteStart: 0.75, biteEnd: 0.25, heatCapacityJK: 2200, coolingWK: 11 },
    inertia: { gearboxInput: 0.01, wheels: 1.3, roller: 9 },
    rollerDiameter: 0.5,
  },
};
