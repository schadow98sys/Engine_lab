import { mergeStatic } from './merge';
import * as THREE from 'three';
import type { EngineDefinition } from '../../data/engines/types';
import { GLB_NODE_NAMES as N } from '../engine-visual';
import { Kinematics } from '../kinematics';
import { boltGeo, clampGeo, curve, cylX, instanced, lathe, mesh, rbox, sweep, tube, twoCircleHull, volute, voluteAim, voluteEnd, type V3 } from './geom';
import { engineMaterials, type EngineMats } from './materials';
import { isNA } from '../../data/engines/firing';

const TURBO_NODES = { wheel: N.turboWheel, vtgRod: N.vtgRod } as const;

interface Ctx {
  def: EngineDefinition;
  k: Kinematics;
  m: EngineMats;
  root: THREE.Group;
  n: number;
  halfLen: number;
  L: number;
  deckY: number;
  /** turbo centre */
  t: V3;
}

/**
 * Prozeduraler R4-Diesel (Pumpe-Düse, VTG-Turbo) im Look eines Prüfstandsmotors.
 * Benziner (Phase 4b): Zündspulen statt Glühkerzen, Drosselklappe + Schubumluftventil statt AGR,
 * Saugrohr-Einspritzleiste oder FSI-Rail mit Hochdruckpumpe, 5-Ventil-Köpfe (3 Ein-, 2 Auslass).
 * Abgerundete Gussteile, Rippen, Schrauben, Schläuche entlang Kurven, echte Turbo-Schnecken.
 * Knoten-Namen folgen der GLB-Konvention (docs/GLB_MODELS.md), damit Rig + X-ray unverändert laufen.
 */
export function buildTdiEngine(def: EngineDefinition): THREE.Group {
  const k = new Kinematics(def);
  const root = new THREE.Group();
  root.name = 'engine';
  const n = def.cylinders;
  const halfLen = (n * k.boreSpacing) / 2 + 0.03;
  const deckY = k.crankRadius + k.conrod + 0.047;
  const c: Ctx = { def, k, m: engineMaterials(), root, n, halfLen, L: halfLen * 2, deckY, t: [0.0, 0.13, 0.235] };
  buildBlock(c);
  buildHead(c);
  buildCoils(c);
  buildFrontEnd(c);
  buildRearEnd(c);
  buildIntake(c);
  buildExhaustAndTurbo(c);
  buildChargeAndCoolant(c);
  buildAccessories(c);
  buildInternals(c);
  // fewer draw calls: bake static parts of each shell group into one mesh per material
  const moving = new Set<string>([N.flywheel, TURBO_NODES.vtgRod, TURBO_NODES.wheel]);
  for (const ch of root.children) if (ch.name.startsWith(N.shellPrefix)) mergeStatic(ch, (o) => moving.has(o.name));
  // rigid moving parts: merge inside each node (the node itself keeps its name and transform)
  const rigid: THREE.Object3D[] = [];
  root.traverse((o) => {
    if (o.name === N.crankshaft || /^camshaft(_\d)?$/.test(o.name) || /^(piston|conrod)_\d+$/.test(o.name)) rigid.push(o);
  });
  for (const o of rigid) mergeStatic(o);  return root;
}

function shell(c: Ctx, name: string): THREE.Group {
  const g = new THREE.Group();
  g.name = `${N.shellPrefix}${name}`;
  c.root.add(g);
  return g;
}

function bolts(c: Ctx, r: number, list: { p: V3; r?: V3 }[], mat: THREE.Material = c.m.zinc): THREE.InstancedMesh {
  return instanced(boltGeo(r), mat, list);
}

/** hose clamps at points, oriented along the given direction */
function clamps(c: Ctx, r: number, at: { p: V3; dir: V3 }[]): THREE.InstancedMesh {
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  return instanced(clampGeo(r), c.m.zinc, at.map((a) => {
    q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...a.dir).normalize());
    e.setFromQuaternion(q);
    return { p: a.p, r: [e.x, e.y, e.z] as V3 };
  }));
}

// ------------------------------------------------------------------ block + oil pan

function buildBlock(c: Ctx): void {
  const { m, k, n, L, deckY, halfLen } = c;
  const g = shell(c, 'block');
  const bottom = -0.066;
  const H = deckY - bottom;
  g.add(mesh(rbox(L, H, 0.196, 0.014, 4), m.castIron, [0, bottom + H / 2, 0]));
  // head gasket line / deck flange
  g.add(mesh(rbox(L + 0.006, 0.012, 0.21, 0.004, 2), m.castIron, [0, deckY - 0.007, 0]));
  // crankcase flange to the oil pan
  g.add(mesh(rbox(L + 0.004, 0.014, 0.212, 0.005, 2), m.castIron, [0, bottom + 0.007, 0]));
  // water jacket bulges per cylinder (both sides), blended capsules
  const capsule = new THREE.CapsuleGeometry(0.04, 0.1, 6, 20);
  for (let i = 0; i < n; i++) {
    for (const z of [-0.066, 0.066]) g.add(mesh(capsule, m.castIron, [k.cylX(i), deckY - 0.1, z]));
  }
  // vertical stiffening ribs on the crankcase between the cylinders + at the ends
  const ribs: { p: V3 }[] = [];
  for (let i = 0; i <= n; i++) {
    const x = k.cylX(0) - k.boreSpacing / 2 + i * k.boreSpacing;
    for (const z of [-0.1, 0.1]) ribs.push({ p: [x, 0.02, z] });
  }
  g.add(instanced(rbox(0.009, 0.16, 0.018, 0.004, 2), m.castIron, ribs));
  // horizontal rib along the skirt
  for (const z of [-0.101, 0.101]) g.add(mesh(rbox(L - 0.02, 0.012, 0.012, 0.005, 2), m.castIron, [0, 0.1, z]));
  // main bearing cap bolts on the skirt flange (visible from the side)
  const capBolts: { p: V3; r: V3 }[] = [];
  for (let i = 0; i <= n; i++) {
    const x = k.cylX(0) - k.boreSpacing / 2 + i * k.boreSpacing;
    for (const z of [-0.106, 0.106]) capBolts.push({ p: [x, bottom + 0.025, z], r: [z > 0 ? Math.PI / 2 : -Math.PI / 2, 0, 0] });
  }
  g.add(bolts(c, 0.006, capBolts));
  // engine mount bosses + brackets (to the stand)
  for (const x of [-halfLen + 0.07, halfLen - 0.07]) {
    for (const z of [-1, 1]) {
      g.add(mesh(rbox(0.06, 0.06, 0.07, 0.012, 3), m.castAlu, [x, -0.02, z * 0.13]));
      g.add(mesh(cylX(0.012, 0.075, 16), m.zinc, [x, -0.02, z * 0.155]));
    }
  }

  const pan = shell(c, 'oilpan');
  pan.add(mesh(rbox(L - 0.004, 0.016, 0.206, 0.006, 2), m.castAlu, [0, bottom - 0.008, 0]));
  pan.add(mesh(rbox(L - 0.03, 0.1, 0.17, 0.024, 4), m.castAlu, [0, bottom - 0.062, 0]));
  // sump step towards the flywheel
  pan.add(mesh(rbox(L * 0.45, 0.045, 0.15, 0.018, 3), m.castAlu, [-halfLen * 0.45, bottom - 0.122, 0]));
  // cooling fins under the pan
  const fins: { p: V3 }[] = [];
  for (let i = 0; i < 11; i++) fins.push({ p: [-L / 2 + 0.05 + i * ((L - 0.1) / 10), bottom - 0.11, 0] });
  pan.add(instanced(rbox(0.006, 0.014, 0.14, 0.003, 2), m.castAlu, fins));
  // pan bolts around the flange
  const pb: { p: V3; r: V3 }[] = [];
  for (let i = 0; i < 9; i++) {
    const x = -L / 2 + 0.03 + i * ((L - 0.06) / 8);
    for (const z of [-0.099, 0.099]) pb.push({ p: [x, bottom - 0.016, z], r: [Math.PI, 0, 0] });
  }
  pan.add(bolts(c, 0.004, pb));
  pan.add(mesh(cylX(0.009, 0.012, 6), m.zinc, [halfLen - 0.03, bottom - 0.098, 0.05]));
}

