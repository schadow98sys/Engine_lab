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
const PEDAL = [0, 10, 20, 30, 40, 50, 60, 80, 100];
const MG = [0, 5, 10, 15, 20, 30, 40, 50, 60];
/** fresh air per cylinder and stroke (mg), as the air-mass meter reports it */
const AIR = [200, 350, 500, 600, 700, 800, 900, 1050, 1200];
const BAR = [0.8, 1.0, 1.4, 1.8, 2.2, 2.6];

const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
/** build a row-major table from f(x, y) */
const grid = (ys: number[], f: (x: number, y: number, i: number) => number) => ys.flatMap((y) => RPM.map((x, i) => f(x, y, i)));

// Torque limiter: max mg/stroke over rpm (calibrated, see tests/unit/sim-plausibility.test.ts)
const TORQUE_LIMIT = [20, 24, 27, 33.2, 38.2, 41.2, 41.4, 42.2, 42.3, 40.6, 37.8, 35.4, 32.3, 28];

// Driver demand: progressive pedal curve, slightly less fuel per pedal at high rpm.
const driverDemand = grid(PEDAL, (r, p) => r1(58 * Math.pow(p / 100, 1.15) * (1 - 0.12 * Math.max(0, (r - 2000) / 3000))));

// Smoke limiter: mg allowed for the measured fresh air, minimum lambda over rpm.
const LAMBDA_MIN_RPM = [600, 1000, 1500, 1900, 3000, 4000, 5000];
const LAMBDA_MIN = [1.45, 1.35, 1.25, 1.18, 1.18, 1.2, 1.25];
function lambdaMin(r: number): number {
  let i = 0;
  while (i < LAMBDA_MIN_RPM.length - 2 && r > LAMBDA_MIN_RPM[i + 1]) i++;
  const t = clamp01((r - LAMBDA_MIN_RPM[i]) / (LAMBDA_MIN_RPM[i + 1] - LAMBDA_MIN_RPM[i]));
  return LAMBDA_MIN[i] + (LAMBDA_MIN[i + 1] - LAMBDA_MIN[i]) * t;
}
const smoke = grid(AIR, (r, air) => Math.min(75, r1(air / (14.5 * lambdaMin(r)))));

// Injection pressure + PD flow model (must match the simulation, see src/sim/engine/injection.ts)
export const PD_INJECTION = { pressureBase: 200, pressurePerRpm: 0.3, pressurePerMg: 12, pressureMax: 2050, flowCoeff: 0.85 };
function durationDeg(r: number, mg: number): number {
  const p = Math.min(PD_INJECTION.pressureMax, PD_INJECTION.pressureBase + PD_INJECTION.pressurePerRpm * r + PD_INJECTION.pressurePerMg * mg);
  const rate = PD_INJECTION.flowCoeff * Math.sqrt(p);
  return (mg / rate) * Math.max(0.3, r * 0.006);
}
const duration = grid(MG, (r, m) => r2(durationDeg(r, m)));

// Start of injection (° BTDC): later at idle (less noise), earlier with rpm and load.
const soi = grid(MG, (r, m) => r1(1.5 + 11 * clamp01((r - 700) / 3600) + 5 * Math.min(1, m / 50) * (r / 5000) + 1.5 * Math.min(1, m / 50)));

// Pilot separation (°CA): constant 8° in the series calibration.
const pilot = grid(MG, () => 8);

// Boost target (bar absolute) over rpm × mg.
const BOOST_FULL = [1.05, 1.15, 1.35, 1.6, 1.9, 2.1, 2.15, 2.15, 2.15, 2.12, 2.08, 2.0, 1.9, 1.8];
const boostAt = (i: number, m: number) => 1.0 + (BOOST_FULL[i] - 1.0) * clamp01((m - 8) / 30);
const boostTarget = grid(MG, (_r, m, i) => r2(boostAt(i, m)));

// VTG pre-control (% closed): open near idle, closing with load and opening again at high rpm.
const vtgPilot = grid(MG, (r, m, i) => {
  const w = clamp01((r2(boostAt(i, m)) - 1.05) / 0.5);
  const ffLoad = Math.min(0.75, Math.max(0.1, 0.15 + (0.55 * (r - 1500)) / 2500));
  return Math.round((1 - (0.6 * (1 - w) + ffLoad * w)) * 100);
});

// EGR (%) at idle and part load only, closed at full load.
const egr = grid(MG, (r, m) => Math.round(30 * clamp01((25 - m) / 15) * clamp01((3500 - r) / 1500)));

