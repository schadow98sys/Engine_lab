import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { EngineDefinition } from '../data/engines/types';
import type { EngineVisual } from './engine-visual';
import { buildProceduralEngine } from './procedural-engine';
import { RiggedEngineVisual } from './rig';

const VIEWS: { pos: [number, number, number]; target: [number, number, number] }[] = [
  { pos: [1.3, 0.85, 1.75], target: [-0.38, 0.02, 0.0] },
  { pos: [-0.3, 0.35, 2.05], target: [-0.35, 0.05, 0] },
  { pos: [0.9, 1.75, 0.75], target: [-0.25, 0.0, 0] },
];

function contactShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  grd.addColorStop(0, 'rgba(0,0,0,0.75)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

/**
 * Dyno cell: floor with markings, eddy-current absorber, shaft and the engine.
 * Rendering only happens while the dyno screen is visible.
 */
export class DynoScene {
  readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private engine: EngineVisual;
  private readonly shaft: THREE.Object3D;
  private leftInset = 0;
  private width = 1;
  private height = 1;
  private viewTween = 0;
  private readonly tweenFrom = { pos: new THREE.Vector3(), target: new THREE.Vector3() };
  private readonly tweenTo = { pos: new THREE.Vector3(), target: new THREE.Vector3() };

  constructor(def: EngineDefinition) {
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    this.renderer = renderer;
    this.canvas = renderer.domElement;
    this.scene.background = new THREE.Color(0x0b0d11);
    this.scene.fog = new THREE.Fog(0x0b0d11, 3.5, 9);
    const pmrem = new THREE.PMREMGenerator(renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(34, 1, 0.05, 30);
    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.6;
    this.controls.maxDistance = 4.5;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.enablePan = false;
    this.setView(0, true);

    // lights
    const key = new THREE.DirectionalLight(0xfff1e0, 2.2);
    key.position.set(1.5, 2.5, 1.8);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x9ec4ff, 1.0);
    rim.position.set(-2, 1.2, -1.5);
    this.scene.add(rim);
    this.scene.add(new THREE.HemisphereLight(0x8a9bb0, 0x101216, 0.5));

    this.buildRoom();
    this.shaft = this.buildDyno();
    this.engine = new RiggedEngineVisual(buildProceduralEngine(def), def);
    this.scene.add(this.engine.object);
  }

  /** swap in another EngineVisual (e.g. a loaded GLB) */
  setEngine(v: EngineVisual): void {
    this.scene.remove(this.engine.object);
    this.engine.dispose();
    this.engine = v;
    this.scene.add(v.object);
  }

  get visual(): EngineVisual {
    return this.engine;
  }

  private buildRoom(): void {
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), new THREE.MeshStandardMaterial({ color: 0x17191d, roughness: 0.85, metalness: 0.1 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.42;
    this.scene.add(floor);
    const lineMat = new THREE.MeshStandardMaterial({ color: 0xd9b02c, roughness: 0.6, emissive: 0x3a2c06 });
    for (const [x, z, w, d, rot] of [
      [0.1, 0.75, 4.5, 0.05, 0.42],
      [-0.6, -0.9, 4.5, 0.05, 0.42],
      [1.8, 0.2, 0.05, 2.6, 0.42],
    ] as const) {
      const l = new THREE.Mesh(new THREE.PlaneGeometry(w, d), lineMat);
      l.rotation.x = -Math.PI / 2;
      l.rotation.z = rot;
      l.position.set(x, -0.419, z);
      this.scene.add(l);
    }
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.0), new THREE.MeshBasicMaterial({ map: contactShadowTexture(), transparent: true, depthWrite: false }));
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.set(-0.25, -0.418, 0.02);
    this.scene.add(shadow);
    // back wall panels
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(14, 4), new THREE.MeshStandardMaterial({ color: 0x121419, roughness: 0.9 }));
    wall.position.set(0, 1.5, -2.6);
    this.scene.add(wall);
    // engine stand
    const standMat = new THREE.MeshStandardMaterial({ color: 0x2a2e35, metalness: 0.6, roughness: 0.5 });
    for (const x of [-0.18, 0.18]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.36, 0.42), standMat);
      leg.position.set(x, -0.25, 0);
      this.scene.add(leg);
    }
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.04, 0.5), standMat);
    base.position.set(-0.45, -0.4, 0);
    this.scene.add(base);
  }

  /** eddy-current absorber with cooling fins + shaft; returns the rotating shaft */
  private buildDyno(): THREE.Object3D {
    const blue = new THREE.MeshStandardMaterial({ color: 0x1d3c80, metalness: 0.5, roughness: 0.45 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1a1d22, metalness: 0.6, roughness: 0.5 });
    const steel = new THREE.MeshStandardMaterial({ color: 0xbfc5cc, metalness: 1, roughness: 0.3 });
    const g = new THREE.Group();
    const dx = -1.05;
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.3, 40), blue);
    body.rotation.z = Math.PI / 2;
    body.position.set(dx, 0, 0);
    g.add(body);
    for (let i = 0; i < 9; i++) {
      const fin = new THREE.Mesh(new THREE.CylinderGeometry(0.29, 0.29, 0.012, 40), blue);
      fin.rotation.z = Math.PI / 2;
      fin.position.set(dx - 0.2 - i * 0.022, 0, 0);
      g.add(fin);
    }
    const ped = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.2, 0.5), dark);
    ped.position.set(dx - 0.05, -0.32, 0);
    g.add(ped);
    this.scene.add(g);
    const shaft = new THREE.Group();
    const s = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.6, 16), steel);
    s.rotation.z = Math.PI / 2;
    shaft.add(s);
    // bolt heads on the flange show the rotation
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.02, 8), new THREE.MeshStandardMaterial({ color: 0xf3c44a, metalness: 0.8, roughness: 0.3 }));
      b.rotation.z = Math.PI / 2;
      b.position.set(0.29, Math.cos(a) * 0.045, Math.sin(a) * 0.045);
      shaft.add(b);
    }
    const flange = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.02, 24), dark);
    flange.rotation.z = Math.PI / 2;
    flange.position.x = 0.28;
    shaft.add(flange);
    shaft.position.set(-0.58, 0, 0);
    this.scene.add(shaft);
    return shaft;
  }

  setView(i: number, immediate = false): void {
    const v = VIEWS[i % VIEWS.length];
    this.tweenTo.pos.set(...v.pos);
    this.tweenTo.target.set(...v.target);
    if (immediate) {
      this.camera.position.copy(this.tweenTo.pos);
      this.controls.target.copy(this.tweenTo.target);
      this.viewTween = 1;
    } else {
      this.tweenFrom.pos.copy(this.camera.position);
      this.tweenFrom.target.copy(this.controls.target);
      this.viewTween = 0;
    }
  }

  /** size of the drawing area and how much of it is covered by the left panels */
  resize(w: number, h: number, leftInset: number): void {
    this.width = Math.max(1, w);
    this.height = Math.max(1, h);
    this.leftInset = leftInset;
    this.renderer.setSize(this.width, this.height, false);
    this.camera.aspect = this.width / this.height;
    // shift the projection centre into the free area right of the panels
    this.camera.setViewOffset(this.width, this.height, -this.leftInset / 2, 0, this.width, this.height);
    this.camera.updateProjectionMatrix();
  }

  render(crankDeg: number, xray: boolean, dt: number): void {
    if (this.viewTween < 1) {
      this.viewTween = Math.min(1, this.viewTween + dt / 0.6);
      const t = this.viewTween * this.viewTween * (3 - 2 * this.viewTween);
      this.camera.position.lerpVectors(this.tweenFrom.pos, this.tweenTo.pos, t);
      this.controls.target.lerpVectors(this.tweenFrom.target, this.tweenTo.target, t);
    }
    this.controls.update();
    this.engine.setXray(xray);
    this.engine.setCrankAngle(crankDeg);
    this.shaft.rotation.x = (crankDeg * Math.PI) / 180;
    this.renderer.render(this.scene, this.camera);
  }

  get info(): THREE.WebGLInfo {
    return this.renderer.info;
  }
}