// ------------------------------------------------------------------ head + valve cover

function buildHead(c: Ctx): void {
  const { m, k, n, L, deckY } = c;
  const head = shell(c, 'head');
  head.add(mesh(rbox(L, 0.098, 0.204, 0.01, 3), m.castAlu, [0, deckY + 0.049, 0]));
  // port flanges (intake −Z, exhaust +Z)
  head.add(mesh(rbox(L - 0.03, 0.05, 0.014, 0.005, 2), m.castAlu, [0, deckY + 0.05, -0.106]));
  head.add(mesh(rbox(L - 0.03, 0.046, 0.014, 0.005, 2), m.castAlu, [0, deckY + 0.046, 0.106]));
  const sys = c.def.injection.system;
  if (sys === 'petrol-direct') {
    // FSI: slim rail on the intake side, injectors sit low in the head next to the intake ports
    const x0 = k.cylX(0) - 0.04;
    const x1 = k.cylX(n - 1) + 0.03;
    head.add(mesh(cylX(0.009, x1 - x0, 18), m.forged, [(x0 + x1) / 2, deckY + 0.03, -0.128]));
    for (let i = 0; i < n; i++) {
      head.add(mesh(cylX(0.007, 0.022, 12).rotateY(Math.PI / 2), m.injector, [k.cylX(i), deckY + 0.03, -0.115]));
      head.add(mesh(rbox(0.012, 0.01, 0.012, 0.002, 1), m.connector, [k.cylX(i), deckY + 0.043, -0.128]));
    }
    // cam-driven high-pressure pump at the gearbox end of the head with its line to the rail
    head.add(mesh(lathe([[0, 0], [0.024, 0], [0.026, 0.01], [0.022, 0.06], [0.012, 0.072], [0, 0.072]], 24), m.castAlu, [x0 - 0.01, deckY + 0.09, -0.06]));
    head.add(mesh(tube([[x0 - 0.01, deckY + 0.13, -0.06], [x0 - 0.03, deckY + 0.1, -0.1], [x0 + 0.01, deckY + 0.03, -0.128]], 0.003, 40, 8), m.zinc));
  } else if (sys.startsWith('common-rail')) {
    // forged rail on the intake side with one high-pressure line per injector
    const x0 = k.cylX(0) - 0.05;
    const x1 = k.cylX(n - 1) + 0.03;
    head.add(mesh(cylX(0.011, x1 - x0, 20), m.forged, [(x0 + x1) / 2, deckY + 0.125, -0.085]));
    head.add(mesh(cylX(0.008, 0.03, 12), m.connector, [x0 - 0.012, deckY + 0.125, -0.085]));
    for (let i = 0; i < n; i++) {
      const x = k.cylX(i);
      head.add(mesh(tube([[x, deckY + 0.125, -0.074], [x, deckY + 0.145, -0.05], [x, deckY + 0.14, -0.02]], 0.0032, 40, 8), m.zinc));
    }
  }
  // glow plug bosses + PD harness clips on the intake side (diesel only)
  if (c.def.fuel === 'diesel') for (let i = 0; i < n; i++) head.add(mesh(cylX(0.008, 0.02, 10), m.copper, [k.cylX(i), deckY + 0.02, -0.112]));

  const cover = shell(c, 'valvecover');
  const yc = deckY + 0.098;
  cover.add(mesh(rbox(L - 0.012, 0.012, 0.19, 0.005, 2), m.plastic, [0, yc + 0.006, 0]));
  cover.add(mesh(rbox(L - 0.03, 0.052, 0.165, 0.024, 5), m.plastic, [0, yc + 0.036, 0]));
  // raised top with longitudinal ribs
  cover.add(mesh(rbox(L - 0.1, 0.012, 0.11, 0.006, 3), m.plastic, [0, yc + 0.064, 0]));
  const topRibs: { p: V3 }[] = [];
  for (let i = 0; i < 5; i++) topRibs.push({ p: [0, yc + 0.072, -0.04 + i * 0.02] });
  cover.add(instanced(rbox(L - 0.14, 0.006, 0.006, 0.0029, 2), m.plasticGloss, topRibs));
  // cover bolts around the edge
  const cb: { p: V3 }[] = [];
  for (let i = 0; i < 5; i++) {
    const x = -L / 2 + 0.04 + i * ((L - 0.08) / 4);
    for (const z of [-0.088, 0.088]) cb.push({ p: [x, yc + 0.011, z] });
  }
  cover.add(bolts(c, 0.0055, cb));
  // oil filler cap + breather
  const cap = lathe([[0, 0], [0.026, 0], [0.026, 0.012], [0.022, 0.018], [0, 0.019]], 28);
  cover.add(mesh(cap, m.plasticGloss, [k.cylX(1), yc + 0.061, -0.05]));
  const grip = instanced(rbox(0.004, 0.012, 0.018, 0.0019, 2), m.plasticGloss, Array.from({ length: 8 }, (_, i) => {
    const a = (i / 8) * Math.PI * 2;
    return { p: [k.cylX(1) + Math.cos(a) * 0.024, yc + 0.07, -0.05 + Math.sin(a) * 0.024] as V3, r: [0, -a, 0] as V3 };
  }));
  cover.add(grip);
  cover.add(mesh(tube([[-L / 2 + 0.03, yc + 0.05, -0.07], [-L / 2 + 0.0, yc + 0.06, -0.1], [-L / 2 + 0.02, yc + 0.02, -0.17]], 0.011), m.rubber));
  const breather = new THREE.Object3D();
  breather.name = N.smokeBreather;
  breather.position.set(-L / 2 + 0.02, yc + 0.0, -0.18);
  c.root.add(breather);

  // head gasket: thin multi-layer steel plate between block and head (seen as a dark seam,
  // in X-ray it is marked when it fails)
  const gs = new THREE.Shape();
  const gw = L - 0.012;
  const gd = 0.198;
  const gr = 0.008;
  gs.moveTo(-gw / 2 + gr, -gd / 2);
  gs.lineTo(gw / 2 - gr, -gd / 2);
  gs.quadraticCurveTo(gw / 2, -gd / 2, gw / 2, -gd / 2 + gr);
  gs.lineTo(gw / 2, gd / 2 - gr);
  gs.quadraticCurveTo(gw / 2, gd / 2, gw / 2 - gr, gd / 2);
  gs.lineTo(-gw / 2 + gr, gd / 2);
  gs.quadraticCurveTo(-gw / 2, gd / 2, -gw / 2, gd / 2 - gr);
  gs.lineTo(-gw / 2, -gd / 2 + gr);
  gs.quadraticCurveTo(-gw / 2, -gd / 2, -gw / 2 + gr, -gd / 2);
  for (let i = 0; i < n; i++) {
    const hole = new THREE.Path();
    hole.absarc(k.cylX(i), 0, c.def.bore / 2 + 0.0015, 0, Math.PI * 2, true);
    gs.holes.push(hole);
  }
  const gGeo = new THREE.ExtrudeGeometry(gs, { depth: 0.0011, bevelEnabled: false, curveSegments: 32 });
  gGeo.rotateX(Math.PI / 2);
  const gasket = new THREE.Group();
  gasket.name = N.gasket;
  gasket.add(mesh(gGeo, m.gasket, [0, deckY - 0.00005, 0]));
  c.root.add(gasket);
}

