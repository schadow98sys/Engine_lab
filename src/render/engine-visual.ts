import type { Object3D } from 'three';

/**
 * The only thing the dyno scene knows about the engine model.
 * Implemented by the procedural model (Phase 1) and by GlbEngineVisual
 * (real models later). Simulation and X-ray logic stay untouched when the
 * model is swapped.
 */
export interface EngineVisual {
  readonly object: Object3D;
  /** crank angle in degrees (0..720, cylinder 1 firing TDC = 0) */
  setCrankAngle(deg: number): void;
  /** turbo wheel spin (shown stroboscopically slowed) and VTG actuator rod (0 closed … 1 open) */
  setTurbo?(turboRpm: number, vtgOpen: number, dt: number): void;
  /** X-ray: outer parts translucent, moving internals visible */
  setXray(on: boolean): void;
  /**
   * Damage marking (Phase 3). load/stage are in the order of damageParts(def):
   * pistons, rods, bearing, turbo, gasket. t = time in s (for pulsing).
   */
  setDamage?(load: ArrayLike<number>, stage: ArrayLike<number>, t: number): void;
  /** world-space point where the dyno shaft attaches (flywheel centre) */
  readonly flywheelX: number;
  dispose(): void;
}

/**
 * GLB naming convention (see docs/GLB_MODELS.md). Units: metres, crank axis = X,
 * cylinders along +X starting with cylinder 1 at the timing-belt end (−X … +X order
 * as in the file), cylinders pointing +Y, crank axis at the origin.
 */
export const GLB_NODE_NAMES = {
  piston: (n: number) => `piston_${n}`,
  conrod: (n: number) => `conrod_${n}`,
  valveIn: (n: number, k = 1) => `valve_in_${n}_${k}`,
  valveEx: (n: number, k = 1) => `valve_ex_${n}_${k}`,
  crankshaft: 'crankshaft',
  camshaft: 'camshaft',
  /** every node whose name starts with this becomes translucent in X-ray */
  shellPrefix: 'shell_',
  flywheel: 'flywheel',
  /** optional: compressor wheel (rotates about X) and VTG actuator rod (moves along X) */
  turboWheel: 'turbo_wheel',
  vtgRod: 'vtg_rod',
  /** optional: cylinder head gasket (marked when damaged) */
  gasket: 'gasket',
  /** optional: empty node where crankcase blow-by smoke leaves the breather */
  smokeBreather: 'smoke_breather',
} as const;
