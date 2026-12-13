import type { Table1D, Table2D } from '../../sim/table';

export type FuelType = 'diesel' | 'petrol';
export type InjectionSystem = 'pumpe-duese' | 'common-rail-solenoid' | 'common-rail-piezo' | 'distributor-pump';

/** Sound layer gains/tones. 1.0 = calibrated default. Exportable from the sound debug panel. */
export interface SoundProfile {
  master: number;
  exhaust: number;
  /** 0..1: low-frequency weight of the exhaust (muffler darkness) */
  exhaustDepth: number;
  /** 0..1: pipe resonance (feedback in the waveguide) */
  exhaustResonance: number;
  intake: number;
  nail: number;
  pdTick: number;
  turboWhistle: number;
  turboWhoosh: number;
  mechanical: number;
  starter: number;
  reverb: number;
}

export interface EngineDefinition {
  id: string;
  name: string;
  /** shown in header */
  displayName: string;
  description: string;
  fuel: FuelType;
  layout: 'inline';
  cylinders: number;
  /** firing order, 1-based cylinder numbers */
  firingOrder: readonly number[];
  bore: number; // m
  stroke: number; // m
  conrod: number; // m
  compressionRatio: number;
  valvesPerCylinder: number;
  /** valve events in crank degrees relative to firing TDC (0..720) */
  valveTiming: { ivo: number; ivc: number; evo: number; evc: number };
  /** rotating inertia of the engine incl. flywheel, kg m² */
  inertia: number;

  rated: { powerKw: number; powerRpm: number; torqueNm: number; torqueRpm: number };

  idleRpm: number;
  /** cold idle target at -10 °C (interpolated to idleRpm at 80 °C) */
  idleRpmCold: number;
  /** full-load governor: fuel reduced linearly from start to end */
  governor: { startRpm: number; endRpm: number };

  injection: {
    system: InjectionSystem;
    /** injection pressure model: p = base + perRpm·rpm + perMg·mg, clamped to max (bar) */
    pressureBase: number;
    pressurePerRpm: number;
    pressurePerMg: number;
    pressureMax: number;
    /** hydraulic flow coefficient: mg per ms per sqrt(bar) */
    flowCoeff: number;
    /** pilot injection quantity (mg) and separation (crank °) */
    pilotMg: number;
    pilotSeparationDeg: number;
    /** pilot is dropped above this rpm (PD: hydraulic pilot persists, but gets weaker) */
    pilotMaxRpm: number;
  };

  ecu: {
    /** max fuel quantity (mg/stroke) over rpm: torque limiter */
    torqueLimitMg: Table1D;
    /** driver demand: mg/stroke over rpm (x) and pedal % (y) */
    driverDemandMg: Table2D;
    /** smoke limiter: minimum lambda over rpm */
    smokeLambdaMin: Table1D;
    /** start of injection, ° before TDC, over rpm (x) and mg (y) */
    soiDeg: Table2D;
    /** additional SOI advance when cold, ° per K below 80 °C */
    soiColdAdvancePerK: number;
    /** boost target, bar absolute, over rpm (x) and mg (y) */
    boostTargetBar: Table2D;
    /** volumetric efficiency over rpm (x) and intake manifold bar abs (y) */
    ve: Table2D;
    /** glow time (s) over coolant °C */
    glowTimeS: Table1D;
    /** fuel quantity while cranking, mg */
    crankingMg: number;
  };

  turbo: {
    /** shaft inertia kg m² */
    inertia: number;
    maxRpm: number;
    /** compressor pressure ratio ≈ 1 + prCoeff · (N / refRpm)² */
    prCoeff: number;
    refRpm: number;
    compressorEff: number;
    turbineEffPeak: number;
    /** effective turbine flow area at VTG fully closed / open, m² */
    areaClosed: number;
    areaOpen: number;
    /** bearing friction, W per (rad/s)² */
    friction: number;
    compressorBlades: number;
    intercoolerEff: number;
    /** VTG PI controller gains (per bar error) */
    vtgKp: number;
    vtgKi: number;
  };

  friction: {
    /** FMEP bar = a + b·pmax(bar) + c·Sp + d·Sp² (Chen-Flynn form) */
    a: number;
    b: number;
    c: number;
    d: number;
    /** cold oil multiplier at 0 °C (1 at ≥ 90 °C) */
    coldFactor: number;
  };

  thermal: {
    /** fraction of fuel energy going into coolant */
    coolantShare: number;
    /** J/K */
    coolantCapacity: number;
    oilCapacity: number;
    thermostatOpenC: number;
    /** radiator W/K when fully open (with fan) */
    radiatorWperK: number;
  };

  /** geometry used by the sound waveguide (m) */
  exhaust: {
    runnerLengths: readonly number[];
    downpipeLength: number;
    midpipeLength: number;
    tailpipeLength: number;
  };

  sound: SoundProfile;
}