/** petrol: one ignition coil per cylinder standing in the valve cover (coil-on-plug) + harness */
function buildCoils(c: Ctx): void {
  if (c.def.fuel !== 'petrol') return;
  const { m, k, n, deckY } = c;
  const g = shell(c, 'coils');
  const yc = deckY + 0.098 + 0.07;
  for (let i = 0; i < n; i++) {
    const x = k.cylX(i);
    g.add(mesh(lathe([[0, 0], [0.012, 0], [0.012, 0.02], [0.016, 0.024], [0.016, 0.034], [0, 0.034]], 20), m.plasticGloss, [x, yc, 0]));
    g.add(mesh(rbox(0.018, 0.012, 0.03, 0.003, 2), m.connector, [x, yc + 0.03, -0.018]));
  }
  g.add(mesh(tube([[k.cylX(0) - 0.04, yc + 0.03, -0.035], [k.cylX(n - 1) + 0.03, yc + 0.03, -0.035]], 0.005, 20, 8), m.rubber));
}

// ------------------------------------------------------------------ timing belt side (+X)

function buildFrontEnd(c: Ctx): void {
  const { m, halfLen, deckY } = c;
  const g = shell(c, 'beltcover');
  const camY = deckY + 0.105;
  // two-piece belt cover as hull of crank + cam sprocket
  const outer = twoCircleHull([0, 0], 0.088, [0, camY], 0.074);
  const extr = (shape: THREE.Shape, depth: number, bevel: number) => {
    const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 36 });
    geo.rotateY(Math.PI / 2);
    return geo;
  };
  g.add(mesh(extr(outer, 0.03, 0.008), m.plastic, [halfLen + 0.004, 0, 0]));
  // raised stiffening panel
  const inner = twoCircleHull([0, 0.05], 0.05, [0, camY - 0.01], 0.05);
  g.add(mesh(extr(inner, 0.006, 0.003), m.plastic, [halfLen + 0.04, 0, 0]));
  // split line between upper and lower cover
  g.add(mesh(rbox(0.003, 0.004, 0.17, 0.0015, 1), m.blackOxide, [halfLen + 0.046, 0.13, 0]));
  g.add(bolts(c, 0.005, [[0.06, 0.07], [-0.06, 0.07], [0.055, 0.22], [-0.055, 0.22], [0, camY + 0.06]].map(([z, y]) => ({ p: [halfLen + 0.044, y, z] as V3, r: [0, 0, -Math.PI / 2] as V3 }))));

  // vibration damper / crank pulley with poly-V grooves
  const prof: [number, number][] = [[0.02, -0.016], [0.074, -0.016]];
  for (let i = 0; i < 6; i++) prof.push([0.078, -0.012 + i * 0.0045], [0.075, -0.0098 + i * 0.0045]);
  prof.push([0.078, 0.016], [0.02, 0.016]);
  const pulley = lathe(prof, 48);
  pulley.rotateZ(-Math.PI / 2);
  g.add(mesh(pulley, m.blackOxide, [halfLen + 0.062, 0, 0]));
  g.add(mesh(cylX(0.022, 0.012, 6), m.zinc, [halfLen + 0.082, 0, 0]));
  // alternator with cooling slots + pulley
  const alt = new THREE.Group();
  alt.position.set(halfLen - 0.03, 0.165, -0.165);
  alt.add(mesh(cylX(0.06, 0.1, 32), m.castAlu));
  alt.add(instanced(rbox(0.09, 0.004, 0.014, 0.0019, 1), m.blackOxide, Array.from({ length: 14 }, (_, i) => {
    const a = (i / 14) * Math.PI * 2;
    return { p: [0, Math.cos(a) * 0.06, Math.sin(a) * 0.06] as V3, r: [a, 0, 0] as V3 };
  })));
  alt.add(mesh(cylX(0.03, 0.022, 24), m.blackOxide, [0.092, 0, 0]));
  alt.add(mesh(cylX(0.022, 0.01, 24), m.castAlu, [-0.055, 0, 0]));
  g.add(alt);
  // alternator bracket
  g.add(mesh(rbox(0.05, 0.1, 0.05, 0.012, 3), m.castAlu, [halfLen - 0.03, 0.1, -0.13]));
  // auxiliary belt around crank pulley and alternator (closed loop)
  const hull = twoCircleHull([0, 0], 0.079, [-0.165, 0.165], 0.031);
  const pts = hull.getSpacedPoints(80).map((p) => new THREE.Vector3(halfLen + 0.062, p.y, p.x));
  pts.pop();
  const beltCurve = new THREE.CatmullRomCurve3(pts, true);
  g.add(mesh(new THREE.TubeGeometry(beltCurve, 120, 0.0045, 6, true), m.belt));
}

// ------------------------------------------------------------------ flywheel side (−X)

