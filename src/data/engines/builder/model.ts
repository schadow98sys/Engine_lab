import type { TurboSpec } from '../types';
import { displacementL, pistonSpeed, type BuildSpec } from './spec';

/**
 * Engineering models of the Builder: charge exchange (VE), turbo kit, strength of the internals.
 * Simple, documented formulas – calibrated so the presets rebuilt in the Builder land near their
 * hand-made data (tests/unit/builder.test.ts). Sources: Taylor (Mach index), Heywood (ram tuning,
 * inertia forces), typical production values for the rest.
 */

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const SPEED_OF_SOUND = 343;

/** valve events (crank degrees relative to firing TDC, as EngineDefinition.valveTiming) */
export function valveTiming(spec: BuildSpec): { ivo: number; ivc: number; evo: number; evc: number } {
  const i = spec.head.intake;
  const e = spec.head.exhaust;
  return {
    ivo: Math.round(360 + i.centerDeg - i.durationDeg / 2),
    ivc: Math.round(360 + i.centerDeg + i.durationDeg / 2),
    evo: Math.round(360 - e.centerDeg - e.durationDeg / 2),
    evc: Math.round(360 - e.centerDeg + e.durationDeg / 2),
  };
}

/** number of intake / exhaust valves per cylinder */
export function valveCount(valves: 2 | 3 | 4 | 5): { inN: number; exN: number } {
  return valves === 2 ? { inN: 1, exN: 1 } : valves === 3 ? { inN: 2, exN: 1 } : valves === 4 ? { inN: 2, exN: 2 } : { inN: 3, exN: 2 };
}

/** Taylor's Mach index of the intake valves at a mean piston speed (m/s) */
export function machIndex(spec: BuildSpec, sp: number): number {
  const { inN } = valveCount(spec.head.valves);
  const d = spec.head.intakeValveMm;
  const lOverD = spec.head.intake.liftMm / d;
  const ci = 0.36 * Math.sqrt(Math.min(1, lOverD / 0.28));
  return ((spec.boreMm * spec.boreMm) / (inN * d * d)) * (sp / (ci * SPEED_OF_SOUND));
}

/** IVC after BDC (°) */
export const ivcAbdc = (spec: BuildSpec): number => valveTiming(spec).ivc - 540;
/** valve overlap around gas-exchange TDC (°) */
export const overlapDeg = (spec: BuildSpec): number => Math.max(0, valveTiming(spec).evc - valveTiming(spec).ivo);

/**
 * Volumetric efficiency at 1 bar manifold pressure over rpm.
 *  - cam: the IVC timing sets the piston speed of best filling; early → torque low down,
 *    late → power up top, VVT flattens both flanks
 *  - valves: above Mach index ~0.45 the flow chokes (Taylor)
 *  - intake runner: quarter-wave ram tuning gives a hump around its tuned speed
 */
