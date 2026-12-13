import * as THREE from 'three';
import type { EngineDefinition } from '../data/engines/types';
import { GLB_NODE_NAMES as N } from './engine-visual';
import { Kinematics } from './kinematics';

/** Shared materials (PBR, tuned for the RoomEnvironment reflections). */
function materials() {
  const std = (color: number, metalness: number, roughness: number, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) =>
    new THREE.MeshStandardMaterial({ color, metalness, roughness, ...extra });
  return {
    iron: std(0x666a70, 0.55, 0.55),
    alu: std(0xa9adb3, 0.8, 0.38),
    aluCast: std(0x8f949b, 0.7, 0.5),
    plastic: std(0x1c1e22, 0.1, 0.6),
    plasticCover: std(0x24272c, 0.15, 0.45),
    exhaust: std(0x6b4a36, 0.65, 0.55),
    turbine: std(0x5d4c43, 0.7, 0.5),
    hose: std(0x2453b3, 0.05, 0.45),
    steel: std(0xc9ced6, 1.0, 0.28),
    piston: std(0xd4d7dc, 0.9, 0.3),
    rod: std(0x9aa1ab, 1.0, 0.35),
    valve: std(0xbfc4cb, 1.0, 0.3),
    rubber: std(0x111214, 0.0, 0.8),
    bracket: std(0x2b2f35, 0.6, 0.5),
    injector: std(0x8a7a52, 0.8, 0.4),
  };
}

type Mats = ReturnType<typeof materials>;

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, name = ''): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  if (name) m.name = name;
  return m;
}

/** cylinder whose axis is X */
function cylX(r: number, len: number, seg = 20): THREE.CylinderGeometry {
  const g = new THREE.CylinderGeometry(r, r, len, seg);
  g.rotateZ(Math.PI / 2);
  return g;
}

function tube(points: [number, number, number][], r: number, mat: THREE.Material, seg = 32): THREE.Mesh {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  return new THREE.Mesh(new THREE.TubeGeometry(curve, seg, r, 12, false), mat);
}

function roundedBox(w: number, h: number, d: number, r: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const x = -w / 2;
  const y = -d / 2;
  shape.moveTo(x + r, y);
  shape.lineTo(x + w - r, y);
  shape.quadraticCurveTo(x + w, y, x + w, y + r);
  shape.lineTo(x + w, y + d - r);
  shape.quadraticCurveTo(x + w, y + d, x + w - r, y + d);
  shape.lineTo(x + r, y + d);
  shape.quadraticCurveTo(x, y + d, x, y + d - r);
  shape.lineTo(x, y + r);
  shape.quadraticCurveTo(x, y, x + r, y);
  const g = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: true, bevelThickness: r * 0.6, bevelSize: r * 0.6, bevelSegments: 2, curveSegments: 4 });
  g.rotateX(-Math.PI / 2);
  g.translate(0, -h / 2, 0);
  return g;
}

/**
 * Procedural inline engine built from the engine definition. Node names follow
 * the GLB convention, so RiggedEngineVisual animates it exactly like a GLB.
 */
export function buildProceduralEngine(def: EngineDefinition): THREE.Group {
  const k = new Kinematics(def);
  const m = materials();
  const root = new THREE.Group();
  root.name = 'engine';
  const n = def.cylinders;
  const halfLen = (n * k.boreSpacing) / 2 + 0.03;
  const deckY = k.crankRadius + k.conrod + 0.047;

  buildShell(root, def, k, m, halfLen, deckY);
  buildInternals(root, def, k, m, deckY);
  return root;
}

