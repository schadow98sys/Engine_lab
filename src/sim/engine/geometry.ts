import type { EngineDefinition } from '../../data/engines/types';
import { DEG } from '../constants';

/** Slider-crank kinematics for one cylinder. Angles in degrees, 0 = TDC. */
export class CrankGeometry {
  readonly pistonArea: number;
  readonly displacement: number; // per cylinder, m³
  readonly clearance: number; // m³
  readonly crankRadius: number;
  readonly conrod: number;
  readonly bore: number;
  readonly stroke: number;

  constructor(def: EngineDefinition) {
    this.bore = def.bore;
    this.stroke = def.stroke;
    this.pistonArea = (Math.PI * def.bore * def.bore) / 4;
    this.displacement = this.pistonArea * def.stroke;
    this.clearance = this.displacement / (def.compressionRatio - 1);
    this.crankRadius = def.stroke / 2;
    this.conrod = def.conrod;
  }

  /** piston distance from TDC (m) */
  pistonPos(phiDeg: number): number {
    const a = this.crankRadius;
    const l = this.conrod;
    const p = phiDeg * DEG;
    const s = Math.sin(p);
    return a + l - (a * Math.cos(p) + Math.sqrt(l * l - a * a * s * s));
  }

  volume(phiDeg: number): number {
    return this.clearance + this.pistonArea * this.pistonPos(phiDeg);
  }

  /** dx/dphi in m per rad = effective lever arm for gas torque */
  leverArm(phiDeg: number): number {
    const a = this.crankRadius;
    const l = this.conrod;
    const p = phiDeg * DEG;
    const s = Math.sin(p);
    const c = Math.cos(p);
    return a * s * (1 + (a * c) / Math.sqrt(l * l - a * a * s * s));
  }

  /** combustion chamber surface for heat transfer (m²) */
  wallArea(phiDeg: number): number {
    return 2 * this.pistonArea + Math.PI * this.bore * this.pistonPos(phiDeg) + 0.002;
  }
}
