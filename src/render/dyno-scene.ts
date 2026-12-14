import { mergeStatic } from './model/merge';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import type { EngineDefinition } from '../data/engines/types';
import type { EngineVisual } from './engine-visual';
import { cylX, instanced, lathe, mesh, rbox, tube, type V3 } from './model/geom';
import { surfaces } from './model/textures';
import { buildProceduralEngine } from './procedural-engine';
import { RiggedEngineVisual } from './rig';
import { GLB_NODE_NAMES } from './engine-visual';
import { Smoke, type SmokeInput } from './smoke';
import { RollerRig } from './roller-rig';
import { damageParts } from '../sim/damage';

/** per-frame state besides crank angle (one object, reused by the caller) */
export interface SceneState {
  turboRpm: number;
  vtgOpen: number;
  smoke: SmokeInput;
  damageLoad: ArrayLike<number>;
  damageStage: ArrayLike<number>;
  /** Phase 3b: roller dyno shown instead of the eddy-current brake */
  roller: boolean;
  /** wheel speed (rad/s) */
  wheelOmega: number;
}

/** joint downpipe → extraction hose: what the extraction does not catch escapes here */
const EXHAUST_OUT = new THREE.Vector3(0.27, -0.36, 0.37);

const VIEWS: { pos: [number, number, number]; target: [number, number, number] }[] = [
  { pos: [1.25, 0.8, 1.6], target: [-0.3, 0.02, 0.0] },
  { pos: [-0.25, 0.32, 1.85], target: [-0.3, 0.05, 0] },
  { pos: [0.85, 1.6, 0.7], target: [-0.2, 0.0, 0] },
];

/** roller mode with a longitudinal AWD drivetrain: the car is ~4 m long, so pull the camera back */
const VIEWS_AWD: typeof VIEWS = [
  { pos: [1.9, 1.35, 2.9], target: [-1.1, -0.05, 0.0] },
  { pos: [-1.3, 0.55, 3.6], target: [-1.3, -0.05, 0] },
  { pos: [0.9, 3.2, 1.6], target: [-1.2, -0.1, 0] },
];

/** transverse quattro (Haldex): the car extends backwards along −Z */
const VIEWS_AWD_T: typeof VIEWS = [
  { pos: [2.5, 1.5, 1.4], target: [-0.25, -0.05, -1.4] },
  { pos: [3.6, 0.55, -1.3], target: [-0.25, -0.05, -1.3] },
  { pos: [1.4, 3.4, 0.3], target: [-0.25, -0.1, -1.3] },
];

const FLOOR_Y = -0.42;

function contactShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  grd.addColorStop(0, 'rgba(0,0,0,0.6)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

/**
 * Prüfstandsraum: Epoxy-Boden mit Markierungen, Wirbelstrombremse mit Kühlrippen, Gelenkwelle,
 * Motorbock aus Vierkantrohr, Absaugung, Kühlwasser-Konditionierung, Lichtleisten.
 * Licht: Environment-Map, ACES-Tone-Mapping, weiche Schatten, GTAO (Ambient Occlusion).
 * Gerendert wird nur, solange der Dyno-Screen sichtbar ist.
 */
export class DynoScene {
  readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly composer: EffectComposer;
  private readonly gtao: GTAOPass;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private engine: EngineVisual;
  private readonly shaft: THREE.Object3D;
  /** eddy-current brake + cardan shaft (engine dyno) */
  private readonly absorber = new THREE.Group();
  private readonly rollerRig: RollerRig | null;
  private readonly iGearbox: number;
  private readonly iClutch: number;
  private lastRoller: boolean | null = null;
  private leftInset = 0;
  private width = 1;
  private height = 1;
  private viewTween = 0;
  private viewIndex = 0;
  private readonly awd: boolean;
  private readonly awdTransverse: boolean;
  private readonly tweenFrom = { pos: new THREE.Vector3(), target: new THREE.Vector3() };
  private readonly tweenTo = { pos: new THREE.Vector3(), target: new THREE.Vector3() };
  private shadowsDirty = true;
  private readonly smoke: Smoke;
  private time = 0;

  constructor(def: EngineDefinition) {
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.info.autoReset = false; // composer renders several passes; reset once per frame
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    // shadows only re-render when the engine moved enough (see render())
    renderer.shadowMap.autoUpdate = false;
    this.renderer = renderer;
    this.canvas = renderer.domElement;
    this.scene.background = new THREE.Color(0x0a0c10);
    this.scene.fog = new THREE.Fog(0x0a0c10, 3.2, 8.5);
    const pmrem = new THREE.PMREMGenerator(renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.32;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(34, 1, 0.05, 30);
    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.55;
    this.controls.maxDistance = 4.5;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.enablePan = false;
    this.setView(0, true);

    // lights: warm key with soft shadows, cool rim, ceiling bounce
    const key = new THREE.DirectionalLight(0xfff0dc, 2.6);
    key.position.set(1.2, 2.6, 1.6);
    key.target.position.set(-0.2, -0.1, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -1.1;
    key.shadow.camera.right = 1.1;
    key.shadow.camera.top = 0.9;
    key.shadow.camera.bottom = -0.9;
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 6;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.01;
    key.shadow.radius = 4;
    this.scene.add(key, key.target);
    const rim = new THREE.DirectionalLight(0x9ec4ff, 1.1);
    rim.position.set(-2, 1.4, -1.6);
    this.scene.add(rim);
    const fill = new THREE.DirectionalLight(0xffffff, 0.35);
    fill.position.set(0.5, 0.6, 2.5);
    this.scene.add(fill);
    this.scene.add(new THREE.HemisphereLight(0x8a9bb0, 0x0c0e12, 0.35));

    this.buildRoom();
    this.buildStand();
    this.shaft = this.buildDyno();
    mergeStatic(this.shaft);
    mergeStatic(this.absorber, (o) => o === this.shaft);
    this.scene.add(this.absorber);
    const parts = damageParts(def);
    this.iGearbox = parts.findIndex((p) => p.kind === 'gearbox');
    this.iClutch = parts.findIndex((p) => p.kind === 'clutch');
    mergeStatic(this.scene, (o) => o === this.absorber || o === this.rollerRig?.object);
    this.engine = new RiggedEngineVisual(buildProceduralEngine(def), def);
    this.scene.add(this.engine.object);
    const dts = def.drivetrain;
    const longi = dts ? (dts.mount ? dts.mount === 'longitudinal' : dts.drive === 'awd' || dts.drive === 'rwd') : false;
    // long car on the rollers: pull the camera back (along X for longitudinal, along Z for transverse AWD)
    this.awdTransverse = !!dts && dts.drive === 'awd' && !longi;
    this.awd = longi || this.awdTransverse;
    this.rollerRig = def.drivetrain ? new RollerRig(def.drivetrain, FLOOR_Y, this.engine.flywheelX) : null;
    if (this.rollerRig) {
      this.rollerRig.object.visible = false;
      this.scene.add(this.rollerRig.object);
    }
    const eo = this.engine.object.getObjectByName('exhaust_out');
    this.smoke = new Smoke(eo ? eo.getWorldPosition(new THREE.Vector3()) : EXHAUST_OUT, new THREE.Vector3(-0.3, 0.35, -0.18));
    this.placeBreather();
    this.scene.add(this.smoke.object);

    // post: render → GTAO (half resolution) → tone mapping / sRGB
    this.composer = new EffectComposer(renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.gtao = new GTAOPass(this.scene, this.camera, 512, 512);
    this.gtao.output = GTAOPass.OUTPUT.Default;
    this.gtao.blendIntensity = 0.9;
    this.gtao.updateGtaoMaterial({ radius: 0.09, distanceExponent: 1.6, thickness: 1.2, scale: 1.1, samples: 12, distanceFallOff: 1, screenSpaceRadius: false });
    this.gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
    const setSize = this.gtao.setSize.bind(this.gtao);
    this.gtao.setSize = (w: number, h: number) => setSize(Math.max(1, Math.round(w / 2)), Math.max(1, Math.round(h / 2)));
    this.composer.addPass(this.gtao);
    this.composer.addPass(new OutputPass());
  }

  /** swap in another EngineVisual (e.g. a loaded GLB) */
  setEngine(v: EngineVisual): void {
    this.scene.remove(this.engine.object);
    this.engine.dispose();
    this.engine = v;
    this.scene.add(v.object);
    this.placeBreather();
    this.shadowsDirty = true;
  }

  private placeBreather(): void {
    const b = this.engine.object.getObjectByName(GLB_NODE_NAMES.smokeBreather);
    if (!b) return;
    this.engine.object.updateMatrixWorld(true);
    b.getWorldPosition(this.smoke.breather.p);
  }

  /** test hook: number of live smoke particles */
  get smokeParticles(): number {
    return this.smoke.particles;
  }

  get visual(): EngineVisual {
    return this.engine;
  }

  private buildRoom(): void {
    const s = surfaces();
    const floorMat = new THREE.MeshStandardMaterial({ map: s.floor.color, roughnessMap: s.floor.rough, normalMap: s.floor.normal, roughness: 1, metalness: 0.0 });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = FLOOR_Y;
    floor.receiveShadow = true;
    this.scene.add(floor);
    // safety markings (yellow/black) around the test bed
    const lineMat = new THREE.MeshStandardMaterial({ color: 0xd9b02c, roughness: 0.55, metalness: 0.05 });
    for (const [x, z, w, d, rot] of [
      [0.1, 0.78, 4.6, 0.05, 0.42],
      [-0.6, -0.92, 4.6, 0.05, 0.42],
      [1.85, 0.2, 0.05, 2.7, 0.42],
    ] as const) {
      const l = new THREE.Mesh(new THREE.PlaneGeometry(w, d), lineMat);
      l.rotation.x = -Math.PI / 2;
      l.rotation.z = rot;
      l.position.set(x, FLOOR_Y + 0.001, z);
      l.receiveShadow = true;
      this.scene.add(l);
    }
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1.2), new THREE.MeshBasicMaterial({ map: contactShadowTexture(), transparent: true, depthWrite: false }));
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.set(-0.45, FLOOR_Y + 0.002, 0.02);
    this.scene.add(shadow);
    // back walls with panel joints + cable tray
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x15181d, roughness: 0.85, metalness: 0.1 });
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(14, 4.5), wallMat);
    wall.position.set(0, 1.8, -2.6);
    wall.receiveShadow = true;
    this.scene.add(wall);
    const jointMat = new THREE.MeshStandardMaterial({ color: 0x0b0d10, roughness: 0.9 });
    this.scene.add(instanced(new THREE.BoxGeometry(0.02, 4.5, 0.01), jointMat, Array.from({ length: 9 }, (_, i) => ({ p: [-4 + i * 1.0, 1.8, -2.59] as V3 }))));
    const trayMat = new THREE.MeshStandardMaterial({ color: 0x6d737b, metalness: 0.9, roughness: 0.4 });
    this.scene.add(mesh(rbox(6, 0.06, 0.18, 0.01, 2), trayMat, [0, 1.2, -2.48]));
    // ceiling light strips (emissive) – visible as reflections in the metal parts
    const stripMat = new THREE.MeshBasicMaterial({ color: 0xf3f6ff });
    for (const z of [-0.9, 0.9]) this.scene.add(new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.02, 0.08), stripMat).translateY(2.4).translateZ(z));
  }

  /** engine stand: square tube frame with rubber mounts */
  private buildStand(): void {
    const paint = new THREE.MeshStandardMaterial({ color: 0x2b3038, metalness: 0.55, roughness: 0.45 });
    const rubber = new THREE.MeshStandardMaterial({ color: 0x111214, roughness: 0.9 });
    const g = new THREE.Group();
    // base rails
    for (const z of [-0.24, 0.24]) g.add(mesh(rbox(1.9, 0.06, 0.06, 0.008, 2), paint, [-0.45, FLOOR_Y + 0.03, z]));
    for (const x of [-1.3, -0.25, 0.4]) g.add(mesh(rbox(0.06, 0.06, 0.54, 0.008, 2), paint, [x, FLOOR_Y + 0.03, 0]));
    // posts + mount arms to the engine brackets (x ±0.136, z ±0.155, y -0.02)
    for (const x of [-0.136, 0.136]) {
      for (const z of [-1, 1]) {
        g.add(mesh(rbox(0.05, 0.36, 0.05, 0.007, 2), paint, [x, FLOOR_Y + 0.24, z * 0.22]));
        g.add(mesh(rbox(0.05, 0.04, 0.09, 0.007, 2), paint, [x, -0.06, z * 0.19]));
        g.add(mesh(cylX(0.022, 0.03, 20), rubber, [x, -0.045, z * 0.16]).rotateZ(Math.PI / 2));
      }
    }
    // feet
    g.add(instanced(lathe([[0, 0], [0.04, 0], [0.04, 0.012], [0.012, 0.02], [0.012, 0.05], [0, 0.05]], 20), rubber,
      [[-1.3, -0.24], [-1.3, 0.24], [0.4, -0.24], [0.4, 0.24]].map(([x, z]) => ({ p: [x, FLOOR_Y - 0.0, z] as V3 }))));
    this.scene.add(g);
    // coolant conditioning unit with fittings (hoses from the engine end here)
    const unit = new THREE.Group();
    const cab = new THREE.MeshStandardMaterial({ color: 0x3a4048, metalness: 0.4, roughness: 0.5 });
    unit.add(mesh(rbox(0.26, 0.24, 0.2, 0.012, 3), cab, [0.38, FLOOR_Y + 0.12, -0.3]));
    unit.add(mesh(rbox(0.2, 0.06, 0.005, 0.002, 1), new THREE.MeshBasicMaterial({ color: 0x1b4f2a }), [0.38, FLOOR_Y + 0.17, -0.198]));
    this.scene.add(unit);
    // exhaust extraction: flexible hose from the downpipe end to the floor duct
    const hoseMat = new THREE.MeshStandardMaterial({ color: 0x8b8f94, metalness: 0.9, roughness: 0.5 });
    this.scene.add(mesh(tube([[0.25, -0.33, 0.315], [0.27, -0.38, 0.36], [0.4, -0.4, 0.55], [0.7, -0.41, 0.7]], 0.04, 60, 16), hoseMat));
  }

  /** eddy-current absorber with cooling fins + cardan shaft; returns the rotating shaft */
  private buildDyno(): THREE.Object3D {
    const blue = new THREE.MeshStandardMaterial({ color: 0x1b3576, metalness: 0.25, roughness: 0.5 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1a1d22, metalness: 0.6, roughness: 0.5 });
    const steel = new THREE.MeshStandardMaterial({ color: 0xc5cad1, metalness: 1, roughness: 0.28 });
    const yellow = new THREE.MeshStandardMaterial({ color: 0xf3c44a, metalness: 0.2, roughness: 0.4 });
    const g = new THREE.Group();
    const dx = -1.08;
    // drum body with rounded edges
    const body = lathe([[0, -0.16], [0.24, -0.16], [0.26, -0.145], [0.265, -0.12], [0.265, 0.12], [0.26, 0.145], [0.24, 0.16], [0, 0.16]], 64);
    body.rotateZ(Math.PI / 2);
    g.add(mesh(body, blue, [dx, 0, 0]));
    // radial cooling fins on the outer side
    const fin = lathe([[0.08, -0.003], [0.282, -0.003], [0.286, 0], [0.282, 0.003], [0.08, 0.003]], 64);
    fin.rotateZ(Math.PI / 2);
    g.add(instanced(fin, blue, Array.from({ length: 8 }, (_, i) => ({ p: [dx - 0.185 - i * 0.026, 0, 0] as V3 }))));
    g.add(mesh(cylX(0.2, 0.22, 48), dark, [dx - 0.27, 0, 0]));
    // stator housing ribs on the drum
    g.add(instanced(rbox(0.3, 0.012, 0.02, 0.005, 2), blue, Array.from({ length: 12 }, (_, i) => {
      const a = (i / 12) * Math.PI * 2;
      return { p: [dx, Math.cos(a) * 0.266, Math.sin(a) * 0.266] as V3, r: [a, 0, 0] as V3 };
    })));
    // hub + bolt circle
    g.add(mesh(cylX(0.08, 0.04, 40), dark, [dx + 0.18, 0, 0]));
    g.add(instanced(cylX(0.008, 0.012, 6), steel, Array.from({ length: 8 }, (_, i) => {
      const a = (i / 8) * Math.PI * 2;
      return { p: [dx + 0.2, Math.cos(a) * 0.06, Math.sin(a) * 0.06] as V3 };
    })));
    // pedestal frame + load cell arm
    g.add(mesh(rbox(0.5, 0.2, 0.56, 0.02, 3), dark, [dx - 0.05, FLOOR_Y + 0.1, 0]));
    for (const z of [-0.2, 0.2]) g.add(mesh(rbox(0.08, 0.26, 0.05, 0.01, 2), dark, [dx, -0.15, z]));
    g.add(mesh(rbox(0.04, 0.24, 0.04, 0.008, 2), dark, [dx + 0.05, -0.12, 0.3]));
    g.add(mesh(cylX(0.018, 0.05, 20), steel, [dx + 0.05, -0.27, 0.3]).rotateZ(Math.PI / 2));
    // water supply hoses
    const hose = new THREE.MeshStandardMaterial({ color: 0x101113, roughness: 0.9 });
    g.add(mesh(tube([[dx - 0.1, -0.2, -0.22], [dx - 0.1, -0.35, -0.35], [dx - 0.3, FLOOR_Y + 0.02, -0.6]], 0.016), hose));
    g.add(mesh(tube([[dx + 0.05, -0.22, -0.22], [dx + 0.05, -0.36, -0.38], [dx - 0.1, FLOOR_Y + 0.02, -0.7]], 0.016), hose));
    this.absorber.add(g);

    // rotating cardan shaft: tube + two universal joints + guard
    const shaft = new THREE.Group();
    const len = 0.56;
    shaft.add(mesh(cylX(0.022, len - 0.1, 24), steel));
    for (const sx of [-1, 1]) {
      const yoke = new THREE.Group();
      yoke.position.x = sx * (len / 2 - 0.03);
      yoke.add(mesh(cylX(0.034, 0.03, 24), dark));
      yoke.add(mesh(rbox(0.04, 0.012, 0.075, 0.004, 2), steel, [sx * 0.025, 0, 0]));
      yoke.add(mesh(cylX(0.045, 0.014, 6), dark, [sx * 0.05, 0, 0]));
      shaft.add(yoke);
    }
    shaft.add(instanced(cylX(0.006, 0.012, 8), yellow, Array.from({ length: 6 }, (_, i) => {
      const a = (i / 6) * Math.PI * 2;
      return { p: [len / 2 + 0.01, Math.cos(a) * 0.035, Math.sin(a) * 0.035] as V3 };
    })));
    shaft.position.set(-0.56, 0, 0);
    this.absorber.add(shaft);
    // perforated shaft guard (half shell, translucent)
    // shaft guard: yellow half shell over the top with end rings
    const guardMat = new THREE.MeshStandardMaterial({ color: 0xd9a821, metalness: 0.2, roughness: 0.55, side: THREE.DoubleSide });
    const guard = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, len - 0.12, 32, 1, true, -Math.PI / 2, Math.PI), guardMat);
    guard.rotation.z = Math.PI / 2;
    guard.position.set(-0.56, 0, 0);
    guard.castShadow = true;
    this.absorber.add(guard);
    for (const x of [-0.56 - (len - 0.12) / 2, -0.56 + (len - 0.12) / 2]) {
      const ringGeo = new THREE.TorusGeometry(0.085, 0.006, 8, 32, Math.PI);
      ringGeo.rotateY(Math.PI / 2);
      this.absorber.add(mesh(ringGeo, guardMat, [x, 0, 0]));
    }
    this.absorber.add(mesh(rbox(0.03, 0.2, 0.03, 0.006, 2), dark, [-0.56, -0.18, -0.1]));
    return shaft;
  }

  setView(i: number, immediate = false): void {
    this.viewIndex = i;
    const set = this.lastRoller && this.awd ? (this.awdTransverse ? VIEWS_AWD_T : VIEWS_AWD) : VIEWS;
    const v = set[i % set.length];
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

  /** test hook: place the camera directly */
  setCamera(pos: V3, target: V3): void {
    this.camera.position.set(...pos);
    this.controls.target.set(...target);
    this.viewTween = 1;
    this.controls.update();
  }

  /** size of the drawing area and how much of it is covered by the left panels */
  resize(w: number, h: number, leftInset: number): void {
    this.width = Math.max(1, w);
    this.height = Math.max(1, h);
    this.leftInset = leftInset;
    this.renderer.setSize(this.width, this.height, false);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(this.width, this.height);
    this.camera.aspect = this.width / this.height;
    // shift the projection centre into the free area right of the panels
    this.camera.setViewOffset(this.width, this.height, -this.leftInset / 2, 0, this.width, this.height);
    this.camera.updateProjectionMatrix();
    this.smoke.setScale(this.height * this.renderer.getPixelRatio(), this.camera.projectionMatrix.elements[5]);
  }

  private lastXray: boolean | null = null;

  render(crankDeg: number, xray: boolean, dt: number, st: SceneState): void {
    this.time += dt;
    if (this.viewTween < 1) {
      this.viewTween = Math.min(1, this.viewTween + dt / 0.6);
      const t = this.viewTween * this.viewTween * (3 - 2 * this.viewTween);
      this.camera.position.lerpVectors(this.tweenFrom.pos, this.tweenTo.pos, t);
      this.controls.target.lerpVectors(this.tweenFrom.target, this.tweenTo.target, t);
    }
    this.controls.update();
    this.engine.setXray(xray);
    this.engine.setCrankAngle(crankDeg);
    this.engine.setTurbo?.(st.turboRpm, st.vtgOpen, dt);
    this.engine.setDamage?.(st.damageLoad, st.damageStage, this.time);
    this.smoke.update(dt, st.smoke);
    this.shaft.rotation.x = (crankDeg * Math.PI) / 180;
    const rig = this.rollerRig;
    const roller = !!rig && st.roller;
    if (roller !== this.lastRoller) {
      this.lastRoller = roller;
      this.absorber.visible = !roller;
      if (rig) rig.object.visible = roller;
      this.shadowsDirty = true;
      if (this.awd) this.setView(this.viewIndex);
    }
    if (rig && roller) {
      rig.update(dt, st.wheelOmega);
      if (this.iGearbox >= 0) rig.setDamage(0, st.damageLoad[this.iGearbox] ?? 0, st.damageStage[this.iGearbox] ?? 0, this.time);
      if (this.iClutch >= 0) rig.setDamage(1, st.damageLoad[this.iClutch] ?? 0, st.damageStage[this.iClutch] ?? 0, this.time);
    }
    // shadows come from the static shell (moving internals sit inside it): bake them once,
    // refresh only when the model or the X-ray state changes – saves a full shadow pass per frame
    if (xray !== this.lastXray) {
      this.lastXray = xray;
      this.shadowsDirty = true;
    }
    if (this.shadowsDirty) {
      this.renderer.shadowMap.needsUpdate = true;
      this.shadowsDirty = false;
    }
    this.gtao.enabled = !xray;
    this.renderer.info.reset();
    this.composer.render(dt);
  }

  dispose(): void {
    this.smoke.dispose();
  }

  /** test hook: visible mesh counts per top-level group */
  stats(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const ch of [...this.scene.children, ...this.engine.object.children]) {
      let n = 0;
      ch.traverseVisible((o) => {
        if ((o as THREE.Mesh).isMesh) n++;
      });
      if (n) out[ch.name || ch.type] = (out[ch.name || ch.type] ?? 0) + n;
    }
    return out;
  }

  get info(): THREE.WebGLInfo {
    return this.renderer.info;
  }
}
