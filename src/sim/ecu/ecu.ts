import type { LiveTable } from '../maps/lookup';
import type { CycleReport } from '../engine/cylinder';

export interface EcuInputs {
  rpm: number;
  /** 0..100 % */
  pedal: number;
  coolantC: number;
  /** measured fresh air per cylinder per cycle (mg), like an air-mass meter */
  airMgPerCyl: number;
  /** intake manifold pressure, bar abs */
  mapBarAbs: number;
  egtC: number;
  fuelEnable: boolean;
  cranking: boolean;
  /** intake air temperature in the manifold (°C) */
  iatC: number;
  /** wideband lambda (cycle-averaged, 99 = no fuel) */
  lambda: number;
}

/** Which limiter defines the current fuel quantity. Petrol adds rev / overrun cut. */
export type FuelLimiter = 'none' | 'idle' | 'driver' | 'torque' | 'smoke' | 'governor' | 'cranking' | 'protect' | 'off' | 'rev' | 'overrun';

/**
 * What the engine simulation needs from an ECU (diesel EDC or petrol Motronic-like).
 * Fields that do not exist for a fuel type stay at a neutral value (e.g. pilot = 0 for petrol).
 * Timing: `soiBtdc` is the start of injection (diesel) or the spark advance (petrol), ° BTDC.
 */
export interface EngineEcu {
  readonly maps: { set(id: string, values: ArrayLike<number>): boolean; readonly byId: Map<string, LiveTable> };
  mgCommand: number;
  mgActual: number;
  durationDeg: number;
  soiBtdc: number;
  soiTrim: number;
  pilotSepDeg: number;
  boostTargetBar: number;
  boostLimitBar: number;
  vtgPilot: number;
  egr: number;
  limiter: FuelLimiter;
  governorActive: boolean;
  smokeLambdaMin: number;
  boostProtect: boolean;
  egtProtect: boolean;
  injectorLimit: boolean;
  injPressureBar: number;
  railTargetBar: number;
  registerCmd: number;
  eBoostCmd: number;
  reset(): void;
  glowTimeFor(coolantC: number): number;
  step(dt: number, inp: EcuInputs): void;
  /** called once per finished combustion cycle of a cylinder (knock detection) */
  onCycle?(cyl: number, r: CycleReport): void;
}