function buildRearEnd(c: Ctx): void {
  const { m, halfLen, deckY } = c;
  const bell = shell(c, 'bellhousing');
  const prof: [number, number][] = [[0.13, 0], [0.205, 0.0], [0.205, 0.012], [0.19, 0.016], [0.175, 0.07], [0.16, 0.075], [0.15, 0.07]];
  const geo = lathe(prof, 48);
  geo.rotateZ(Math.PI / 2);
  bell.add(mesh(geo, m.castAlu, [-halfLen, 0.0, 0]));
  // bell bolts
  bell.add(bolts(c, 0.006, Array.from({ length: 10 }, (_, i) => {
    const a = (i / 10) * Math.PI * 2;
    return { p: [-halfLen - 0.012, Math.cos(a) * 0.197, Math.sin(a) * 0.197] as V3, r: [0, 0, Math.PI / 2] as V3 };
  })));
  // tandem pump (fuel + vacuum) on the camshaft end, fuel lines into the head gallery
  const pumpY = deckY + 0.07;
  bell.add(mesh(cylX(0.034, 0.06, 28), m.castAlu, [-halfLen - 0.028, pumpY, 0.01]));
  bell.add(mesh(rbox(0.03, 0.04, 0.06, 0.008, 2), m.castAlu, [-halfLen - 0.02, pumpY - 0.03, 0.01]));
  for (const [z, y] of [[0.03, 0.015], [-0.01, 0.018]]) {
    bell.add(mesh(tube([[-halfLen - 0.04, pumpY + y, z], [-halfLen - 0.05, pumpY + y + 0.03, z + 0.01], [-halfLen - 0.01, pumpY + 0.055, z + 0.02], [-halfLen + 0.012, pumpY + 0.02, z + 0.02]], 0.0045), m.zinc));
  }
  // PD harness connector at the head rear + loom
  bell.add(mesh(cylX(0.012, 0.03, 16), m.connector, [-halfLen - 0.012, deckY + 0.035, -0.07]));
  bell.add(mesh(tube([[-halfLen - 0.026, deckY + 0.035, -0.07], [-halfLen - 0.06, deckY + 0.02, -0.09], [-halfLen - 0.05, deckY - 0.12, -0.13], [-halfLen + 0.02, -0.02, -0.16]], 0.009, 120, 10), m.connector));
  // flywheel (rotates via the rig)
  const fw = new THREE.Group();
  fw.name = N.flywheel;
  fw.position.set(-halfLen - 0.04, 0, 0);
  const ring = lathe([[0.03, -0.014], [0.15, -0.014], [0.155, -0.01], [0.155, 0.01], [0.15, 0.014], [0.03, 0.014]], 60);
  ring.rotateZ(Math.PI / 2);
  const ringMesh = mesh(ring, m.steel);
  fw.add(ringMesh);
  fw.add(instanced(cylX(0.006, 0.006, 8), m.blackOxide, Array.from({ length: 6 }, (_, i) => {
    const a = (i / 6) * Math.PI * 2;
    return { p: [-0.016, Math.cos(a) * 0.05, Math.sin(a) * 0.05] as V3 };
  })));
  c.root.add(fw);
}

// ------------------------------------------------------------------ intake side (−Z)

function buildIntake(c: Ctx): void {
  const { m, k, n, halfLen, deckY } = c;
  const g = shell(c, 'intake');
  const py = deckY + 0.068;
  const pz = -0.2;
  // plenum as capped sweep along X
  g.add(mesh(sweep((t, o) => o.set(-halfLen + 0.03 + t * (2 * halfLen - 0.08), py, pz), (t) => 0.033 - 0.006 * t, 24, 24), m.castAlu));
  for (let i = 0; i < n; i++) {
    const x = k.cylX(i);
    g.add(mesh(tube([[x, py - 0.005, pz + 0.02], [x, py - 0.012, pz + 0.055], [x, deckY + 0.052, -0.125], [x, deckY + 0.05, -0.108]], 0.019, 160, 16), m.castAlu));
  }
  // manifold flange bolts
  g.add(bolts(c, 0.0055, Array.from({ length: n + 1 }, (_, i) => ({
    p: [k.cylX(0) - k.boreSpacing / 2 + i * k.boreSpacing, deckY + 0.05, -0.113] as V3, r: [-Math.PI / 2, 0, 0] as V3,
  }))));
  if (c.def.fuel === 'petrol') {
    // electronic throttle body (round bore, motor housing on the side) + diverter valve on the charge pipe
    g.add(mesh(cylX(0.036, 0.05, 28), m.castAlu, [-halfLen - 0.005, py, pz]));
    g.add(mesh(cylX(0.03, 0.052, 28), m.blackOxide, [-halfLen - 0.005, py, pz]));
    g.add(mesh(rbox(0.05, 0.035, 0.03, 0.006, 2), m.plastic, [-halfLen - 0.005, py + 0.045, pz + 0.02]));
    g.add(mesh(rbox(0.014, 0.012, 0.016, 0.003, 1), m.connector, [-halfLen + 0.02, py + 0.065, pz + 0.02]));
    if (!isNA(c.def)) {
      g.add(mesh(lathe([[0, 0], [0.018, 0], [0.019, 0.006], [0.017, 0.028], [0.009, 0.034], [0, 0.034]], 20), m.plasticGloss, [-halfLen - 0.05, py + 0.03, pz - 0.03]));
      g.add(mesh(tube([[-halfLen - 0.05, py + 0.03, pz - 0.03], [-halfLen - 0.06, py - 0.02, pz - 0.05], [-halfLen - 0.04, py - 0.06, pz - 0.02]], 0.007), m.rubber));
    }
    if (c.def.injection.system === 'petrol-port') {
      // port injection: fuel rail along the runners with one injector per port
      const ry = deckY + 0.085;
      const rz = -0.15;
      g.add(mesh(cylX(0.009, k.cylX(n - 1) - k.cylX(0) + 0.08, 18), m.castAlu, [(k.cylX(0) + k.cylX(n - 1)) / 2, ry, rz]));
      for (let i = 0; i < n; i++) {
        g.add(mesh(lathe([[0, 0], [0.005, 0], [0.007, 0.014], [0.007, 0.03], [0, 0.03]], 14), m.injector, [k.cylX(i), ry - 0.03, rz + 0.01]));
        g.add(mesh(rbox(0.012, 0.01, 0.012, 0.002, 1), m.connector, [k.cylX(i), ry + 0.006, rz - 0.012]));
      }
      // pressure regulator at the end of the rail
      g.add(mesh(lathe([[0, 0], [0.012, 0], [0.012, 0.02], [0, 0.02]], 16), m.zinc, [k.cylX(n - 1) + 0.05, ry, rz]).rotateZ(Math.PI / 2));
    }
  } else {
    // EGR valve + throttle flap housing at the flywheel end of the plenum
    g.add(mesh(rbox(0.06, 0.07, 0.07, 0.012, 3), m.castAlu, [-halfLen + 0.0, py, pz]));
    g.add(mesh(cylX(0.026, 0.03, 24), m.castAlu, [-halfLen - 0.04, py, pz]));
    g.add(mesh(lathe([[0, 0], [0.024, 0], [0.026, 0.03], [0.02, 0.05], [0, 0.052]], 24), m.blackOxide, [-halfLen + 0.0, py + 0.035, pz]));
    // EGR pipe from the exhaust manifold over the head end
    g.add(mesh(tube([[-halfLen + 0.0, py + 0.01, pz + 0.04], [-halfLen - 0.03, py + 0.03, -0.08], [-halfLen - 0.035, py + 0.02, 0.06], [-halfLen + 0.02, deckY + 0.04, 0.13]], 0.011), m.stainless));
  }
}

// ------------------------------------------------------------------ exhaust + VTG turbo (+Z)

