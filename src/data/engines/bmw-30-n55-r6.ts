import { buildPetrolCal } from './petrol-cal';
import type { EngineDefinition } from './types';

/**
 * BMW N55B30 R6, 306 PS, 335i F30 (2012–2015).
 * Public data: 2979 cm³, bore 84.0 mm, stroke 89.6 mm, CR 10.2:1, DOHC 4 valves, chain drive,
 * firing order 1-5-3-6-2-4 (120° spacing, perfectly balanced → smooth, 3rd order),
 * direct injection (piezo, up to 200 bar), one twin-scroll turbo with wastegate.
 * Valvetronic (throttle-less load control) is simplified here: a normal throttle does the job.
 * Rated: 225 kW (306 PS) @ 5800–6000 rpm, 400 Nm @ 1200–5000 rpm (BMW press data F30 335i).
 * Conrod length, inertias, turbo, injector, pump and friction data are typical values (estimated).
 * ECU maps: our own calibration of the simulation model.
 */

const RPM = [800, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000, 5500, 6000, 6500, 7000];
const MAP = [0.2, 0.3, 0.4, 0.6, 0.8, 1.0, 1.2, 1.4, 1.6, 1.8, 2.0];
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

const cal = buildPetrolCal({
  rpm: RPM,
  map: MAP,
  veRpm: [0.8, 0.82, 0.86, 0.88, 0.9, 0.91, 0.91, 0.91, 0.91, 0.9, 0.89, 0.87, 0.84, 0.8],
  veBoostGain: 0.02,
  veVacuumLoss: 0.12,
  boostFull: [1.0, 1.15, 1.48, 1.5, 1.48, 1.47, 1.47, 1.47, 1.47, 1.47, 1.45, 1.41, 1.34, 1.27],
  boostPedalStart: 40,
  wgFull: [100, 100, 100, 92, 82, 73, 66, 61, 57, 54, 51, 49, 47, 45],
  boostLimitMargin: 0.3,
  lambdaFull: [1, 1, 0.95, 0.9, 0.88, 0.86, 0.85, 0.84, 0.83, 0.82, 0.81, 0.8, 0.8, 0.8],
  ign: (r, b) => {
    // part load: towards MBT; boost: knock-limited (calibrated with the knock model on ROZ 98)
    const mbt = 15 + 23 * clamp01((r - 800) / 2700) - 8 * clamp01((b - 0.3) / 0.7);
    const kl = 3.5 + 15 * clamp01((r - 1500) / 4500) + 1.5 * clamp01((r - 2000) / 1000) + 3 * clamp01((r - 3000) / 2000) + 18 * clamp01((1.9 - b) / 0.9) - 2.5 * clamp01((2600 - r) / 1100);
    const idle = r <= 1000 && b < 0.6 ? 6 + 8 * clamp01((r - 800) / 200) : 99;
    return Math.min(mbt, kl, idle);
  },
  idleRpm: 700,
  idleThrottleWarm: 5.0,
  revLimit: 7000,
  overrunCutRpm: 1300,
  crankMgWarm: 28,
  dwellMs: 3.0,
});