function buildShell(root: THREE.Group, def: EngineDefinition, k: Kinematics, m: Mats, halfLen: number, deckY: number): void {
  const n = def.cylinders;
  const L = halfLen * 2;
  const shell = (name: string) => {
    const g = new THREE.Group();
    g.name = `${N.shellPrefix}${name}`;
    root.add(g);
    return g;
  };

  // block + skirt
  const block = shell('block');
  const blockH = deckY + 0.075;
  block.add(mesh(roundedBox(L, blockH, 0.2, 0.012), m.iron, 0, deckY - blockH / 2, 0));
  for (let i = 0; i < n; i++) {
    // cylinder bulges on the sides
    const x = k.cylX(i);
    block.add(mesh(new THREE.CylinderGeometry(0.046, 0.046, 0.15, 20), m.iron, x, deckY - 0.09, 0.075));
    block.add(mesh(new THREE.CylinderGeometry(0.046, 0.046, 0.15, 20), m.iron, x, deckY - 0.09, -0.075));
  }
  const pan = shell('oilpan');
  pan.add(mesh(roundedBox(L - 0.02, 0.1, 0.19, 0.015), m.aluCast, 0, -0.125, 0));
  pan.add(mesh(new THREE.BoxGeometry(L - 0.08, 0.02, 0.16), m.aluCast, 0, -0.18, 0));

  // head + valve cover
  const head = shell('head');
  head.add(mesh(roundedBox(L, 0.11, 0.21, 0.01), m.alu, 0, deckY + 0.055, 0));
  const cover = shell('valvecover');
  cover.add(mesh(roundedBox(L - 0.03, 0.05, 0.17, 0.02), m.plasticCover, 0, deckY + 0.14, 0));
  cover.add(mesh(cylX(0.012, L - 0.08, 12), m.plasticCover, 0, deckY + 0.168, 0));
  // oil filler cap
  cover.add(mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.02, 20), m.rubber, k.cylX(1), deckY + 0.175, 0.045));

  // timing belt cover at +X, crank pulley
  const belt = shell('beltcover');
  belt.add(mesh(roundedBox(0.035, 0.42, 0.2, 0.02), m.plastic, halfLen + 0.02, 0.1, 0));
  belt.add(mesh(cylX(0.07, 0.03, 32), m.rubber, halfLen + 0.05, 0, 0));
  belt.add(mesh(cylX(0.045, 0.025, 24), m.steel, halfLen + 0.07, 0, 0));
  // alternator + bracket on the intake side
  belt.add(mesh(cylX(0.055, 0.09, 24), m.aluCast, halfLen - 0.07, 0.05, -0.17));
  belt.add(mesh(cylX(0.03, 0.02, 20), m.rubber, halfLen + 0.0, 0.05, -0.17));

  // bell housing + flywheel at −X
  const bell = shell('bellhousing');
  const bellGeo = new THREE.CylinderGeometry(0.17, 0.13, 0.07, 32, 1, true);
  bellGeo.rotateZ(Math.PI / 2);
  bell.add(mesh(bellGeo, m.aluCast, -halfLen - 0.035, 0.02, 0));
  const fw = mesh(cylX(0.15, 0.025, 40), m.steel, -halfLen - 0.08, 0, 0);
  fw.name = N.flywheel;
  root.add(fw);

  // intake side (−Z): plastic plenum + runners, intercooler hose from turbo
  const intake = shell('intake');
  intake.add(mesh(roundedBox(L - 0.06, 0.07, 0.07, 0.02), m.plasticCover, 0, deckY + 0.04, -0.18));
  for (let i = 0; i < n; i++) {
    intake.add(tube([[k.cylX(i), deckY + 0.04, -0.15], [k.cylX(i), deckY + 0.05, -0.12], [k.cylX(i), deckY + 0.05, -0.1]], 0.016, m.plasticCover, 8));
  }
  // EGR / throttle flap housing
  intake.add(mesh(cylX(0.035, 0.06, 20), m.aluCast, -halfLen + 0.01, deckY + 0.04, -0.18));

  // exhaust side (+Z): manifold, VTG turbo, downpipe
  const exh = shell('exhaust');
  const tx = -0.02;
  const turboY = deckY - 0.08;
  const turboZ = 0.27;
  for (let i = 0; i < n; i++) {
    const x = k.cylX(i);
    exh.add(tube([[x, deckY + 0.03, 0.1], [x, deckY + 0.02, 0.14], [x * 0.6 + tx * 0.4, deckY - 0.03, 0.18], [tx, turboY + 0.03, 0.22]], 0.018, m.exhaust, 24));
  }
  exh.add(mesh(roundedBox(L - 0.08, 0.03, 0.05, 0.012), m.exhaust, 0, deckY + 0.03, 0.115));
  // turbine (snail) + compressor housings, shaft along X
  const turbine = new THREE.TorusGeometry(0.055, 0.03, 16, 32);
  turbine.rotateY(Math.PI / 2);
  exh.add(mesh(turbine, m.turbine, tx + 0.02, turboY, turboZ));
  exh.add(mesh(cylX(0.045, 0.06, 24), m.turbine, tx + 0.02, turboY, turboZ));
  exh.add(mesh(cylX(0.03, 0.05, 20), m.steel, tx - 0.03, turboY, turboZ));
  const comp = new THREE.TorusGeometry(0.06, 0.028, 16, 32);
  comp.rotateY(Math.PI / 2);
  exh.add(mesh(comp, m.alu, tx - 0.085, turboY, turboZ));
  exh.add(mesh(cylX(0.05, 0.05, 24), m.alu, tx - 0.085, turboY, turboZ));
  exh.add(mesh(cylX(0.038, 0.05, 24), m.alu, tx - 0.13, turboY, turboZ));
  // VTG actuator can
  exh.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.025, 20), m.bracket, tx - 0.03, turboY + 0.08, turboZ + 0.03));
  // downpipe
  exh.add(tube([[tx + 0.06, turboY, turboZ], [tx + 0.14, turboY - 0.02, turboZ], [tx + 0.2, turboY - 0.15, turboZ - 0.02], [tx + 0.22, -0.25, turboZ - 0.03]], 0.03, m.exhaust, 24));

  // boost hoses (blue silicone): compressor → intercooler (off-scene, down) and back to the intake
  const hoses = shell('hoses');
  hoses.add(tube([[tx - 0.14, turboY, turboZ], [tx - 0.2, turboY - 0.02, turboZ + 0.02], [-halfLen + 0.02, turboY - 0.1, turboZ], [-halfLen - 0.04, -0.15, turboZ - 0.05]], 0.026, m.hose, 32));
  hoses.add(tube([[-halfLen - 0.04, -0.12, -0.32], [-halfLen - 0.02, deckY - 0.05, -0.3], [-halfLen + 0.0, deckY + 0.04, -0.22], [-halfLen + 0.04, deckY + 0.04, -0.18]], 0.026, m.hose, 32));
  // air intake to compressor
  hoses.add(tube([[tx - 0.15, turboY, turboZ], [tx - 0.2, turboY + 0.06, turboZ + 0.04], [-halfLen + 0.02, deckY + 0.08, turboZ + 0.06], [-halfLen - 0.1, deckY + 0.1, turboZ + 0.08]], 0.03, m.rubber, 32));
  // engine mounts
  const mounts = shell('mounts');
  for (const x of [-halfLen + 0.05, halfLen - 0.05]) {
    mounts.add(mesh(new THREE.BoxGeometry(0.05, 0.03, 0.3), m.bracket, x, -0.06, 0));
  }
}