function buildExhaustAndTurbo(c: Ctx): void {
  const { m, k, n, L, deckY } = c;
  const [tx, ty, tz] = c.t;
  const g = shell(c, 'exhaust');
  const portY = deckY + 0.046;
  // cast log manifold: short stubs from each port into a collector, outlet down to the turbine
  const turbX = tx + 0.05;
  const inlet = turbineInlet(c);
  const logY = portY - 0.038;
  const logZ = 0.152;
  const x0 = k.cylX(0) - 0.01;
  const x1 = k.cylX(n - 1) + 0.01;
  g.add(mesh(sweep((t, o) => o.set(x0 + (x1 - x0) * t, logY, logZ), (t) => 0.021 + 0.004 * Math.sin(Math.PI * t), 40, 20), m.hotIron));
  for (let i = 0; i < n; i++) {
    const x = k.cylX(i);
    g.add(mesh(tube([[x, portY, 0.108], [x, portY - 0.004, 0.126], [x, logY + 0.012, logZ - 0.006], [x, logY, logZ]], 0.017, 200, 14), m.hotIron));
  }
  if (isNA(c.def)) {
    // naturally aspirated (Builder): collector straight into the downpipe, no turbo
    const dpn: V3[] = [[turbX, logY, logZ], [turbX + 0.02, logY - 0.05, logZ + 0.03], [turbX + 0.08, ty - 0.08, tz + 0.03], [turbX + 0.14, -0.22, tz + 0.06], [turbX + 0.16, -0.33, tz + 0.08]];
    g.add(mesh(tube(dpn, 0.027, 160, 20), m.stainless));
    addBellows(c, g, dpn, 0.032);
    const out = new THREE.Object3D();
    out.name = 'exhaust_out';
    out.position.set(turbX + 0.16, -0.36, tz + 0.08);
    g.add(out);
    return;
  }
  g.add(mesh(tube([[turbX, logY, logZ], [turbX, logY - 0.02, logZ + 0.02], [inlet[0], inlet[1] + 0.006, inlet[2]]], 0.024, 200, 18), m.hotIron));
  g.add(mesh(rbox(L - 0.05, 0.05, 0.012, 0.004, 2), m.hotIron, [0, portY, 0.112]));
  g.add(bolts(c, 0.0055, Array.from({ length: n + 1 }, (_, i) => ({
    p: [k.cylX(0) - k.boreSpacing / 2 + i * k.boreSpacing, portY + 0.016, 0.118] as V3, r: [Math.PI / 2, 0, 0] as V3,
  })), m.blackOxide));
  // corrugated heat shield over the manifold
  const hs = new THREE.PlaneGeometry(L - 0.12, 0.07, 140, 8);
  const pa = hs.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pa.count; i++) {
    const x = pa.getX(i);
    const v = pa.getY(i) / 0.11 + 0.5; // 0 bottom … 1 top
    const z = 0.186 - 0.03 * v * v + 0.0014 * Math.sin((x / 0.016) * Math.PI * 2);
    pa.setXYZ(i, x, portY - 0.025 + v * 0.06, z);
  }
  hs.computeVertexNormals();
  const shieldMat = c.m.heatShield.clone();
  shieldMat.side = THREE.DoubleSide;
  g.add(mesh(hs, shieldMat));

  const turbo = shell(c, 'turbo');
  // centre housing with oil feed/return
  turbo.add(mesh(cylX(0.03, 0.05, 28), m.castIron, [tx, ty, tz]));
  turbo.add(mesh(tube([[tx, ty + 0.03, tz], [tx + 0.01, ty + 0.09, tz - 0.04], [tx + 0.03, deckY - 0.02, 0.105]], 0.0035), m.zinc));
  turbo.add(mesh(tube([[tx, ty - 0.03, tz], [tx - 0.005, ty - 0.08, tz - 0.03], [tx + 0.02, 0.0, 0.105]], 0.008), m.rubber));
  // turbine housing (snail) + axial outlet
  const tv = volute(T_VOL.R, T_VOL.grow, 0.011, 0.027, T_VOL.out, 1);
  tv.rotateX(voluteAim(T_VOL.R, T_VOL.grow, T_VOL.out, 1, T_VOL.aim[0], T_VOL.aim[1]));
  turbo.add(mesh(tv, m.hotIron, [turbX, ty, tz]));
  turbo.add(mesh(cylX(0.043, 0.036, 32), m.hotIron, [turbX, ty, tz]));
  turbo.add(mesh(rbox(0.05, 0.012, 0.05, 0.004, 2), m.hotIron, [inlet[0], inlet[1] + 0.004, inlet[2]]));
  turbo.add(mesh(cylX(0.032, 0.035, 28, 0.028), m.hotIron, [turbX + 0.035, ty, tz]));
  // VTG lever + actuator can with rod (rod moves with the vane position)
  turbo.add(mesh(rbox(0.006, 0.05, 0.012, 0.0025, 1), m.blackOxide, [turbX - 0.022, ty + 0.045, tz + 0.03]));
  const can = lathe([[0, 0], [0.032, 0], [0.034, 0.006], [0.034, 0.016], [0.028, 0.026], [0.012, 0.032], [0, 0.032]], 32);
  can.rotateZ(Math.PI / 2);
  turbo.add(mesh(can, m.blackOxide, [tx - 0.035, ty + 0.075, tz + 0.03]));
  turbo.add(mesh(rbox(0.04, 0.006, 0.05, 0.002, 1), m.zinc, [tx - 0.02, ty + 0.045, tz + 0.03]));
  const rod = new THREE.Group();
  rod.name = TURBO_NODES.vtgRod;
  rod.position.set(tx - 0.035, ty + 0.075, tz + 0.03);
  rod.add(mesh(cylX(0.0028, 0.07, 8), m.zinc, [0.035, 0, 0]));
  rod.add(mesh(cylZ(0.005, 0.01), m.zinc, [0.07, 0, 0]));
  turbo.add(rod);
  // compressor housing (snail) + inlet bell; the wheel is visible through the inlet
  const cmpX = tx - 0.055;
  const cv = volute(C_VOL.R, C_VOL.grow, 0.012, 0.03, C_VOL.out, -1);
  cv.rotateX(voluteAim(C_VOL.R, C_VOL.grow, C_VOL.out, -1, C_VOL.aim[0], C_VOL.aim[1]));
  turbo.add(mesh(cv, m.blastAlu, [cmpX, ty, tz]));
  turbo.add(mesh(cylX(0.042, 0.03, 40), m.blastAlu, [cmpX + 0.004, ty, tz]));
  const bellMouth = lathe([[0.03, 0], [0.034, 0], [0.034, 0.04], [0.039, 0.046], [0.036, 0.05], [0.03, 0.044]], 40);
  bellMouth.rotateZ(Math.PI / 2);
  turbo.add(mesh(bellMouth, m.blastAlu, [cmpX - 0.017, ty, tz]));
  const wheel = new THREE.Group();
  wheel.name = TURBO_NODES.wheel;
  wheel.position.set(cmpX - 0.03, ty, tz);
  const hub = lathe([[0, 0.03], [0.006, 0.028], [0.014, 0.008], [0.026, 0], [0, 0]], 24);
  hub.rotateZ(Math.PI / 2);
  wheel.add(mesh(hub, m.brushed));
  wheel.add(instanced(rbox(0.026, 0.0016, 0.022, 0.0007, 1), m.brushed, Array.from({ length: 12 }, (_, i) => {
    const a = (i / 12) * Math.PI * 2;
    return { p: [-0.012, Math.cos(a) * 0.013, Math.sin(a) * 0.013] as V3, r: [a, 0.35, 0] as V3 };
  })));
  turbo.add(wheel);
  // compressor outlet end: rubber coupler + clamp (outlet tangent from the volute)
  const outletEnd = compressorOutlet(c);
  turbo.add(mesh(cylX(0.032, 0.012, 24), m.blastAlu, [cmpX, ty, tz]));
  turbo.add(clamps(c, 0.031, [{ p: outletEnd.p, dir: outletEnd.dir }]));

  // downpipe with flex section → extraction hose to the floor
  const dp: V3[] = [[turbX + 0.05, ty, tz], [turbX + 0.1, ty - 0.01, tz + 0.01], [turbX + 0.16, ty - 0.1, tz + 0.04], [turbX + 0.18, -0.22, tz + 0.06], [turbX + 0.2, -0.33, tz + 0.08]];
  turbo.add(mesh(tube(dp, 0.029, 140, 20), m.stainless));
  addBellows(c, turbo, dp, 0.031);
}

