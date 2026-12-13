import type { EngineDefinition } from './types';

/**
 * VW 1.9 TDI Pumpe-Düse, 105 PS class (BKC/BXE).
 * Geometry and rated values from public manufacturer data:
 * 1896 cm³, bore 79.5 mm, stroke 95.5 mm, conrod 144 mm, CR 19:1,
 * 77 kW @ 4000 rpm, 250 Nm @ 1900 rpm, firing order 1-3-4-2, SOHC 2 valves,
 * unit injectors driven by the camshaft, VTG turbo (GT17-class), intercooler.
 *
 * ECU maps are our own calibration of the simulation model (not copied from a
 * real ECU). They are tuned so the model hits the rated values within tolerance.
 */

const RPM = [600, 800, 1000, 1250, 1500, 1750, 1900, 2250, 2500, 3000, 3500, 4000, 4500, 5000];
const PEDAL = [0, 5, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
const MG = [0, 5, 10, 20, 30, 40, 50, 60];
const BAR = [0.8, 1.0, 1.4, 1.8, 2.2, 2.6];

// Torque limiter: max mg/stroke over rpm (calibrated, see tests/unit/sim-plausibility.test.ts)
const TORQUE_LIMIT = [20, 24, 27, 33.2, 38.2, 41.2, 41.4, 42.2, 42.3, 40.6, 37.8, 35.4, 32.3, 28];

// Driver demand: progressive pedal curve, slightly less fuel per pedal at high rpm.
const driverDemand = PEDAL.map((p) =>
  RPM.map((r) => {
    const f = Math.pow(p / 100, 1.15);
    const rpmFactor = 1 - 0.12 * Math.max(0, (r - 2000) / 3000);
    return Math.round(58 * f * rpmFactor * 10) / 10;
  }),
);

// Start of injection (° BTDC): later at idle (less noise), earlier with rpm and load.
const soi = MG.map((m) =>
  RPM.map((r) => {
    const v = 1.5 + 11 * Math.min(1, Math.max(0, (r - 700) / 3600)) + 5 * Math.min(1, m / 50) * (r / 5000) + 1.5 * Math.min(1, m / 50);
    return Math.round(v * 10) / 10;
  }),
);

// Boost target (bar absolute) over rpm × mg.
const BOOST_FULL = [1.05, 1.15, 1.35, 1.6, 1.9, 2.1, 2.15, 2.15, 2.15, 2.12, 2.08, 2.0, 1.9, 1.8];
const boostTarget = MG.map((m) =>
  RPM.map((_, i) => {
    const load = Math.min(1, Math.max(0, (m - 8) / 30));
    return Math.round((1.0 + (BOOST_FULL[i] - 1.0) * load) * 100) / 100;
  }),
);

// Volumetric efficiency (0..1) over rpm × manifold pressure.
const VE_RPM = [0.84, 0.86, 0.88, 0.9, 0.91, 0.92, 0.925, 0.93, 0.93, 0.92, 0.91, 0.895, 0.875, 0.85];
const ve = BAR.map((b) => VE_RPM.map((v) => Math.round((v + 0.02 * Math.min(1, Math.max(0, (b - 1) / 1.2))) * 1000) / 1000));

export const VW_19_TDI_PD: EngineDefinition = {
  id: 'vw-19-tdi-pd-105',
  name: '1.9 TDI PD 105 PS',
  displayName: '1.9 TDI PD',
  description: 'R4 Diesel, Pumpe-Düse, VTG-Turbo, 77 kW / 250 Nm',
  fuel: 'diesel',
  layout: 'inline',
  cylinders: 4,
  firingOrder: [1, 3, 4, 2],
  bore: 0.0795,
  stroke: 0.0955,
  conrod: 0.144,
  compressionRatio: 19.0,
  valvesPerCylinder: 2,
  valveTiming: { evo: 130, evc: 370, ivo: 350, ivc: 575 },
  inertia: 0.17,

  rated: { powerKw: 77, powerRpm: 4000, torqueNm: 250, torqueRpm: 1900 },

  idleRpm: 880,
  idleRpmCold: 980,
  governor: { startRpm: 4350, endRpm: 4800 },

  injection: {
    system: 'pumpe-duese',
    pressureBase: 200,
    pressurePerRpm: 0.3,
    pressurePerMg: 12,
    pressureMax: 2050,
    flowCoeff: 0.85,
    pilotMg: 1.5,
    pilotSeparationDeg: 8,
    pilotMaxRpm: 5000,
  },

  ecu: {
    torqueLimitMg: { x: RPM, v: TORQUE_LIMIT },
    driverDemandMg: { x: RPM, y: PEDAL, v: driverDemand },
    smokeLambdaMin: {
      x: [600, 1000, 1500, 1900, 3000, 4000, 5000],
      v: [1.45, 1.35, 1.25, 1.18, 1.18, 1.2, 1.25],
    },
    soiDeg: { x: RPM, y: MG, v: soi },
    soiColdAdvancePerK: 0.04,
    boostTargetBar: { x: RPM, y: MG, v: boostTarget },
    ve: { x: RPM, y: BAR, v: ve },
    glowTimeS: { x: [-20, 0, 15, 25], v: [10, 5, 2, 0] },
    crankingMg: 14,
  },

  turbo: {
    inertia: 2.8e-5,
    maxRpm: 215000,
    prCoeff: 1.2,
    refRpm: 170000,
    compressorEff: 0.7,
    turbineEffPeak: 0.68,
    areaClosed: 0.9e-4,
    areaOpen: 7.0e-4,
    friction: 2.0e-6,
    compressorBlades: 6,
    intercoolerEff: 0.6,
    vtgKp: 0.6,
    vtgKi: 0.5,
  },

  friction: { a: 0.45, b: 0.004, c: 0.09, d: 0.0009, coldFactor: 1.8 },

  thermal: {
    coolantShare: 0.28,
    coolantCapacity: 52000,
    oilCapacity: 15000,
    thermostatOpenC: 87,
    radiatorWperK: 900,
  },

  exhaust: {
    runnerLengths: [0.32, 0.38, 0.38, 0.32],
    downpipeLength: 0.6,
    midpipeLength: 1.8,
    tailpipeLength: 0.5,
  },

  sound: {
    master: 0.6,
    exhaust: 1,
    exhaustDepth: 0.6,
    exhaustResonance: 0.5,
    intake: 1,
    nail: 1,
    pdTick: 1,
    turboWhistle: 1,
    turboWhoosh: 1,
    mechanical: 1,
    starter: 1,
    reverb: 0.25,
  },
};