// Volumetric efficiency (0..1) over rpm × manifold pressure.
const VE_RPM = [0.84, 0.86, 0.88, 0.9, 0.91, 0.92, 0.925, 0.93, 0.93, 0.92, 0.91, 0.895, 0.875, 0.85];
const ve = BAR.map((b) => VE_RPM.map((v) => Math.round((v + 0.02 * clamp01((b - 1) / 1.2)) * 1000) / 1000));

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
  governor: { startRpm: 4350, endRpm: 4800 },

  injection: {
    system: 'pumpe-duese',
    ...PD_INJECTION,
    pilotMg: 1.5,
    maxMg: 75,
    pilotMaxRpm: 5000,
  },

  ve: { x: RPM, y: BAR, v: ve },

  ecu: {
    tables: {
      'fuel.demand': { x: RPM, y: PEDAL, v: driverDemand },
      'fuel.torque': { x: RPM, v: TORQUE_LIMIT },
      'fuel.smoke': { x: RPM, y: AIR, v: smoke },
      'fuel.duration': { x: RPM, y: MG, v: duration },
      'timing.soi': { x: RPM, y: MG, v: soi },
      'timing.pilot': { x: RPM, y: MG, v: pilot },
      'boost.target': { x: RPM, y: MG, v: boostTarget },
      'boost.vtg': { x: RPM, y: MG, v: vtgPilot },
      'boost.limit': { x: RPM, v: RPM.map(() => 2.5) },
      'egr.rate': { x: RPM, y: MG, v: egr },
      'start.glow': { x: [-20, 0, 15, 25], v: [10, 5, 2, 0] },
      'start.mg': { x: [-20, 0, 20, 80], v: [18, 16, 14, 14] },
      'idle.target': { x: [-20, -10, 20, 50, 80, 110], v: [980, 980, 947, 913, 880, 880] },
    },
    soiColdAdvancePerK: 0.04,
  },

  warnings: {
    lights: ['GLOW', 'SMOKE', 'EGT', 'BOOST', 'PRESS', 'HOT', 'LIMIT'],
    // AU limit for turbo diesels is 1.5 1/m (newer) / 2.5 1/m (older); visible black smoke from ~3
    smokeK: [1.5, 3.0],
    // PD 1.9 TDI: ~800 °C pre-turbine is the usual tuning limit, cast iron manifold/turbine ~850 °C
    egtC: [780, 850],
    // series ~150–165 bar at full load; ~185 is a common limit for these pistons/head gaskets
    pMaxBar: [185, 210],
    pRiseBarPerDeg: [12, 16],
    coolantC: [105, 115],
    oilC: [130, 145],
    overboostBar: [0.25, 0.3],
    turboRel: [1.0, 1.08],
    minOnS: 0.3,
  },

  damage: {
    // inline-4: the inner cylinders sit between two hot neighbours and get a bit less coolant flow
    cylinderHeat: [1.0, 1.02, 1.03, 0.99],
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

  /**
   * Golf V 1.9 TDI (77 kW), 5-Gang-Schaltgetriebe.
   * Übersetzungen + Achse: auto motor und sport, Golf V TDI, Technische Daten (2003).
   * Leergewicht 1286 kg, Vmax 187 km/h, 0–100 11,3 s: auto-data.net (Golf V 5-door 1.9 TDI 105hp manual 5 speed).
   * cw 0,32 · A 2,22 m² (Golf V Literaturwert), Reifen 195/65 R15. Wirkungsgrade, Schleppmomente,
   * Kupplung und Trägheiten sind übliche Größenordnungen (geschätzt).
   */
  drivetrain: {
    vehicle: 'Golf V (1K), 5-Gang',
    gears: [3.78, 2.06, 1.35, 0.97, 0.74],
    finalDrive: 3.39,
    tyreRadius: 0.308,
    tyre: '195/65 R15',
    massKg: 1286 + 75,
    cwA: 0.32 * 2.22,
    rollRoad: 0.011,
    rollRoller: 0.014,
    drivenAxleShare: 0.62,
    efficiency: [0.975, 0.978, 0.98, 0.985, 0.982],
    dragNm: { c0: 9, c1: 0.08 },
    clutch: { maxTorqueNm: 360, biteStart: 0.75, biteEnd: 0.25, heatCapacityJK: 2600, coolingWK: 12 },
    inertia: { gearboxInput: 0.012, wheels: 1.6, roller: 9 },
    rollerDiameter: 0.5,
    meshTeeth: [11, 18, 25, 31, 35],
  },
};