/** flex section (bellows) on a downpipe at 70 % of its length */
function addBellows(c: Ctx, parent: THREE.Object3D, dp: V3[], r: number): void {
  const bellows = lathe(Array.from({ length: 13 }, (_, i) => [i % 2 ? r + 0.003 : r, i * 0.005] as [number, number]), 28);
  const bq = curve(dp);
  const bp = bq.getPointAt(0.7);
  const bt = bq.getTangentAt(0.7);
  const bm = mesh(bellows, c.m.brushed, [bp.x, bp.y, bp.z]);
  bm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), bt);
  bm.translateY(-0.03);
  parent.add(bm);
}

/** volute parameters: base radius, growth, straight outlet length, wanted outlet direction (dy, dz) */
const T_VOL = { R: 0.04, grow: 0.012, out: 0.03, aim: [1, -0.25] as [number, number] };
const C_VOL = { R: 0.046, grow: 0.014, out: 0.05, aim: [-1, 0.35] as [number, number] };

function voluteWorld(c: Ctx, v: typeof T_VOL, dir: number, x: number): { p: V3; dir: V3 } {
  const [, ty, tz] = c.t;
  const e = voluteEnd(v.R, v.grow, v.out, dir);
  const b = voluteAim(v.R, v.grow, v.out, dir, v.aim[0], v.aim[1]);
  const cb = Math.cos(b);
  const sb = Math.sin(b);
  // rotateX(b): y' = y cos b − z sin b, z' = y sin b + z cos b
  return {
    p: [x, ty + e.y * cb - e.z * sb, tz + e.y * sb + e.z * cb],
    dir: [0, e.dy * cb - e.dz * sb, e.dy * sb + e.dz * cb],
  };
}

/** gas inlet flange of the turbine (top of its volute) */
function turbineInlet(c: Ctx): V3 {
  return voluteWorld(c, T_VOL, 1, c.t[0] + 0.05).p;
}

/** outlet end of the compressor volute in world coordinates (+ its direction) */
function compressorOutlet(c: Ctx): { p: V3; dir: V3 } {
  return voluteWorld(c, C_VOL, -1, c.t[0] - 0.055);
}

// ------------------------------------------------------------------ charge air, intercooler, coolant

function buildChargeAndCoolant(c: Ctx): void {
  const g = shell(c, 'hoses');
  if (isNA(c.def)) buildAirBox(c, g);
  else buildChargePipes(c, g);
  buildCoolant(c, g);
}

/** naturally aspirated: air filter box on the stand → intake hose to the throttle */
function buildAirBox(c: Ctx, g: THREE.Group): void {
  const { m, halfLen, deckY } = c;
  const box: V3 = [-halfLen - 0.2, deckY - 0.02, -0.3];
  g.add(mesh(rbox(0.2, 0.09, 0.16, 0.02, 3), m.blackOxide, box));
  g.add(mesh(rbox(0.21, 0.012, 0.17, 0.005, 1), m.rubber, [box[0], box[1] + 0.03, box[2]]));
  g.add(instanced(boltGeo(0.006), m.zinc, [-0.08, 0.08].flatMap((x) => [-0.07, 0.07].map((z) => ({ p: [box[0] + x, box[1] + 0.045, box[2] + z] as V3 })))));
  const hose: V3[] = [[box[0] + 0.06, box[1] + 0.03, box[2] + 0.08], [box[0] + 0.1, deckY + 0.06, -0.24], [-halfLen - 0.07, deckY + 0.068, -0.2]];
  g.add(mesh(tube(hose, 0.03, 120, 18), m.rubber));
  g.add(clamps(c, 0.03, [{ p: hose[2], dir: [1, 0, 0] }]));
}

function buildChargePipes(c: Ctx, g: THREE.Group): void {
  const { m, halfLen, deckY } = c;
  const out = compressorOutlet(c);
  const o = new THREE.Vector3(...out.p);
  const d = new THREE.Vector3(...out.dir).normalize();
  // compressor → down to the intercooler on the stand
  const icY = -0.27;
  const icZ = 0.33;
  const p1 = o.clone().addScaledVector(d, 0.04);
  const hot: V3[] = [[o.x, o.y, o.z], [p1.x, p1.y, p1.z], [o.x - 0.02, icY + 0.14, icZ - 0.01], [-0.03, icY + 0.07, icZ], [-0.02, icY + 0.035, icZ]];
  g.add(mesh(tube(hot, 0.026, 140, 18), m.blastAlu));
  // intercooler with fins and end tanks
  const ic = new THREE.Group();
  ic.position.set(-0.2, icY, icZ);
  ic.add(mesh(rbox(0.3, 0.12, 0.05, 0.006, 2), m.blastAlu));
  ic.add(instanced(rbox(0.29, 0.0018, 0.052, 0.0008, 1), m.brushed, Array.from({ length: 22 }, (_, i) => ({ p: [0, -0.055 + i * 0.005, 0] as V3 }))));
  for (const x of [-0.17, 0.17]) ic.add(mesh(rbox(0.05, 0.14, 0.06, 0.016, 3), m.castAlu, [x, 0, 0]));
  g.add(ic);
  // cold side: rises behind the bell housing to the intake plenum (−Z)
  const cold: V3[] = [[-0.39, icY + 0.03, icZ], [-0.43, icY + 0.12, icZ - 0.02], [-0.44, 0.12, 0.22], [-0.41, deckY + 0.07, 0.05], [-0.36, deckY + 0.07, -0.17], [-halfLen - 0.07, deckY + 0.068, -0.2]];
  g.add(mesh(tube(cold, 0.026, 140, 18), m.blastAlu));
  // silicone couplers (rubber) + clamps at the joints
  const cpl = (pts: V3[], t0: number) => {
    const cu = curve(pts);
    const a = cu.getPointAt(t0);
    const tdir = cu.getTangentAt(t0);
    const s = mesh(cylX(0.029, 0.045, 24), m.rubber, [a.x, a.y, a.z]);
    s.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), tdir);
    g.add(s);
    const off = tdir.clone().multiplyScalar(0.018);
    g.add(clamps(c, 0.029, [
      { p: [a.x + off.x, a.y + off.y, a.z + off.z], dir: [tdir.x, tdir.y, tdir.z] },
      { p: [a.x - off.x, a.y - off.y, a.z - off.z], dir: [tdir.x, tdir.y, tdir.z] },
    ]));
  };
  cpl(hot, 0.88);
  cpl(cold, 0.08);
  cpl(cold, 0.93);
}

