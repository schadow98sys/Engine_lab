import * as THREE from 'three';
import type { EngineDefinition } from '../data/engines/types';
import { GLB_NODE_NAMES, type EngineVisual } from './engine-visual';
import { Kinematics } from './kinematics';

interface Moving {
  node: THREE.Object3D;
  restY: number;
}

/**
 * Animates any scene graph that follows the GLB naming convention.
 * Used by the procedural model and by GLB models alike.
 * The graph must be in rest pose with the crank at 0° (cylinder 1 at firing TDC).
 */
export class RiggedEngineVisual implements EngineVisual {
  readonly object: THREE.Object3D;
  readonly flywheelX: number;
  private readonly kin: Kinematics;
  private readonly pistons: (Moving | null)[] = [];
  private readonly rods: (Moving | null)[] = [];
  private readonly valvesIn: Moving[][] = [];
  private readonly valvesEx: Moving[][] = [];
  private readonly crank: THREE.Object3D | null;
  private readonly cam: THREE.Object3D | null;
  private readonly flywheel: THREE.Object3D | null;
  private readonly turboWheel: THREE.Object3D | null;
  private readonly vtgRod: Moving | null;
  private wheelAngle = 0;
  private vtgRodX = 0;
  private readonly shellMats: { mat: THREE.Material & { opacity: number }; opacity: number; transparent: boolean; depthWrite: boolean }[] = [];
  private readonly internals: THREE.Object3D[] = [];
  /** dense instanced shell detail (fins, bolts, ribs) – hidden in X-ray, stacked transparency turns white */
  private readonly shellDetail: THREE.Object3D[] = [];
  private readonly pin0: number[] = [];
  private readonly tmp = { y: 0, z: 0 };
  private xray = false;
  private xrayApplied: boolean | null = null;

  constructor(root: THREE.Object3D, def: EngineDefinition) {
    this.object = root;
    this.kin = new Kinematics(def);
    const N = GLB_NODE_NAMES;
    const find = (name: string) => root.getObjectByName(name) ?? null;
    const mv = (o: THREE.Object3D | null): Moving | null => (o ? { node: o, restY: o.position.y } : null);
    for (let n = 1; n <= def.cylinders; n++) {
      this.pistons.push(mv(find(N.piston(n))));
      this.rods.push(mv(find(N.conrod(n))));
      const vin: Moving[] = [];
      const vex: Moving[] = [];
      for (let k = 1; k <= 4; k++) {
        const a = mv(find(N.valveIn(n, k)));
        if (a) vin.push(a);
        const b = mv(find(N.valveEx(n, k)));
        if (b) vex.push(b);
      }
      this.valvesIn.push(vin);
      this.valvesEx.push(vex);
      this.pin0.push(this.kin.pistonPinY(0, n - 1));
    }
    this.crank = find(N.crankshaft);
    this.cam = find(N.camshaft);
    const fw = find(N.flywheel);
    this.flywheel = fw;
    this.turboWheel = find(N.turboWheel);
    const rod = find(N.vtgRod);
    this.vtgRod = rod ? { node: rod, restY: rod.position.x } : null;
    this.flywheelX = fw ? fw.getWorldPosition(new THREE.Vector3()).x : -0.3;

    // collect shell materials (cloned so the GLB's shared materials are not affected elsewhere)
    root.traverse((o) => {
      let shell = false;
      for (let p: THREE.Object3D | null = o; p; p = p.parent) {
        if (p.name.startsWith(N.shellPrefix)) {
          shell = true;
          break;
        }
      }
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (shell) {
        if ((mesh as unknown as THREE.InstancedMesh).isInstancedMesh) this.shellDetail.push(mesh);
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const cloned = mats.map((m) => m.clone() as THREE.Material & { opacity: number });
        mesh.material = Array.isArray(mesh.material) ? cloned : cloned[0];
        for (const m of cloned) this.shellMats.push({ mat: m, opacity: m.opacity, transparent: m.transparent, depthWrite: m.depthWrite });
      }
    });
    for (const list of [this.pistons, this.rods]) for (const m of list) if (m) this.internals.push(m.node);
    for (const list of [...this.valvesIn, ...this.valvesEx]) for (const m of list) this.internals.push(m.node);
    if (this.crank) this.internals.push(this.crank);
    if (this.cam) this.internals.push(this.cam);
    this.setXray(false);
  }

  setCrankAngle(deg: number): void {
    const k = this.kin;
    const rad = (deg * Math.PI) / 180;
    if (this.crank) this.crank.rotation.x = rad;
    if (this.cam) this.cam.rotation.x = rad / 2;
    if (this.flywheel) this.flywheel.rotation.x = rad;
    if (!this.xray) return; // internals are hidden behind the shell anyway
    for (let i = 0; i < this.pistons.length; i++) {
      const pinY = k.pistonPinY(deg, i);
      const dy = pinY - this.pin0[i];
      const p = this.pistons[i];
      if (p) p.node.position.y = p.restY + dy;
      const r = this.rods[i];
      if (r) {
        r.node.position.y = r.restY + dy;
        k.pin(deg, i, this.tmp);
        const dyr = this.tmp.y - pinY;
        r.node.rotation.x = Math.atan2(-this.tmp.z, -dyr);
      }
      const li = k.valveLift(deg, i, 'in');
      for (const v of this.valvesIn[i]) v.node.position.y = v.restY - li;
      const le = k.valveLift(deg, i, 'ex');
      for (const v of this.valvesEx[i]) v.node.position.y = v.restY - le;
    }
  }

  setTurbo(turboRpm: number, vtgOpen: number, dt: number): void {
    if (this.turboWheel) {
      // real speed (up to 200 000 rpm) would alias; show a calm, monotonic spin instead
      const revPerS = Math.min(6, turboRpm / 25000);
      this.wheelAngle = (this.wheelAngle + revPerS * Math.PI * 2 * dt) % (Math.PI * 2);
      this.turboWheel.rotation.x = this.wheelAngle;
    }
    if (this.vtgRod) {
      this.vtgRodX += ((vtgOpen - 0.5) * 0.014 - this.vtgRodX) * Math.min(1, dt / 0.1);
      this.vtgRod.node.position.x = this.vtgRod.restY + this.vtgRodX;
    }
  }

  setXray(on: boolean): void {
    this.xray = on;
    if (this.xrayApplied === on) return;
    this.xrayApplied = on;
    for (const s of this.shellMats) {
      s.mat.transparent = on ? true : s.transparent;
      s.mat.opacity = on ? 0.13 : s.opacity;
      s.mat.depthWrite = on ? false : s.depthWrite;
      s.mat.needsUpdate = true;
    }
    for (const o of this.internals) {
      if (o !== this.crank) o.visible = on;
    }
    for (const o of this.shellDetail) o.visible = !on;
  }

  dispose(): void {
    this.object.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.geometry.dispose();
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const x of mats) x.dispose();
      }
    });
  }
}