function buildInternals(root: THREE.Group, def: EngineDefinition, k: Kinematics, m: Mats, deckY: number): void {
  const n = def.cylinders;
  const bore = def.bore;
  // crankshaft: main journals, webs and pins. Cylinder i's pin sits at local angle -tdcOffset.
  const crank = new THREE.Group();
  crank.name = N.crankshaft;
  const s = k.boreSpacing;
  for (let j = 0; j <= n; j++) {
    crank.add(mesh(cylX(0.027, 0.024, 16), m.steel, k.cylX(0) - s / 2 + j * s, 0, 0));
  }
  for (let i = 0; i < n; i++) {
    const a = (-k.tdcOffsets[i] * Math.PI) / 180;
    const py = k.crankRadius * Math.cos(a);
    const pz = k.crankRadius * Math.sin(a);
    const x = k.cylX(i);
    crank.add(mesh(cylX(0.024, 0.026, 16), m.steel, x, py, pz));
    for (const side of [-1, 1]) {
      const web = new THREE.Mesh(new THREE.BoxGeometry(0.014, k.crankRadius + 0.06, 0.07), m.rod);
      web.position.set(x + side * 0.021, py / 2 - Math.cos(a) * 0.012, pz / 2 - Math.sin(a) * 0.012);
      web.rotation.x = a;
      crank.add(web);
    }
  }
  crank.add(mesh(cylX(0.02, 0.06, 16), m.steel, k.cylX(n - 1) + s / 2 + 0.03, 0, 0));
  root.add(crank);

  // pistons + conrods in the crank-0° pose
  for (let i = 0; i < n; i++) {
    const x = k.cylX(i);
    const pinY = k.pistonPinY(0, i);
    const piston = new THREE.Group();
    piston.name = N.piston(i + 1);
    piston.position.set(x, pinY, 0);
    piston.add(mesh(new THREE.CylinderGeometry(bore / 2 - 0.001, bore / 2 - 0.001, 0.058, 24), m.piston, 0, 0.016, 0));
    // bowl (diesel piston) hint
    piston.add(mesh(new THREE.CylinderGeometry(0.022, 0.018, 0.004, 20), m.rod, 0, 0.0455, 0));
    root.add(piston);

    const rod = new THREE.Group();
    rod.name = N.conrod(i + 1);
    rod.position.set(x, pinY, 0);
    rod.add(mesh(new THREE.BoxGeometry(0.016, k.conrod, 0.01), m.rod, 0, -k.conrod / 2, 0));
    rod.add(mesh(cylX(0.034, 0.02, 16), m.rod, 0, -k.conrod, 0));
    rod.add(mesh(cylX(0.014, 0.02, 12), m.rod, 0, 0, 0));
    root.add(rod);

    // valves (closed = rest pose), intake −Z, exhaust +Z
    for (const [kind, z] of [['in', -0.019], ['ex', 0.019]] as const) {
      const v = new THREE.Group();
      v.name = kind === 'in' ? N.valveIn(i + 1) : N.valveEx(i + 1);
      v.position.set(x + (kind === 'in' ? -0.01 : 0.01), deckY + 0.002, z);
      v.add(mesh(new THREE.CylinderGeometry(kind === 'in' ? 0.0155 : 0.0135, 0.008, 0.004, 20), m.valve, 0, 0.002, 0));
      v.add(mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 0.1, 8), m.valve, 0, 0.052, 0));
      root.add(v);
    }
    // unit injector (static) between the valves
    root.add(mesh(new THREE.CylinderGeometry(0.009, 0.007, 0.11, 12), m.injector, x, deckY + 0.06, 0.0));
  }
  // camshaft with lobes (single OHC, drives valves and unit injectors)
  const cam = new THREE.Group();
  cam.name = N.camshaft;
  cam.position.set(0, deckY + 0.105, 0);
  cam.add(mesh(cylX(0.014, n * s + 0.04, 16), m.steel));
  for (let i = 0; i < n; i++) {
    for (const off of [-0.02, 0, 0.02]) {
      const lobe = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.042, 0.026), m.steel);
      lobe.position.x = k.cylX(i) + off;
      lobe.rotation.x = (-k.tdcOffsets[i] * Math.PI) / 360 + off * 40;
      cam.add(lobe);
    }
  }
  root.add(cam);
}