function buildCoolant(c: Ctx, g: THREE.Group): void {
  const { m, halfLen, deckY } = c;

  // coolant: thermostat housing on the head (+X, −Z) → conditioning unit on the floor
  const th: V3 = [halfLen - 0.035, deckY + 0.012, -0.123];
  g.add(mesh(rbox(0.045, 0.04, 0.035, 0.01, 2), m.castAlu, th));
  const hoseA: V3[] = [[th[0], th[1], th[2] - 0.02], [th[0] + 0.03, th[1] + 0.01, th[2] - 0.07], [halfLen + 0.12, 0.05, -0.27], [halfLen + 0.18, -0.25, -0.3]];
  const hoseB: V3[] = [[halfLen - 0.02, 0.04, -0.105], [halfLen + 0.02, 0.0, -0.16], [halfLen + 0.1, -0.12, -0.22], [halfLen + 0.14, -0.27, -0.24]];
  g.add(mesh(tube(hoseA, 0.017, 140, 14), m.rubber));
  g.add(mesh(tube(hoseB, 0.017, 140, 14), m.rubber));
  const ca = curve(hoseA);
  const cb = curve(hoseB);
  const at = (cu: THREE.CatmullRomCurve3, t: number) => {
    const p = cu.getPointAt(t);
    const dd = cu.getTangentAt(t);
    return { p: [p.x, p.y, p.z] as V3, dir: [dd.x, dd.y, dd.z] as V3 };
  };
  g.add(clamps(c, 0.017, [at(ca, 0.03), at(cb, 0.03)]));
}

// ------------------------------------------------------------------ accessories

function buildAccessories(c: Ctx): void {
  const { m, halfLen, deckY } = c;
  const g = shell(c, 'accessories');
  // oil filter housing (plastic cartridge) + oil cooler disc on the intake side
  g.add(mesh(lathe([[0, 0], [0.034, 0], [0.036, 0.01], [0.036, 0.1], [0.03, 0.112], [0, 0.114]], 32), m.plasticGloss, [0.03, 0.0, -0.15]));
  g.add(mesh(cylX(0.04, 0.03, 32), m.castAlu, [0.03, -0.01, -0.15]).rotateZ(Math.PI / 2));
  g.add(mesh(rbox(0.06, 0.05, 0.05, 0.01, 2), m.castAlu, [0.03, 0.0, -0.118]));
  // dipstick: tube along the block + yellow ring handle
  const ds: V3[] = [[-0.06, -0.02, -0.103], [-0.065, 0.12, -0.112], [-0.075, deckY + 0.06, -0.15], [-0.08, deckY + 0.13, -0.16]];
  g.add(mesh(tube(ds, 0.0045), m.zinc));
  const handle = new THREE.TorusGeometry(0.014, 0.004, 10, 24);
  g.add(mesh(handle, m.yellow, [-0.08, deckY + 0.15, -0.16]));
  g.add(mesh(cylX(0.005, 0.012, 10), m.yellow, [-0.08, deckY + 0.134, -0.16]).rotateZ(Math.PI / 2));
  // starter motor + solenoid
  g.add(mesh(cylX(0.038, 0.13, 28), m.blackOxide, [-halfLen + 0.07, -0.025, -0.155]));
  g.add(mesh(cylX(0.019, 0.08, 20), m.zinc, [-halfLen + 0.08, 0.03, -0.155]));
  g.add(mesh(lathe([[0, 0], [0.024, 0], [0.024, 0.005], [0, 0.005]], 20), m.castAlu, [-halfLen + 0.07, -0.025, -0.155]).rotateZ(Math.PI / 2));
  // fuel filter + lines to the tandem pump
  g.add(mesh(lathe([[0, 0], [0.03, 0], [0.032, 0.012], [0.032, 0.1], [0.026, 0.11], [0, 0.11]], 28), m.filter, [-halfLen - 0.03, -0.32, -0.25]));
  g.add(mesh(tube([[-halfLen - 0.03, -0.21, -0.25], [-halfLen - 0.05, 0.0, -0.2], [-halfLen - 0.07, deckY + 0.02, -0.06], [-halfLen - 0.05, deckY + 0.08, 0.0]], 0.0045), m.rubber));
  // glow plug supply line along the intake side of the head
  if (c.def.fuel === 'diesel') g.add(mesh(tube([[-halfLen + 0.04, deckY + 0.02, -0.12], [0, deckY + 0.022, -0.122], [halfLen - 0.06, deckY + 0.02, -0.12]], 0.003), m.copper));
}

// ------------------------------------------------------------------ moving internals

