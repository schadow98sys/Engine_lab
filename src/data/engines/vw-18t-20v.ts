import { buildPetrolCal } from './petrol-cal';
import type { EngineDefinition } from './types';

/**
 * VW 1.8 T 20V (AUQ), 180 PS, Golf IV GTI.
 * Public data: 1781 cm³, bore 81.0 mm, stroke 86.4 mm, CR 9.5:1, DOHC 5 valves per cylinder
 * (3 intake, 2 exhaust), toothed belt, firing order 1-3-4-2, port injection, K03s turbo with
 * wastegate, diverter (blow-off) valve, intercooler.
 * Rated: 132 kW @ 5500 rpm, 235 Nm @ 1950–5000 rpm (ultimatespecs.com, Golf 4 GTI 1.8T 180).
 * Conrod length, inertias, turbo, injector and friction data are typical values (estimated).
 * ECU maps: our own calibration of the simulation model.
 */

const RPM = [800, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000, 5500, 6000, 6500, 7000];
const MAP = [0.2, 0.3, 0.4, 0.6, 0.8, 1.0, 1.2, 1.4, 1.6, 1.8, 2.0];
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

const cal = buildPetrolCal({
  rpm: RPM,
  map: MAP,
  veRpm: [0.76, 0.78, 0.82, 0.85, 0.87, 0.88, 0.88, 0.88, 0.88, 0.87, 0.86, 0.83, 0.79, 0.74],
  veBoostGain: 0.02,
  veVacuumLoss: 0.12,
  boostFull: [1.0, 1.05, 1.4, 1.58, 1.55, 1.53, 1.53, 1.54, 1.55, 1.56, 1.58, 1.53, 1.47, 1.4],
  boostPedalStart: 40,
  wgFull: [100, 100, 100, 95, 85, 75, 68, 62, 58, 55, 52, 50, 48, 46],
  boostLimitMargin: 0.3,
  lambdaFull: [1, 1, 0.93, 0.88, 0.86, 0.84, 0.83, 0.82, 0.81, 0.8, 0.79, 0.78, 0.78, 0.78],
  ign: (r, b) => {
    // part load: towards MBT; boost: knock-limited (calibrated with the knock model on ROZ 98)
    const mbt = 15 + 23 * clamp01((r - 800) / 2700) - 8 * clamp01((b - 0.3) / 0.7);
    const kl = 3.5 + 15 * clamp01((r - 1500) / 4500) + 1.5 * clamp01((r - 2000) / 1000) + 3 * clamp01((r - 3000) / 2000) + 18 * clamp01((1.9 - b) / 0.9);
    const idle = r <= 1000 && b < 0.6 ? 6 + 8 * clamp01((r - 800) / 200) : 99;
    return Math.min(mbt, kl, idle);
  },
  idleRpm: 800,
  idleThrottleWarm: 5.1,
  revLimit: 6800,
  overrunCutRpm: 1300,
  crankMgWarm: 26,
  dwellMs: 3.0,
});

