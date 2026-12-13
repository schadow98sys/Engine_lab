import type { EngineDefinition } from '../data/engines/types';

/**
 * Crank-train kinematics shared by every EngineVisual (procedural or GLB).
 * All lengths in metres, angles in degrees. Crank axis = X, cylinders point up (+Y).
 */
export class Kinematics {
  readonly def: EngineDefinition;
  readonly crankRadius: number;
  readonly conrod: number;
  readonly boreSpacing: number;
  readonly tdcOffsets: number[];
  readonly maxValveLift = 0.0095;

  constructor(def: EngineDefinition) {
    this.def = def;
    this.crankRadius = def.stroke / 2;
    this.conrod = def.conrod;
    this.boreSpacing = def.bore + 0.0085;
    const spacing = 720 / def.cylinders;
    this.tdcOffsets = [];
    for (let c = 1; c <= def.cylinders; c++) this.tdcOffsets.push(def.firingOrder.indexOf(c) * spacing);
  }

  /** x position of cylinder i (0-based), centred around the origin */
  cylX(i: number): number {
    return (i - (this.def.cylinders - 1) / 2) * this.boreSpacing;
  }

  localPhi(crankDeg: number, i: number): number {
    let f = (crankDeg - this.tdcOffsets[i]) % 720;
    if (f < 0) f += 720;
    return f;
  }

  /** crank pin (y, z) for cylinder i; the crank throw rotates with the crankshaft */
  pin(crankDeg: number, i: number, out: { y: number; z: number }): void {
    const a = (this.localPhi(crankDeg, i) * Math.PI) / 180;
    out.y = this.crankRadius * Math.cos(a);
    out.z = this.crankRadius * Math.sin(a);
  }

  /** piston pin height above crank axis */
  pistonPinY(crankDeg: number, i: number): number {
    const a = (this.localPhi(crankDeg, i) * Math.PI) / 180;
    const r = this.crankRadius;
    const s = Math.sin(a);
    return r * Math.cos(a) + Math.sqrt(this.conrod * this.conrod - r * r * s * s);
  }

  /** valve lift (m) for intake or exhaust valve of cylinder i */
  valveLift(crankDeg: number, i: number, kind: 'in' | 'ex'): number {
    const phi = this.localPhi(crankDeg, i);
    const vt = this.def.valveTiming;
    const open = kind === 'ex' ? vt.evo : vt.ivo;
    const close = kind === 'ex' ? vt.evc : vt.ivc;
    let d = phi - open;
    if (d < 0) d += 720;
    const dur = close - open;
    if (d > dur) return 0;
    const s = Math.sin((Math.PI * d) / dur);
    return this.maxValveLift * s * s;
  }
}
