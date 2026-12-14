import type { TableData } from '../../sim/maps/types';
import type { Table2D } from '../../sim/table';

export type FuelType = 'diesel' | 'petrol';
export type InjectionSystem = 'pumpe-duese' | 'common-rail-solenoid' | 'common-rail-piezo' | 'distributor-pump' | 'petrol-port' | 'petrol-direct';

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

export type WarningLightId = 'GLOW' | 'SMOKE' | 'EGT' | 'BOOST' | 'PRESS' | 'HOT' | 'LIMIT' | 'KNOCK' | 'LEAN' | 'FUEL';

export interface EngineDefinition {
  /** storage key: the garage slot id (a preset's first slot uses the preset id) */
  id: string;
  /** preset this engine is based on (maps and imports are compatible across slots of one preset) */
  baseId?: string;
  name: string;
  /** shown in header */
  displayName: string;
  description: string;
  fuel: FuelType;
  layout: 'inline' | 'V';
  /** V engines: angle between the banks (°) */
  bankAngle?: number;
  /**
   * cylinder numbers (1-based) per bank, e.g. Audi V6: [[1,2,3],[4,5,6]]. Inline: one bank.
   * Each bank has its own exhaust manifold (sound) and cylinder head (3D).
   */
  banks?: readonly (readonly number[])[];
  /** camshaft drive (sound + service interval) */
  valvetrainDrive?: 'belt' | 'chain';
  /** second-order balance shafts (R4) */
  balanceShafts?: boolean;
  cylinders: number;
  /** firing order, 1-based cylinder numbers */
  firingOrder: readonly number[];
  /**
   * firing TDC of each cylinder in crank degrees (index = cylinder − 1, 0…720), for uneven firing
   * intervals (Builder: crank throws + bank angle). Missing = even spacing in firing order.
   * Use `tdcOffsets(def)` instead of reading this directly.
   */
  firingTdc?: readonly number[];
  /** naturally aspirated (Builder): no charger, `turbo` only keeps the unused defaults. Missing = turbocharged */
  aspiration?: 'turbo' | 'na';
  /** built in the Builder (BuildSpec stored in the garage slot) */
  custom?: boolean;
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

