import * as THREE from 'three';
import type { DrivetrainSpec } from '../data/engines/types';
import { mergeStatic } from './model/merge';
import { cylX, instanced, lathe, mesh, rbox, type V3 } from './model/geom';

/** wheel axle line: behind the engine (−Z, intake side) at crank height, like a transverse FWD car */
const AXLE_Z = -0.27;
const LEFT_X = -1.02;
const RIGHT_X = 0.58;

interface Glow {
  mats: THREE.MeshStandardMaterial[];
  applied: number;
}

/**
 * Roller-dyno drivetrain (Phase 3b): 5-speed gearbox flanged to the bell housing, differential,
 * two drive shafts with CV boots, wheels (195/65 R15) standing on rollers sunk into the floor.
 * No car body (Florian: Antriebsstrang ohne Karosserie). Rotations come from the simulated wheel
 * speed; gearbox and clutch housing glow like the engine parts when they take damage.
 */
export class RollerRig {
  readonly object = new THREE.Group();
  private readonly spinning: THREE.Object3D[] = [];
  private readonly rollers: THREE.Object3D[] = [];
  private wheelAngle = 0;
  private rollerAngle = 0;
  private readonly rollerRatio: number;
  private readonly glow: Glow[] = [];

  constructor(spec: DrivetrainSpec, floorY: number) {
    const rw = spec.tyreRadius;
    const rr = spec.rollerDiameter / 2;
    this.rollerRatio = rw / rr;
    // roller top sits 0.1 m above the floor, the tyre stands on it → axle at crank height
    const rollerTop = floorY + 0.1;
    const axleY = rollerTop + rw;

    const alu = new THREE.MeshStandardMaterial({ color: 0x9aa0a8, metalness: 0.75, roughness: 0.42 });
    const caseMat = new THREE.MeshStandardMaterial({ color: 0x8c9096, metalness: 0.6, roughness: 0.55 });
    const bellMat = new THREE.MeshStandardMaterial({ color: 0x8c9096, metalness: 0.6, roughness: 0.55 });
    const steel = new THREE.MeshStandardMaterial({ color: 0xc5cad1, metalness: 1, roughness: 0.3 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1a1d22, metalness: 0.6, roughness: 0.5 });
    const rubber = new THREE.MeshStandardMaterial({ color: 0x141518, roughness: 0.92, metalness: 0 });
    const boot = new THREE.MeshStandardMaterial({ color: 0x0f1012, roughness: 0.7 });
    const rollerMat = new THREE.MeshStandardMaterial({ color: 0x6f757c, metalness: 0.85, roughness: 0.35 });
    const plate = new THREE.MeshStandardMaterial({ color: 0x2a2e34, metalness: 0.7, roughness: 0.6 });
    const yellow = new THREE.MeshStandardMaterial({ color: 0xd9b02c, roughness: 0.55, metalness: 0.05 });

    const statics = new THREE.Group();
    // --- clutch bell (continues the engine's bell flange at x ≈ −0.28) ---
    const bell = new THREE.Group();
    bell.name = 'clutch';
    const bp = lathe([[0.2, 0], [0.205, 0.01], [0.19, 0.05], [0.16, 0.09], [0.13, 0.1], [0, 0.1]], 40);
    bp.rotateZ(Math.PI / 2);
    bell.add(mesh(bp, bellMat, [-0.285, 0, 0]));
    // --- gearbox case + differential ---
    const box = new THREE.Group();
    box.name = 'gearbox';
    box.add(mesh(rbox(0.3, 0.24, 0.22, 0.05, 4), caseMat, [-0.53, -0.01, -0.06]));
    box.add(mesh(rbox(0.22, 0.2, 0.18, 0.05, 4), caseMat, [-0.5, -0.03, -0.2]));
    box.add(mesh(cylX(0.1, 0.24, 36), caseMat, [-0.52, axleY, AXLE_Z]));
    box.add(mesh(rbox(0.06, 0.08, 0.1, 0.02, 2), caseMat, [-0.72, 0.03, -0.05])); // end cover
    // ribs
    box.add(instanced(rbox(0.012, 0.22, 0.2, 0.004, 1), caseMat, [-0.45, -0.53, -0.61].map((x) => ({ p: [x, -0.01, -0.06] as V3 }))));
    // shift linkage
    box.add(mesh(cylX(0.012, 0.12, 12), steel, [-0.6, 0.13, 0.0]));
    box.add(mesh(rbox(0.03, 0.06, 0.03, 0.008, 2), dark, [-0.66, 0.12, 0.0]));
    statics.add(bell, box);
    // bolts around the bell flange
    statics.add(instanced(cylX(0.006, 0.014, 6), steel, Array.from({ length: 10 }, (_, i) => {
      const a = (i / 10) * Math.PI * 2;
      return { p: [-0.292, Math.cos(a) * 0.197, Math.sin(a) * 0.197] as V3 };
    })));

    // --- roller pits (rollers sunk into the floor, top 0.1 m above) ---
    for (const x of [LEFT_X, RIGHT_X]) {
      const len = 0.62;
      for (const dz of [-1, 1]) statics.add(mesh(rbox(len + 0.12, 0.03, 0.06, 0.008, 2), plate, [x, floorY + 0.012, AXLE_Z + dz * (rr + 0.05)]));
      for (const dx of [-1, 1]) statics.add(mesh(rbox(0.06, 0.03, 2 * rr + 0.16, 0.008, 2), plate, [x + dx * (len / 2 + 0.03), floorY + 0.012, AXLE_Z]));
      // bearing blocks
      for (const dx of [-1, 1]) statics.add(mesh(rbox(0.05, 0.12, 0.12, 0.01, 2), dark, [x + dx * (len / 2 + 0.03), floorY + 0.06, AXLE_Z]));
      // yellow safety edge
      statics.add(mesh(rbox(len + 0.2, 0.004, 0.02, 0.002, 1), yellow, [x, floorY + 0.03, AXLE_Z + rr + 0.09]));
    }
    mergeStatic(statics, (o) => o === bell || o === box);
    this.object.add(statics);

    // --- rotating: wheels + drive shafts (one group per side, spinning about X) ---
    const wheel = (x: number, side: number): THREE.Group => {
      const g = new THREE.Group();
      g.position.set(x, axleY, AXLE_Z);
      const w = 0.195;
      const tyre = lathe([[0.19, -w / 2], [0.27, -w / 2 - 0.004], [0.298, -w / 2 + 0.006], [rw, -w / 2 + 0.03], [rw, w / 2 - 0.03], [0.298, w / 2 - 0.006], [0.27, w / 2 + 0.004], [0.19, w / 2]], 64);
      tyre.rotateZ(Math.PI / 2);
      g.add(mesh(tyre, rubber));
      // tread grooves (instanced thin rings) so the spin is visible
      const grooveGeo = new THREE.TorusGeometry(rw + 0.0005, 0.004, 4, 64);
      grooveGeo.rotateY(Math.PI / 2);
      g.add(instanced(grooveGeo, dark, [-0.05, 0, 0.05].map((dx) => ({ p: [dx, 0, 0] as V3 }))));
      // rim: barrel + 5 spokes + hub
      g.add(mesh(cylX(0.19, w - 0.01, 40, 0.19, true), alu));
      const face = side * (w / 2 - 0.03);
      g.add(mesh(cylX(0.05, 0.04, 24), alu, [face, 0, 0]));
      // brake disc behind the spokes (gives the rim depth)
      g.add(mesh(cylX(0.14, 0.022, 40), steel, [face - side * 0.07, 0, 0]));
      g.add(mesh(cylX(0.06, 0.05, 24), dark, [face - side * 0.07, 0, 0]));
      g.add(instanced(rbox(0.025, 0.15, 0.04, 0.01, 2), alu, Array.from({ length: 5 }, (_, i) => {
        const a = (i / 5) * Math.PI * 2;
        return { p: [face, Math.cos(a) * 0.105, Math.sin(a) * 0.105] as V3, r: [a, 0, 0] as V3 };
      })));
      g.add(instanced(cylX(0.007, 0.02, 6), steel, Array.from({ length: 5 }, (_, i) => {
        const a = (i / 5) * Math.PI * 2 + 0.6;
        return { p: [face + side * 0.02, Math.cos(a) * 0.035, Math.sin(a) * 0.035] as V3 };
      })));
      return g;
    };
    const shaft = (x0: number, x1: number): THREE.Group => {
      const g = new THREE.Group();
      g.position.set((x0 + x1) / 2, axleY, AXLE_Z);
      const len = Math.abs(x1 - x0);
      g.add(mesh(cylX(0.014, len - 0.14, 16), steel));
      for (const s of [-1, 1]) {
        // CV joint housing + boot
        g.add(mesh(cylX(0.045, 0.06, 24), dark, [s * (len / 2 - 0.035), 0, 0]));
        g.add(mesh(cylX(0.04, 0.09, 20, 0.016), boot, [s * (len / 2 - 0.11), 0, 0]).rotateY(s < 0 ? Math.PI : 0));
      }
      return g;
    };
    const parts = [wheel(LEFT_X, -1), wheel(RIGHT_X, 1), shaft(LEFT_X + 0.1, -0.64), shaft(-0.4, RIGHT_X - 0.1)];
    for (const p of parts) {
      this.object.add(p);
      this.spinning.push(p);
    }

    // --- rollers (knurled drum) ---
    for (const x of [LEFT_X, RIGHT_X]) {
      const r = new THREE.Group();
      r.position.set(x, rollerTop - rr, AXLE_Z);
      r.add(mesh(cylX(rr, 0.6, 64), rollerMat));
      r.add(instanced(rbox(0.6, 0.006, 0.01, 0.002, 1), dark, Array.from({ length: 16 }, (_, i) => {
        const a = (i / 16) * Math.PI * 2;
        return { p: [0, Math.cos(a) * rr, Math.sin(a) * rr] as V3, r: [a, 0, 0] as V3 };
      })));
      this.object.add(r);
      this.rollers.push(r);
    }

    for (const n of ['gearbox', 'clutch']) {
      const mats: THREE.MeshStandardMaterial[] = [];
      const seen = new Set<THREE.Material>();
      this.object.getObjectByName(n)?.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && !Array.isArray(m.material) && !seen.has(m.material)) {
          seen.add(m.material);
          mats.push(m.material as THREE.MeshStandardMaterial);
        }
      });
      this.glow.push({ mats, applied: 0 });
    }
  }

  /** advance wheel/roller angles from the simulated wheel speed (rad/s) */
  update(dt: number, wheelOmega: number): void {
    this.wheelAngle = (this.wheelAngle + wheelOmega * dt) % (Math.PI * 2);
    this.rollerAngle = (this.rollerAngle - wheelOmega * this.rollerRatio * dt) % (Math.PI * 2);
    for (const o of this.spinning) o.rotation.x = -this.wheelAngle;
    for (const o of this.rollers) o.rotation.x = -this.rollerAngle;
  }

  /** gearbox (0) / clutch (1): amber from 50 % load, orange damaged, pulsing red broken */
  setDamage(i: 0 | 1, load: number, stage: number, t: number): void {
    const gl = this.glow[i];
    let lvl = 0;
    let g = 0;
    if (stage >= 2) {
      lvl = 1.1 + 0.5 * Math.sin(t * 9);
      g = 0.06;
    } else if (stage >= 1) {
      lvl = 0.75 + 0.25 * Math.sin(t * 5);
      g = 0.32;
    } else if (load >= 0.5) {
      lvl = (0.25 + (load - 0.5) * 1.1) * (0.8 + 0.2 * Math.sin(t * 3.5));
      g = 0.62;
    }
    if (lvl === 0 && gl.applied === 0) return;
    gl.applied = lvl;
    for (const m of gl.mats) {
      m.emissive.setRGB(lvl ? 1 : 0, g, lvl ? g * 0.3 : 0);
      m.emissiveIntensity = lvl;
    }
  }
}