export const VW_18T_20V: EngineDefinition = {
  id: 'vw-18t-20v-180',
  name: '1.8 T 20V 180 PS',
  displayName: '1.8 T 20V',
  description: 'R4 Benziner, 5 Ventile/Zyl., Saugrohreinspritzung, K03s-Turbo mit Wastegate, 132 kW / 235 Nm',
  fuel: 'petrol',
  layout: 'inline',
  valvetrainDrive: 'belt',
  cylinders: 4,
  firingOrder: [1, 3, 4, 2],
  bore: 0.081,
  stroke: 0.0864,
  conrod: 0.144,
  compressionRatio: 9.5,
  valvesPerCylinder: 5,
  valveTiming: { evo: 130, evc: 370, ivo: 352, ivc: 590 },
  inertia: 0.15,

  rated: { powerKw: 132, powerRpm: 5500, torqueNm: 235, torqueRpm: 1950 },
  idleRpm: 800,
  governor: { startRpm: 6800, endRpm: 7000 },

  injection: {
    system: 'petrol-port',
    pressureBase: 3,
    pressurePerRpm: 0,
    pressurePerMg: 0,
    pressureMax: 3,
    flowCoeff: 0,
    pilotMg: 0,
    maxMg: 120,
    pilotMaxRpm: 0,
  },

  petrol: {
    injection: 'port',
    injectorMgPerMs: 4.6,
    fuelPressureBar: 3,
    throttleDiameter: 0.06,
    manifoldVolume: 3.2e-3,
    burnDeg: 50,
    knockFactor: 2.5,
    bov: true,
  },

  ve: cal.ve,
  ecu: { tables: cal.tables, soiColdAdvancePerK: 0 },

  warnings: {
    lights: ['KNOCK', 'LEAN', 'FUEL', 'EGT', 'BOOST', 'HOT', 'LIMIT'],
    smokeK: [1.5, 3.0],
    egtC: [980, 1030],
    pMaxBar: [110, 125],
    pRiseBarPerDeg: [8, 12],
    coolantC: [110, 120],
    oilC: [130, 145],
    overboostBar: [0.2, 0.25],
    turboRel: [1.0, 1.08],
    minOnS: 0.3,
  },

  damage: {
    cylinderHeat: [1.0, 1.02, 1.04, 0.99],
    limits: { rodFatigueBar: 115, rodBendBar: 145, rodBreakBentBar: 125, gasketBar: 125, gasketBoostAbs: 2.5 },
  },

  turbo: {
    inertia: 2.2e-5,
    maxRpm: 210000,
    prCoeff: 1.3,
    refRpm: 170000,
    compressorEff: 0.7,
    turbineEffPeak: 0.66,
    areaClosed: 2.4e-4,
    areaOpen: 7.5e-4,
    friction: 1.6e-6,
    compressorBlades: 6,
    intercoolerEff: 0.65,
    vtgKp: 0.8,
    vtgKi: 0.8,
    wastegate: true,
    flowRef: 0.17,
    pemLimitBar: 3.0,
  },

  service: { oilKm: 15000, oilMonths: 12, timingBeltKm: 120000, airFilterKm: 60000, fuelFilterKm: 60000, sparkPlugsKm: 60000 },

  friction: { a: 0.7, b: 0.005, c: 0.09, d: 0.0009, coldFactor: 1.8 },

  thermal: { coolantShare: 0.3, coolantCapacity: 50000, oilCapacity: 14000, thermostatOpenC: 87, radiatorWperK: 1000 },

  exhaust: { runnerLengths: [0.25, 0.3, 0.3, 0.25], downpipeLength: 0.55, midpipeLength: 1.8, tailpipeLength: 0.5 },

  sound: {
    master: 0.6, exhaust: 1, exhaustDepth: 0.35, exhaustResonance: 0.5, intake: 1, nail: 0, pdTick: 0,
    turboWhistle: 1, turboWhoosh: 1, mechanical: 1, starter: 1, reverb: 0.25,
  },

  /**
   * Golf IV GTI 1.8 T 132 kW, 6-Gang-Schaltgetriebe 02M (Kennbuchstaben FML/FZQ, 1.8 l 132 kW):
   * 3,357 / 2,087 / 1,469 / 1,150 / 1,194 / 0,975, Achse I 3,944 (1.–4. Gang), Achse II 3,087 (5./6./R)
   * (VW Reparaturleitfaden 02M, workshop-manuals.com). Gänge 5 + 6 hier auf Achse 3,944 umgerechnet
   * (0,935 / 0,763). Leergewicht 1213 kg, Vmax 222 km/h, 0–100 7,9 s, Reifen 205/55 R16
   * (ultimatespecs.com). cw 0,31 · A 2,04 m² (Golf IV Literaturwert, geschätzt).
   */
  drivetrain: {
    vehicle: 'Golf IV GTI, 6-Gang',
    gears: [3.357, 2.087, 1.469, 1.15, 0.935, 0.763],
    finalDrive: 3.944,
    tyreRadius: 0.307,
    tyre: '205/55 R16',
    massKg: 1213 + 75,
    cwA: 0.31 * 2.04,
    rollRoad: 0.011,
    rollRoller: 0.014,
    drivenAxleShare: 0.62,
    drive: 'fwd',
    efficiency: [0.975, 0.978, 0.98, 0.983, 0.982, 0.98],
    dragNm: { c0: 9, c1: 0.08 },
    clutch: { maxTorqueNm: 340, biteStart: 0.75, biteEnd: 0.25, heatCapacityJK: 2600, coolingWK: 12 },
    inertia: { gearboxInput: 0.012, wheels: 1.6, roller: 9 },
    rollerDiameter: 0.5,
  },
};