  /** nominal warm idle (info only, the ECU uses the idle table) */
  idleRpm: number;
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
    /** pilot injection quantity (mg); separation comes from the pilot table */
    pilotMg: number;
    /** hard limit of the injector (mg/stroke), the PD element cannot deliver more */
    maxMg: number;
    /** pilot is dropped above this rpm (PD: hydraulic pilot persists, but gets weaker) */
    pilotMaxRpm: number;
    /** number of pilot injections (common rail: 1–2; each splits the pilot quantity) */
    pilots?: number;
    /** common rail: rail pressure follows the rail map with this lag (s), pump limit (bar) */
    rail?: { tauS: number; maxBar: number };
    /** fixed per-cylinder delivery tolerance (distributor pump spreads more than unit injectors) */
    cylinderTrims?: readonly number[];
  };

  /**
   * Petrol engines (Phase 4b): throttle, spark, knock, fuel system. Diesels leave it out.
   * The `injection` block is still filled (system 'petrol-port' / 'petrol-direct', no pilot) so shared code keeps working.
   */
  petrol?: PetrolSpec;

  /** volumetric efficiency over rpm (x) and intake manifold bar abs (y): physics, not ECU */
  ve: Table2D;

  ecu: {
    /** all editable maps by table id (see src/sim/maps/diesel-tables.ts) */
    tables: Record<string, TableData>;
    /** additional SOI advance when cold, ° per K below 80 °C */
    soiColdAdvancePerK: number;
  };

  /**
   * Warning lights: which lights the header shows (in order) and their thresholds.
   * yellow = warning, red = dangerous. Evaluated in the worker (src/sim/warnings.ts).
   */
  warnings: {
    lights: readonly WarningLightId[];
    /** smoke opacity k (1/m) */
    smokeK: [number, number];
    /** exhaust gas temperature before turbine (°C) */
    egtC: [number, number];
    /** peak cylinder pressure (bar) */
    pMaxBar: [number, number];
    /** max pressure rise (bar/°CA) */
    pRiseBarPerDeg: [number, number];
    coolantC: [number, number];
    oilC: [number, number];
    /** overboost above target (bar) → yellow; above the ECU boost limit by this much (bar) → red */
    overboostBar: [number, number];
    /** turbo shaft speed relative to maxRpm: yellow, red */
    turboRel: [number, number];
    /** condition must hold this long to light up (s); shorter spikes flash */
    minOnS: number;
  };

  /** damage model data (limits live in src/sim/damage.ts LIMITS, engine-specific factors here) */
  damage: {
    /** per cylinder heat factor of the piston crown (cooling differences, deterministic) */
    cylinderHeat: readonly number[];
    /**
     * engine-specific strength (bigger/newer engines are designed for higher peak pressures).
     * Missing values use the 1.9 TDI defaults in src/sim/damage.ts LIMITS.
     */
    limits?: {
      rodFatigueBar?: number; rodBendBar?: number; rodBreakBentBar?: number; gasketBar?: number; gasketBoostAbs?: number;
      /** piston creep onset (°C) and knock erosion rate (forged pistons are tougher) */
      pistonOnsetC?: number; knockRate?: number;
      /** over-revving: rods fatigue above this speed (inertia load), valves float above this speed (Builder engines) */
      rodMaxRpm?: number; valveFloatRpm?: number;
    };
  };

  turbo: TurboSpec;
  /**
   * register (sequential) twin turbo: the second charger is switched in by exhaust/compressor
   * valves (map boost.register). Phase 4a: 4.0 TDI.
   */
  turbo2?: TurboSpec;
  /** electric compressor in series before the turbos (48 V), map boost.ebooster */
  eBooster?: {
    /** max electric power (W) */
    powerW: number;
    maxRpm: number;
    inertia: number;
    /** pressure ratio ≈ 1 + prCoeff · (N / refRpm)² */
    prCoeff: number;
    refRpm: number;
    efficiency: number;
    blades: number;
  };
  /** service intervals (Phase 5 uses them; stored in the engine state) */
  service?: { oilKm: number; oilMonths: number; timingBeltKm?: number; airFilterKm: number; fuelFilterKm: number; glowPlugsKm?: number; sparkPlugsKm?: number };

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
    /** inline: one downpipe. V: per bank (manifold → turbo), the length difference gives the V its beat */
    downpipeLength: number;
    bankDownpipes?: readonly number[];
    midpipeLength: number;
    tailpipeLength: number;
  };

  sound: SoundProfile;
  /** car + gearbox for the roller dyno (Phase 3b); engines without it only run on the engine dyno */
  drivetrain?: DrivetrainSpec;
}

/** Spark-ignition specifics (Phase 4b). */
export interface PetrolSpec {
  /** port injection (intake manifold, ~4 bar) or direct injection (high-pressure pump + rail) */
  injection: 'port' | 'direct';
  /** injector static flow at the nominal pressure (mg per ms) */
  injectorMgPerMs: number;
  /** port: regulated pressure (bar); direct: max rail pressure (bar) */
  fuelPressureBar: number;
  /** direct: high-pressure pump delivery per crank revolution at full stroke (mg) */
  hpPumpMgPerRev?: number;
  /** throttle body bore (m) */
  throttleDiameter: number;
  /** air volume between throttle and intake valves (m³) */
  manifoldVolume: number;
  /** combustion duration 0 → 99.9 % (°CA) at 2000 rpm, full load, λ 0.9 */
  burnDeg: number;
  /**
   * knock resistance of the combustion chamber (turbulence, squish, cooling): multiplies the
   * Douaud-Eyzat autoignition delay. Calibrated so the series map sits just below audible knock on ROZ 98.
   */
  knockFactor: number;
  /** blow-off (diverter) valve between compressor outlet and inlet */
  bov: boolean;
}