export const BMW_30_N55_R6: EngineDefinition = {
  id: 'bmw-30-n55-r6-306',
  name: '3.0 R6 N55 306 PS',
  displayName: '3.0 R6 N55',
  description: 'R6 Benziner, Direkteinspritzung, Twin-Scroll-Turbo mit Wastegate, 225 kW / 400 Nm',
  fuel: 'petrol',
  layout: 'inline',
  valvetrainDrive: 'chain',
  cylinders: 6,
  firingOrder: [1, 5, 3, 6, 2, 4],
  bore: 0.084,
  stroke: 0.0896,
  conrod: 0.144,
  compressionRatio: 10.2,
  valvesPerCylinder: 4,
  valveTiming: { evo: 128, evc: 372, ivo: 350, ivc: 585 },
  inertia: 0.22,

  rated: { powerKw: 225, powerRpm: 5800, torqueNm: 400, torqueRpm: 1200 },
  idleRpm: 700,
  governor: { startRpm: 7000, endRpm: 7200 },

  injection: {
    system: 'petrol-direct',
    pressureBase: 50,
    pressurePerRpm: 0,
    pressurePerMg: 0,
    pressureMax: 200,
    flowCoeff: 0,
    pilotMg: 0,
    maxMg: 120,
    pilotMaxRpm: 0,
  },

  petrol: {
    injection: 'direct',
    injectorMgPerMs: 30,
    fuelPressureBar: 200,
    hpPumpMgPerRev: 400,
    throttleDiameter: 0.074,
    manifoldVolume: 4.8e-3,
    burnDeg: 46,
    knockFactor: 3.4,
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
    cylinderHeat: [0.99, 1.0, 1.02, 1.03, 1.04, 1.01],
    limits: { rodFatigueBar: 135, rodBendBar: 170, rodBreakBentBar: 145, gasketBar: 145, gasketBoostAbs: 2.8 },
  },

  turbo: {
    inertia: 3.8e-5,
    maxRpm: 200000,
    prCoeff: 1.3,
    refRpm: 160000,
    compressorEff: 0.7,
    turbineEffPeak: 0.66,
    areaClosed: 3.6e-4,
    areaOpen: 1.1e-3,
    friction: 2.4e-6,
    compressorBlades: 6,
    intercoolerEff: 0.65,
    vtgKp: 0.8,
    vtgKi: 0.8,
    wastegate: true,
    flowRef: 0.27,
    pemLimitBar: 3.2,
  },

  service: { oilKm: 25000, oilMonths: 24, airFilterKm: 60000, fuelFilterKm: 90000, sparkPlugsKm: 60000 },

  friction: { a: 0.7, b: 0.005, c: 0.09, d: 0.0009, coldFactor: 1.8 },

  thermal: { coolantShare: 0.3, coolantCapacity: 70000, oilCapacity: 22000, thermostatOpenC: 90, radiatorWperK: 1500 },

  exhaust: { runnerLengths: [0.36, 0.3, 0.26, 0.26, 0.3, 0.36], downpipeLength: 0.7, midpipeLength: 2.4, tailpipeLength: 0.6 },

  sound: {
    master: 0.6, exhaust: 1, exhaustDepth: 0.55, exhaustResonance: 0.45, intake: 1, nail: 0, pdTick: 0,
    turboWhistle: 1, turboWhoosh: 1, mechanical: 1, starter: 1, reverb: 0.25,
  },

  /**
   * BMW 335i F30 (2012), 6-Gang-Schaltgetriebe (ZF GS6-45BZ): 4,110 / 2,315 / 1,542 / 1,179 / 1,000 / 0,846
   * (Getriebedaten aus Teilekatalog/Foren, nicht offiziell bestätigt), Hinterachse 3,23 (BMW-Teile listen für
   * den 335i-Schalter 2,81 und 3,23; Probe: 6. Gang 2000/min ≈ 57 mph bei 3,23 – bimmerworld.com).
   * Leergewicht 1535 kg (EU, inkl. Fahrer), Radstand 2810 mm, Spur hinten 1583 mm, Reifen hinten 255/40 R18,
   * Vmax 250 km/h (abgeregelt), 0–100 5,5 s. cw 0,29 · A 2,2 m² (geschätzt). Heckantrieb: nur die
   * Hinterachse steht auf der Rolle, vorn Radblöcke.
   */
  drivetrain: {
    vehicle: '335i F30, 6-Gang, Heck',
    gears: [4.11, 2.315, 1.542, 1.179, 1.0, 0.846],
    finalDrive: 3.23,
    tyreRadius: 0.333,
    tyre: '255/40 R18',
    massKg: 1535,
    cwA: 0.29 * 2.2,
    rollRoad: 0.011,
    rollRoller: 0.014,
    drivenAxleShare: 0.5,
    drive: 'rwd',
    mount: 'longitudinal',
    speedLimitKmh: 250,
    pullGear: 5,
    wheelbase: 2.81,
    track: 1.583,
    tyreWidth: 0.255,
    frontTyreWidth: 0.225,
    efficiency: [0.96, 0.965, 0.97, 0.972, 0.978, 0.972],
    dragNm: { c0: 12, c1: 0.1 },
    clutch: { maxTorqueNm: 560, biteStart: 0.75, biteEnd: 0.25, heatCapacityJK: 3200, coolingWK: 14 },
    inertia: { gearboxInput: 0.014, wheels: 2.0, roller: 9 },
    rollerDiameter: 0.5,
  },
};