export function veAt(spec: BuildSpec, rpm: number): number {
  const sp = pistonSpeed(spec.strokeMm, rpm);
  const phi = ivcAbdc(spec);
  const spPeak = 2 + 0.22 * phi;
  // VVT (intake phaser) mainly helps the low end
  const kLow = (0.08 + 0.004 * phi) * (spec.head.vvt ? 0.85 : 1);
  // short cams fall off early; diesel swirl ports are designed for the low speed range and their
  // fall-off is flatter (calibrated against the preset VE curves)
  const kHigh = (0.13 + 0.006 * Math.max(0, 250 - spec.head.intake.durationDeg)) * (spec.fuel === 'diesel' ? 0.3 : 1) * (spec.head.vvt ? 0.9 : 1);
  const lo = clamp01((spPeak - sp) / spPeak);
  const hi = Math.max(0, (sp - spPeak) / spPeak);
  const cam = 1 - kLow * lo * lo - kHigh * hi * hi;
  const z = machIndex(spec, sp);
  const flow = z <= 0.42 ? 1 : 1 / (1 + 1.6 * (z - 0.42) ** 2);
  // ram tuning: tuned speed ~ 1.75e6 / runner length (mm), a hump of a few % around it
  const tuneRpm = 1.75e6 / Math.max(120, spec.intake.runnerMm);
  const x = (rpm - tuneRpm) / (0.4 * tuneRpm);
  const ram = 1 + 0.03 * Math.exp(-x * x) - 0.01;
  // exhaust runners: small scavenging hump
  const exRpm = 2.6e6 / Math.max(150, spec.exhaust.runnerMm);
  const xe = (rpm - exRpm) / (0.5 * exRpm);
  const scav = 1 + 0.02 * Math.exp(-xe * xe) - 0.007;
  const peak = spec.fuel === 'diesel' ? 0.965 : spec.injection.system === 'petrol-direct' ? 0.925 : 0.915;
  // small exhaust pipe for the flow → back pressure → residual gas
  const flowNeed = displacementL(spec) * (spec.charge.type === 'na' ? 1 : 1 + spec.charge.boostBar);
  const pipeArea = spec.exhaust.pipeMm * spec.exhaust.pipeMm * (spec.layout === 'V' ? 2 : 1);
  const choke = 1 - 0.04 * clamp01((flowNeed * 1150 - pipeArea) / 2500) * clamp01(rpm / 6000);
  return Math.max(0.35, peak * cam * flow * ram * scav * choke);
}

// ------------------------------------------------------------------ turbo kit

export const TURBO_MIN_MM = 36;
export const TURBO_MAX_MM = 76;
export const TURBINE_AR: Record<'S' | 'M' | 'L', number> = { S: 0.8, M: 1.0, L: 1.25 };

/** what one turbo of that size can feed (kW of engine power, roughly) – for the builder text */
export const turboPowerKw = (mm: number): number => 105 * (mm / 50) ** 2;

/**
 * A turbo from the kit: everything scales from a ~50 mm compressor wheel (2.0 TDI / 2.0 TFSI class).
 * Tip speed stays the same → shaft speed ∝ 1/D; flow ∝ D²; inertia ∝ D^4.5; turbine area ∝ D² · A/R.
 */
export function kitTurbo(mm: number, turbine: 'S' | 'M' | 'L', wastegate: boolean, intercooler: BuildSpec['charge']['intercooler']): TurboSpec {
  const k = mm / 50;
  const ar = TURBINE_AR[turbine];
  const refRpm = Math.round(170000 / k / 1000) * 1000;
  const turbo: TurboSpec = {
    inertia: 2.6e-5 * Math.pow(k, 4.5),
    maxRpm: Math.round((refRpm * 1.27) / 1000) * 1000,
    prCoeff: 1.6,
    refRpm,
    compressorEff: 0.72,
    turbineEffPeak: wastegate ? 0.66 : 0.69,
    areaClosed: (wastegate ? 2.6e-4 : 1.15e-4) * k * k * ar,
    areaOpen: (wastegate ? 8.2e-4 : 9.0e-4) * k * k * ar,
    friction: 2.2e-6 * k * k * k,
    compressorBlades: mm < 44 ? 6 : mm < 60 ? 7 : 8,
    intercoolerEff: intercooler === 'large' ? 0.75 : intercooler === 'small' ? 0.62 : 0,
    vtgKp: wastegate ? 0.8 : 0.6,
    vtgKi: wastegate ? 0.8 : 0.5,
    flowRef: 0.17 * k * k,
    pemLimitBar: 3.1,
  };
  if (wastegate) turbo.wastegate = true;
  return turbo;
}

// ------------------------------------------------------------------ internals

/** reciprocating mass per cylinder (kg): piston + pin + rings + small end */
export function recipMassKg(spec: BuildSpec): number {
  const base = 0.55 * (spec.boreMm / 82.5) ** 3 * (spec.fuel === 'diesel' ? 1.35 : 1);
  return base * (spec.internals.pistons === 'forged' ? 0.9 : 1) * (spec.internals.rods === 'forged' ? 0.95 : 1);
}

const ROD_FACTOR = { stock: 1, reinforced: 1.2, forged: 1.45 } as const;