/** Vehicle and gearbox data (Phase 3b). Sources in the engine file. */
export interface DrivetrainSpec {
  vehicle: string;
  /** forward gears 1…n */
  gears: readonly number[];
  finalDrive: number;
  /** dynamic tyre radius (m) and tyre label */
  tyreRadius: number;
  tyre: string;
  /** kerb weight + driver (kg) */
  massKg: number;
  /** drag coefficient × frontal area (m²) */
  cwA: number;
  /** rolling resistance coefficient on the road; on the roller the tyre flexes more */
  rollRoad: number;
  rollRoller: number;
  /** share of the weight on the driven axle (front-wheel drive); quattro: 1 */
  drivenAxleShare: number;
  /** electronic top-speed limiter (km/h), e.g. 250 for the SQ7 */
  speedLimitKmh?: number;
  /** front-wheel drive (one roller set), quattro (both axles on rollers) or rear-wheel drive (rear axle only) */
  drive?: 'fwd' | 'awd' | 'rwd';
  /**
   * engine mounting: 'transverse' (front-drive base, Haldex quattro with a propshaft to the rear) or
   * 'longitudinal' (Audi quattro / BMW rear drive). Default: transverse for fwd, longitudinal otherwise.
   */
  mount?: 'transverse' | 'longitudinal';
  /** vehicle geometry for the 3D roller dyno (m): wheelbase, track, tyre width */
  wheelbase?: number;
  track?: number;
  tyreWidth?: number;
  /** front tyre width when it differs (staggered, e.g. BMW); rear drive shows the front wheels too */
  frontTyreWidth?: number;
  /**
   * manual (clutch pedal + shift modes) or automatic (torque converter lock-up acts as the clutch,
   * shifting always like "ohne Kupplung"; a real shift program comes later)
   */
  transmission?: 'manual' | 'automatic';
  /** default gear for roller pulls (the gear closest to 1:1; default 4) */
  pullGear?: number;
  /** teeth of the driving gear on the input shaft per gear (gear whine); default from the ratios */
  meshTeeth?: readonly number[];
  /** load-dependent efficiency of gearbox + final drive per gear (direct-ish gear is best) */
  efficiency: readonly number[];
  /** speed-dependent drag of gearbox + axle at the wheels: c0 + c1·ω (Nm, ω in rad/s at the wheel) */
  dragNm: { c0: number; c1: number };
  /** clutch: max. transmissible torque (Nm) and pedal travel where it starts / ends to grip (0 = released, 1 = pressed) */
  clutch: { maxTorqueNm: number; biteStart: number; biteEnd: number; heatCapacityJK: number; coolingWK: number };
  /** inertias: gearbox input (clutch disc + input shaft, kg m²), wheels + driveshafts (at the wheel), roller set (at the roller) */
  inertia: { gearboxInput: number; wheels: number; roller: number };
  /** roller diameter (m) */
  rollerDiameter: number;
}

/** One turbocharger (VTG). */
export interface TurboSpec {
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
  /**
   * petrol turbos: fixed turbine (areaClosed) + wastegate bypass (areaOpen − areaClosed when fully open).
   * The VTG controller then drives the wastegate (vtg = wastegate opening 0…1).
   */
  wastegate?: boolean;
  /** optional D gain (vane travel per bar/s of boost rise), 0/missing = PI only */
  vtgKd?: number;
  /** nominal total engine air flow (kg/s) the intercooler / exhaust losses are scaled to (default 0.13) */
  flowRef?: number;
  /** exhaust manifold pressure (bar abs) above which the VTG opens to protect the engine (default 3.0) */
  pemLimitBar?: number;
}