function buildInternals(c: Ctx): void {
  const { m, k, n, deckY, halfLen } = c;
  const bore = c.def.bore;
  const s = k.boreSpacing;
  const fourV = c.def.valvesPerCylinder >= 4;
  const fiveV = c.def.valvesPerCylinder >= 5;
  const petrol = c.def.fuel === 'petrol';
  const cr = c.def.injection.system.startsWith('common-rail');
  const crank = new THREE.Group();
  crank.name = N.crankshaft;
  for (let j = 0; j <= n; j++) crank.add(mesh(cylX(0.027, 0.024, 20), m.steel, [k.cylX(0) - s / 2 + j * s, 0, 0]));
  for (let i = 0; i < n; i++) {
    const a = (-k.tdcOffsets[i] * Math.PI) / 180;
    const py = k.crankRadius * Math.cos(a);
    const pz = k.crankRadius * Math.sin(a);
    const x = k.cylX(i);
    crank.add(mesh(cylX(0.024, 0.026, 20), m.steel, [x, py, pz]));
    // webs with counterweight: hull of the counterweight disc and the crank pin
    const web = twoCircleHull([0, 0], 0.056, [pz, py], 0.03);
    for (const side of [-1, 1]) {
      const geo = new THREE.ExtrudeGeometry(web, { depth: 0.013, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 2, curveSegments: 24 });
      geo.rotateY(Math.PI / 2);
      crank.add(mesh(geo, m.forged, [x + side * 0.021 - 0.0065, 0, 0]));
    }
  }
  // crank sprocket under the belt cover
  crank.add(mesh(cylX(0.034, 0.025, 24), m.forged, [halfLen + 0.02, 0, 0]));
  crank.add(mesh(cylX(0.02, 0.06, 16), m.steel, [k.cylX(n - 1) + s / 2 + 0.02, 0, 0]));
  c.root.add(crank);

  const R = bore / 2 - 0.0006;
  const pistonProfile: [number, number][] = [[0.0, 0.036], [0.013, 0.037], [0.02, 0.044], [0.024, 0.045], [R, 0.045], [R, 0.041], [R - 0.0018, 0.041], [R - 0.0018, 0.038], [R, 0.038], [R, 0.035], [R - 0.0018, 0.035], [R - 0.0018, 0.032], [R, 0.032], [R, -0.013], [R - 0.004, -0.013]];
  const pistonGeo = lathe(pistonProfile, 36);
  const rodShape = twoCircleHull([0, 0], 0.014, [0, -k.conrod], 0.033);
  const rodGeo = new THREE.ExtrudeGeometry(rodShape, { depth: 0.018, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 2, curveSegments: 20 });
  rodGeo.rotateY(Math.PI / 2);
  rodGeo.translate(-0.009, 0, 0);
  for (let i = 0; i < n; i++) {
    const x = k.cylX(i);
    const pinY = k.pistonPinY(0, i);
    const piston = new THREE.Group();
    piston.name = N.piston(i + 1);
    piston.position.set(x, pinY, 0);
    piston.add(mesh(pistonGeo, m.piston));
    piston.add(mesh(cylX(0.012, bore - 0.01, 16), m.steel));
    c.root.add(piston);

    const rod = new THREE.Group();
    rod.name = N.conrod(i + 1);
    rod.position.set(x, pinY, 0);
    rod.add(mesh(rodGeo, m.forged));
    rod.add(mesh(cylX(0.006, 0.026, 8), m.zinc, [0, -k.conrod - 0.02, 0.022]));
    rod.add(mesh(cylX(0.006, 0.026, 8), m.zinc, [0, -k.conrod - 0.02, -0.022]));
    c.root.add(rod);

    // valves (tulip shape), intake −Z, exhaust +Z; 2V: one each, 4V (DOHC): two each side by side
    // 5V (1.8 T): three smaller intake valves (the middle one further out), two exhaust valves
    for (const [kind, z] of [['in', -0.019], ['ex', 0.019]] as const) {
      const offs = fiveV && kind === 'in' ? [-0.0135, 0, 0.0135] : fourV ? [-0.0115, 0.0115] : [kind === 'in' ? -0.012 : 0.012];
      offs.forEach((dx, j) => {
        const v = new THREE.Group();
        v.name = kind === 'in' ? N.valveIn(i + 1, j + 1) : N.valveEx(i + 1, j + 1);
        const zz = fiveV && kind === 'in' ? (j === 1 ? -0.027 : -0.017) : fourV ? z * 1.05 : z;
        v.position.set(x + dx, deckY + 0.002, zz);
        const head = fiveV && kind === 'in' ? 0.0095 : fourV ? (kind === 'in' ? 0.0115 : 0.0102) : kind === 'in' ? 0.0155 : 0.0135;
        v.add(mesh(lathe([[0, 0], [head, 0], [head, 0.0015], [0.0045, 0.008], [0.003, 0.012], [0.003, 0.1], [0, 0.1]], 20), m.valve));
        v.add(mesh(new THREE.CylinderGeometry(head * 0.62, head * 0.62, 0.004, 16), m.steel, [0, 0.092, 0]));
        c.root.add(v);
      });
    }
    const inj = new THREE.Group();
    inj.position.set(x, deckY, 0);
    if (petrol) {
      // spark plug in the middle of the valves: thread, hex, white insulator, terminal
      inj.add(mesh(cylX(0.006, 0.018, 12).rotateZ(Math.PI / 2), m.steel, [0, 0.01, 0]));
      inj.add(mesh(cylX(0.0085, 0.01, 6).rotateZ(Math.PI / 2), m.zinc, [0, 0.024, 0]));
      inj.add(mesh(lathe([[0, 0], [0.0055, 0], [0.006, 0.01], [0.0045, 0.04], [0.004, 0.05], [0, 0.05]], 16), m.ceramic, [0, 0.029, 0]));
      inj.add(mesh(cylX(0.0025, 0.008, 8).rotateZ(Math.PI / 2), m.steel, [0, 0.083, 0]));
    } else if (cr) {
      // common-rail injector: slim body, solenoid/piezo head with connector, high-pressure inlet
      inj.add(mesh(lathe([[0, 0], [0.0035, 0], [0.005, 0.02], [0.0085, 0.03], [0.0085, 0.1], [0.011, 0.104], [0.011, 0.13], [0, 0.13]], 20), m.injector));
      inj.add(mesh(rbox(0.016, 0.014, 0.018, 0.003, 2), m.connector, [0, 0.13, 0.006]));
      inj.add(mesh(cylX(0.0035, 0.02, 8).rotateY(Math.PI / 2), m.zinc, [0, 0.108, -0.014]));
    } else {
      // PD unit injector between the valves: body, solenoid with connector, rocker
      inj.add(mesh(lathe([[0, 0], [0.004, 0], [0.006, 0.02], [0.011, 0.03], [0.011, 0.085], [0.015, 0.088], [0.015, 0.1], [0, 0.1]], 20), m.injector));
      inj.add(mesh(rbox(0.026, 0.02, 0.022, 0.004, 2), m.connector, [0, 0.07, -0.02]));
      inj.add(mesh(rbox(0.012, 0.01, 0.07, 0.003, 2), m.forged, [0, 0.112, 0.015]));
    }
    c.root.add(inj);
  }
  const lobeShape = twoCircleHull([0, 0], 0.017, [0, 0.012], 0.008);
  const sprocket = lathe([[0.012, -0.012], [0.068, -0.012], [0.07, -0.009], [0.07, 0.009], [0.068, 0.012], [0.012, 0.012]], 48);
  sprocket.rotateZ(-Math.PI / 2);
  if (fourV) {
    // DOHC: intake cam (−Z) and exhaust cam (+Z), two lobes per cylinder, belt sprockets at the front
    for (const [ci, z, phase] of [[0, -0.024, 0], [1, 0.024, 1.6]] as const) {
      const cm = new THREE.Group();
      cm.name = ci === 0 ? N.camshaft : `${N.camshaft}_2`;
      cm.position.set(0, deckY + 0.108, z);
      cm.add(mesh(cylX(0.011, n * s + 0.06, 16), m.steel));
      for (let i = 0; i < n; i++) {
        for (const off of fiveV && ci === 0 ? [-0.0135, 0, 0.0135] : [-0.0115, 0.0115]) {
          const geo = new THREE.ExtrudeGeometry(lobeShape, { depth: 0.008, bevelEnabled: false, curveSegments: 16 });
          geo.scale(1, 0.8, 0.8);
          geo.rotateY(Math.PI / 2);
          const lobe = mesh(geo, m.steel, [k.cylX(i) + off - 0.004, 0, 0]);
          lobe.rotation.x = (-k.tdcOffsets[i] * Math.PI) / 360 + phase;
          cm.add(lobe);
        }
      }
      cm.add(mesh(sprocket.clone().scale(1, 0.8, 0.8), m.forged, [halfLen + 0.02, 0, 0]));
      c.root.add(cm);
    }
    return;
  }
  // camshaft with egg-shaped lobes (2 valves + 1 PD lobe per cylinder) and sprocket
  const cam = new THREE.Group();
  cam.name = N.camshaft;
  cam.position.set(0, deckY + 0.105, 0);
  cam.add(mesh(cylX(0.013, n * s + 0.06, 16), m.steel));
  for (let i = 0; i < n; i++) {
    for (const [off, w] of [[-0.012, 0.01], [0, 0.014], [0.012, 0.01]] as const) {
      const geo = new THREE.ExtrudeGeometry(lobeShape, { depth: w, bevelEnabled: false, curveSegments: 16 });
      geo.rotateY(Math.PI / 2);
      const lobe = mesh(geo, m.steel, [k.cylX(i) + off - w / 2, 0, 0]);
      lobe.rotation.x = (-k.tdcOffsets[i] * Math.PI) / 360 + off * 60;
      cam.add(lobe);
    }
  }
  cam.add(mesh(sprocket, m.forged, [halfLen + 0.02, 0, 0]));
  c.root.add(cam);
}

function cylZ(r: number, len: number): THREE.CylinderGeometry {
  const g = new THREE.CylinderGeometry(r, r, len, 12);
  g.rotateX(Math.PI / 2);
  return g;
}