/** strength limits from the parts (bar = peak cylinder pressure; rpm = speed limits) */
export function strength(spec: BuildSpec): {
  rodFatigueBar: number; rodBendBar: number; rodBreakBentBar: number; gasketBar: number; gasketBoostAbs: number;
  pistonOnsetC: number; knockRate: number; rodMaxRpm: number; valveFloatRpm: number; crankMaxRpm: number;
} {
  const area = (Math.PI / 4) * (spec.boreMm / 1000) ** 2;
  const diesel = spec.fuel === 'diesel';
  // production conrods: petrol ~70 kN, diesel ~105 kN of gas force before fatigue
  // diesel design era (proxy: the injection system): piezo common-rail blocks are built for
  // ~10 % more peak pressure (steel pistons/heavier gaskets) than PD/VP44-era blocks
  const era = !diesel ? 1 : spec.injection.system === 'common-rail-piezo' ? 1.1 : spec.injection.system === 'common-rail-solenoid' ? 1.03 : 1;
  const rodKn = (diesel ? 105 : 70) * ROD_FACTOR[spec.internals.rods] * era;
  const rodFatigueBar = Math.round((rodKn * 1000) / area / 1e5);
  const gasketRef = diesel ? 205 * (81 / spec.boreMm) * era : 140 * (82.5 / spec.boreMm);
  const gasketBar = Math.round(gasketRef * (spec.internals.gasket === 'mls' ? 1.2 : 1));
  const gasketBoostAbs = Math.round(((diesel ? 2.9 : 2.7) + (spec.internals.gasket === 'mls' ? 0.6 : 0)) * 10) / 10;
  // inertia force F = m · r · ω² · (1 + λ): production rods ~20 kN in tension
  const r = spec.strokeMm / 2000;
  const lam = spec.strokeMm / 2 / spec.conrodMm;
  const fMax = 20000 * ROD_FACTOR[spec.internals.rods];
  const omega = Math.sqrt(fMax / (recipMassKg(spec) * r * (1 + lam)));
  const rodMaxRpm = Math.round(((omega * 30) / Math.PI) / 50) * 50;
  // crankshaft: torsional vibration / bearing speed – limit by piston speed
  const crankSp = spec.internals.crankshaft === 'forged' ? 27 : 24;
  const crankMaxRpm = Math.round((crankSp * 60000) / (2 * spec.strokeMm) / 50) * 50;
  // valve float: heavier valves (bigger, two-valve heads) and more lift float earlier
  const { inN } = valveCount(spec.head.valves);
  const valveMassF = (spec.head.intakeValveMm / 30) ** 1.5 * (inN === 1 ? 1.15 : inN === 3 ? 0.9 : 1);
  const camF = Math.sqrt(9 / spec.head.intake.liftMm) * Math.sqrt(spec.head.intake.durationDeg / 240);
  const valveFloatRpm = Math.round((9400 * camF / Math.sqrt(valveMassF) * (spec.internals.springs === 'stiff' ? 1.15 : 1)) / 50) * 50;
  return {
    rodFatigueBar,
    rodBendBar: Math.round(rodFatigueBar * 1.25),
    rodBreakBentBar: Math.round(rodFatigueBar * 1.08),
    gasketBar,
    gasketBoostAbs,
    pistonOnsetC: spec.internals.pistons === 'forged' ? 400 : 370,
    knockRate: spec.internals.pistons === 'forged' ? 0.45 : 0.9,
    rodMaxRpm: Math.min(rodMaxRpm, crankMaxRpm),
    valveFloatRpm,
    crankMaxRpm,
  };
}

/** knock resistance of the combustion chamber (multiplies the autoignition delay) */
export function knockFactor(spec: BuildSpec): number {
  const byValves = { 2: 2.3, 3: 2.6, 4: 3.2, 5: 2.6 }[spec.head.valves];
  const di = spec.injection.system === 'petrol-direct' ? 0.4 : 0;
  return Math.round((byValves + di) * Math.pow(82.5 / spec.boreMm, 1.5) * 100) / 100;
}
