import * as THREE from 'three';
import type { EngineDefinition } from '../../data/engines/types';
import { GLB_NODE_NAMES as N } from '../engine-visual';
import { Kinematics } from '../kinematics';
import { cylX, instanced, lathe, mesh, rbox, sweep, tube, twoCircleHull, volute, voluteAim, type V3 } from './geom';
import { engineMaterials, type EngineMats } from './materials';
import { mergeStatic } from './merge';
import { isNA } from '../../data/engines/firing';

/**
 * Prozeduraler V-Diesel (V6 / V8, 90°) aus den Motordaten: zwei geneigte Zylinderbänke,
 * DOHC-Köpfe mit 4 Ventilen, Common-Rail- oder Verteilerpumpen-Einspritzung, Turbo hinten im V
 * (V6) bzw. zwei Register-Turbos im heißen V (V8) und E-Verdichter.
 * Knoten-Namen folgen der GLB-Konvention: Kolben/Pleuel/Ventile liegen in je einer um den halben
 * Bankwinkel gedrehten Gruppe, die Rig-Kinematik (lokal +Y = Zylinderachse) bleibt unverändert.
 */

interface Ctx {
  def: EngineDefinition;
  k: Kinematics;
  m: EngineMats;
  root: THREE.Group;
  n: number;
  /** cylinders per bank */
  nb: number;
  /** bank tilt (rad) for bank 0 / 1 */
  tilt: [number, number];
  /** cylinder x per cylinder index (0-based) */
  xs: number[];
  /** bank index per cylinder */
  bankOf: number[];
  spacing: number;
  halfLen: number;
  deckY: number;
  /** exhaust inside the V (hot V, V8 biturbo) */
  hotV: boolean;
}

export function buildVEngine(def: EngineDefinition): THREE.Group {
  const k = new Kinematics(def);
  const root = new THREE.Group();
  root.name = 'engine';
  const n = def.cylinders;
  const banks = def.banks ?? [Array.from({ length: n / 2 }, (_, i) => i + 1), Array.from({ length: n / 2 }, (_, i) => i + 1 + n / 2)];
  const nb = banks[0].length;
  const beta = ((def.bankAngle ?? 90) * Math.PI) / 180;
  const spacing = def.bore + 0.0115;
  const stagger = 0.024;
  const xs: number[] = [];
  const bankOf: number[] = [];
  for (let c = 1; c <= n; c++) {
    const b = banks.findIndex((list) => list.includes(c));
    const j = banks[b].indexOf(c);
    bankOf.push(b);
    // cylinder 1 at the front (+X, timing end) like the inline model; bank 1 staggered by a rod width
    xs.push(((nb - 1) / 2 - j) * spacing + (b === 0 ? stagger / 2 : -stagger / 2));
  }
  const halfLen = (nb * spacing) / 2 + stagger / 2 + 0.035;
  const c: Ctx = {
    def, k, m: engineMaterials(), root, n, nb, tilt: [beta / 2, -beta / 2], xs, bankOf, spacing, halfLen,
    deckY: k.crankRadius + k.conrod + 0.047, hotV: !!def.turbo2,
  };
  buildBlock(c);
  buildHeads(c);
  buildFront(c);
  buildRear(c);
  buildIntake(c);
  buildExhaust(c);
  buildInternals(c);
  const moving = new Set<string>([N.flywheel, N.vtgRod, N.turboWheel]);
  for (const ch of root.children) if (ch.name.startsWith(N.shellPrefix)) mergeStatic(ch, (o) => moving.has(o.name));
  const rigid: THREE.Object3D[] = [];
  root.traverse((o) => {
    if (/^camshaft(_\d)?$/.test(o.name) || o.name === N.crankshaft || /^(piston|conrod)_\d+$/.test(o.name)) rigid.push(o);
  });
  for (const o of rigid) mergeStatic(o);
  return root;
}

function shell(c: Ctx, name: string): THREE.Group {
  const g = new THREE.Group();
  g.name = `${N.shellPrefix}${name}`;
  c.root.add(g);
  return g;
}

/** group rotated into bank b (local +Y = cylinder axis) */
function bankGroup(c: Ctx, parent: THREE.Object3D, b: number): THREE.Group {
  const g = new THREE.Group();
  g.rotation.x = c.tilt[b];
  parent.add(g);
  return g;
}

/** outer side of bank b in its local frame (+1 = local +Z) */
const outer = (b: number) => (b === 0 ? 1 : -1);

/** world position of a point given in bank-local coordinates */
function toWorld(c: Ctx, b: number, p: V3): V3 {
  const t = c.tilt[b];
  return [p[0], p[1] * Math.cos(t) - p[2] * Math.sin(t), p[1] * Math.sin(t) + p[2] * Math.cos(t)];
}

function bankX(c: Ctx, b: number): { x0: number; x1: number; mid: number } {
  const list = c.xs.filter((_, i) => c.bankOf[i] === b);
  const x0 = Math.min(...list) - c.spacing / 2 - 0.012;
  const x1 = Math.max(...list) + c.spacing / 2 + 0.012;
  return { x0, x1, mid: (x0 + x1) / 2 };
}

// ------------------------------------------------------------------ block, crankcase, oil pan

function buildBlock(c: Ctx): void {
  const { m, deckY, halfLen, def } = c;
  const g = shell(c, 'block');
  const L = halfLen * 2;
  const W = def.bore + 0.05;
  for (let b = 0; b < 2; b++) {
    const bg = bankGroup(c, g, b);
    const { x0, x1, mid } = bankX(c, b);
    const len = x1 - x0;
    const bottom = 0.07;
    const H = deckY - bottom;
    bg.add(mesh(rbox(len, H, W, 0.012, 4), m.castIron, [mid, bottom + H / 2, 0]));
    bg.add(mesh(rbox(len + 0.006, 0.012, W + 0.012, 0.004, 2), m.castIron, [mid, deckY - 0.007, 0]));
    // water jacket bulges on the outer side
    const cap = new THREE.CapsuleGeometry(0.036, 0.09, 6, 18);
    for (let i = 0; i < c.n; i++) if (c.bankOf[i] === b) bg.add(mesh(cap, m.castIron, [c.xs[i], deckY - 0.095, outer(b) * (W / 2 - 0.012)]));
  }
  // crankcase (lower block) below the banks + skirt ribs
  const bottom = -0.07;
  const cw = 0.27;
  g.add(mesh(rbox(L, 0.2, cw, 0.02, 4), m.castIron, [0, bottom + 0.1, 0]));
  g.add(mesh(rbox(L + 0.004, 0.014, cw + 0.014, 0.005, 2), m.castIron, [0, bottom + 0.007, 0]));
  const ribs: { p: V3 }[] = [];
  for (let i = 0; i <= c.nb; i++) {
    const x = -halfLen + 0.035 + i * ((L - 0.07) / c.nb);
    for (const z of [-cw / 2, cw / 2]) ribs.push({ p: [x, 0.02, z] });
  }
  g.add(instanced(rbox(0.01, 0.17, 0.018, 0.004, 2), m.castIron, ribs));
  // engine mounts (stand brackets at x ±0.136, z ±0.155)
  for (const x of [-0.136, 0.136]) {
    for (const z of [-1, 1]) {
      g.add(mesh(rbox(0.06, 0.06, 0.05, 0.012, 3), m.castAlu, [x, -0.02, z * 0.14]));
      g.add(mesh(cylX(0.012, 0.075, 16), m.zinc, [x, -0.02, z * 0.155]));
    }
  }
  const pan = shell(c, 'oilpan');
  pan.add(mesh(rbox(L - 0.006, 0.016, cw - 0.004, 0.006, 2), m.castAlu, [0, bottom - 0.008, 0]));
  pan.add(mesh(rbox(L - 0.03, 0.11, cw - 0.05, 0.026, 4), m.castAlu, [0, bottom - 0.066, 0]));
  const fins: { p: V3 }[] = [];
  for (let i = 0; i < 13; i++) fins.push({ p: [-L / 2 + 0.05 + i * ((L - 0.1) / 12), bottom - 0.12, 0] });
  pan.add(instanced(rbox(0.006, 0.014, cw - 0.08, 0.003, 2), m.castAlu, fins));
  pan.add(mesh(cylX(0.009, 0.012, 6), m.zinc, [halfLen - 0.03, bottom - 0.11, 0.05]));
}

// ------------------------------------------------------------------ heads, cam covers, gaskets

function buildHeads(c: Ctx): void {
  const { m, deckY, def } = c;
  const g = shell(c, 'head');
  const gasket = new THREE.Group();
  gasket.name = N.gasket;
  c.root.add(gasket);
  const W = def.bore + 0.07;
  const cr = def.injection.system.startsWith('common-rail');
  for (let b = 0; b < 2; b++) {
    const bg = bankGroup(c, g, b);
    const { x0, x1, mid } = bankX(c, b);
    const len = x1 - x0;
    bg.add(mesh(rbox(len, 0.085, W, 0.01, 3), m.castAlu, [mid, deckY + 0.0425, 0]));
    // cam cover: plastic with longitudinal ribs + oil filler on bank 0
    bg.add(mesh(rbox(len - 0.01, 0.045, W - 0.012, 0.018, 4), m.plastic, [mid, deckY + 0.105, 0]));
    const r: { p: V3 }[] = [];
    for (let i = 0; i < 5; i++) r.push({ p: [mid, deckY + 0.129, -W / 2 + 0.02 + i * ((W - 0.04) / 4)] });
    bg.add(instanced(rbox(len - 0.05, 0.004, 0.004, 0.0015, 1), m.plasticGloss, r));
    if (b === 0) bg.add(mesh(lathe([[0, 0], [0.02, 0], [0.022, 0.01], [0.02, 0.02], [0, 0.02]], 24), m.orangeCap, [x1 - 0.05, deckY + 0.126, 0.01]));
    // head bolts along both sides
    const hb: { p: V3 }[] = [];
    for (let i = 0; i <= c.nb; i++) {
      const x = x0 + 0.012 + i * ((len - 0.024) / c.nb);
      for (const z of [-W / 2 + 0.006, W / 2 - 0.006]) hb.push({ p: [x, deckY + 0.087, z] });
    }
    bg.add(instanced(new THREE.CylinderGeometry(0.0065, 0.0065, 0.008, 6), m.blackOxide, hb));
    // injector rail (common rail) / high-pressure lines (VP44) on the inner side of the cover
    const inner = -outer(b);
    if (cr) {
      bg.add(mesh(cylX(0.011, len - 0.06, 16), m.forged, [mid, deckY + 0.14, inner * 0.012]));
      for (let i = 0; i < c.n; i++) {
        if (c.bankOf[i] !== b) continue;
        bg.add(mesh(tube([[c.xs[i], deckY + 0.14, inner * 0.012], [c.xs[i], deckY + 0.15, inner * 0.002], [c.xs[i], deckY + 0.13, 0]], 0.003), m.zinc));
      }
    } else {
      for (let i = 0; i < c.n; i++) {
        if (c.bankOf[i] !== b) continue;
        bg.add(mesh(tube([[c.xs[i], deckY + 0.13, 0], [c.xs[i], deckY + 0.15, inner * 0.03], [c.xs[i] * 0.6, deckY + 0.16, inner * 0.07], [0, deckY + 0.13, inner * 0.11]], 0.003), m.zinc));
      }
    }
    // gasket plate (marked when damaged)
    const gg = bankGroup(c, gasket, b);
    gg.add(mesh(rbox(len, 0.0012, W - 0.01, 0.0005, 1), m.gasket, [mid, deckY - 0.0001, 0]));
  }
}

// ------------------------------------------------------------------ front (timing + accessories), rear (bell, flywheel)

function buildFront(c: Ctx): void {
  const { m, halfLen, deckY, def } = c;
  const g = shell(c, 'front');
  const chain = def.valvetrainDrive === 'chain';
  // cover between and over both banks
  const h = deckY + 0.08;
  const shape = new THREE.Shape();
  const top = h * Math.cos(c.tilt[0]);
  const wTop = h * Math.sin(c.tilt[0]) + 0.08;
  shape.moveTo(-0.13, -0.05);
  shape.lineTo(-wTop, top);
  shape.lineTo(-wTop + 0.09, top + 0.04);
  shape.lineTo(0, 0.15);
  shape.lineTo(wTop - 0.09, top + 0.04);
  shape.lineTo(wTop, top);
  shape.lineTo(0.13, -0.05);
  shape.lineTo(0, -0.1);
  shape.lineTo(-0.13, -0.05);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.03, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 2 });
  geo.rotateY(Math.PI / 2);
  g.add(mesh(geo, chain ? m.castAlu : m.plastic, [halfLen + 0.004, 0, 0]));
  // crank pulley + accessory belt, alternator, AC compressor
  const pulley = lathe([[0.02, -0.02], [0.085, -0.02], [0.088, -0.015], [0.088, 0.015], [0.085, 0.02], [0.02, 0.02]], 40);
  pulley.rotateZ(-Math.PI / 2);
  g.add(mesh(pulley, m.blackOxide, [halfLen + 0.06, 0, 0]));
  g.add(mesh(cylX(0.022, 0.012, 6), m.zinc, [halfLen + 0.082, 0, 0]));
  const alt = new THREE.Group();
  alt.position.set(halfLen - 0.02, 0.2, 0.22);
  alt.add(mesh(cylX(0.06, 0.1, 28), m.castAlu));
  alt.add(mesh(cylX(0.03, 0.02, 20), m.blackOxide, [0.07, 0, 0]));
  g.add(alt);
  const ac = new THREE.Group();
  ac.position.set(halfLen - 0.03, -0.02, -0.2);
  ac.add(mesh(cylX(0.055, 0.12, 28), m.castAlu));
  ac.add(mesh(cylX(0.045, 0.02, 20), m.blackOxide, [0.075, 0, 0]));
  g.add(ac);
  const pts: V3[] = [[halfLen + 0.07, 0.088, 0], [halfLen + 0.07, 0.23, 0.2], [halfLen + 0.07, 0.17, 0.26], [halfLen + 0.07, -0.04, 0.09]];
  g.add(mesh(tube(pts, 0.004, 120, 8), m.belt));
  g.add(mesh(tube([[halfLen + 0.07, -0.085, 0], [halfLen + 0.07, -0.06, -0.15], [halfLen + 0.07, 0.03, -0.25], [halfLen + 0.07, 0.07, -0.05]], 0.004, 120, 8), m.belt));
  // breather (blow-by smoke leaves here)
  const br = new THREE.Object3D();
  br.name = N.smokeBreather;
  br.position.set(halfLen - 0.08, deckY + 0.16, 0);
  c.root.add(br);
}

function buildRear(c: Ctx): void {
  const { m, halfLen } = c;
  const bell = shell(c, 'bell');
  const geo = lathe([[0.2, 0], [0.215, 0.012], [0.21, 0.03], [0.17, 0.04], [0.06, 0.045], [0, 0.045]], 48);
  geo.rotateZ(Math.PI / 2);
  bell.add(mesh(geo, m.castAlu, [-halfLen, 0, 0]));
  bell.add(instanced(cylX(0.006, 0.014, 6), m.zinc, Array.from({ length: 10 }, (_, i) => {
    const a = (i / 10) * Math.PI * 2;
    return { p: [-halfLen - 0.012, Math.cos(a) * 0.197, Math.sin(a) * 0.197] as V3 };
  })));
  const fw = new THREE.Group();
  fw.name = N.flywheel;
  fw.position.set(-halfLen - 0.04, 0, 0);
  fw.add(mesh(cylX(0.15, 0.03, 48), m.steel));
  fw.add(instanced(cylX(0.008, 0.032, 8), m.blackOxide, Array.from({ length: 6 }, (_, i) => {
    const a = (i / 6) * Math.PI * 2;
    return { p: [0, Math.cos(a) * 0.05, Math.sin(a) * 0.05] as V3 };
  })));
  bell.add(fw);
}

// ------------------------------------------------------------------ intake

function buildIntake(c: Ctx): void {
  const { m, deckY, halfLen, hotV } = c;
  const g = shell(c, 'intake');
  if (!hotV) {
    // plenum in the V with one runner per cylinder into the inner side of each head
    const py = deckY * Math.cos(c.tilt[0]) + 0.1;
    g.add(mesh(rbox(halfLen * 2 - 0.16, 0.07, 0.11, 0.03, 4), m.castAlu, [0.02, py, 0]));
    for (let i = 0; i < c.n; i++) {
      const b = c.bankOf[i];
      const port = toWorld(c, b, [c.xs[i], deckY + 0.045, -outer(b) * 0.055]);
      g.add(mesh(tube([[c.xs[i], py - 0.02, outer(b) * 0.03], [c.xs[i], port[1] + 0.03, port[2] * 0.7], port], 0.017, 200, 14), m.castAlu));
    }
    // throttle / EGR flap at the front, pipe from the intercooler
    g.add(mesh(cylX(0.034, 0.05, 28), m.blastAlu, [halfLen - 0.12, py, 0]));
    g.add(mesh(rbox(0.05, 0.05, 0.05, 0.01, 2), m.connector, [halfLen - 0.12, py + 0.05, 0.02]));
    if (isNA(c.def)) {
      // air filter box in front of the engine instead of the intercooler pipe
      const box: V3 = [halfLen + 0.16, py + 0.02, 0.22];
      g.add(mesh(rbox(0.16, 0.09, 0.2, 0.02, 3), m.blackOxide, box));
      g.add(mesh(rbox(0.17, 0.012, 0.21, 0.005, 1), m.rubber, [box[0], box[1] + 0.03, box[2]]));
      g.add(mesh(tube([[halfLen - 0.1, py, 0], [halfLen + 0.02, py + 0.02, 0.04], [box[0] - 0.04, box[1], box[2] - 0.11]], 0.032, 120, 18), m.rubber));
    } else g.add(mesh(tube([[halfLen - 0.1, py, 0], [halfLen + 0.02, py + 0.02, 0.05], [halfLen + 0.1, py - 0.05, 0.25], [halfLen + 0.05, 0.05, 0.36]], 0.03, 120, 18), m.rubber));
  } else {
    // hot V: intake manifolds on the outer sides of the banks, fed from a common throttle at the front
    for (let b = 0; b < 2; b++) {
      const { x0, x1, mid } = bankX(c, b);
      const pl = toWorld(c, b, [mid, deckY + 0.03, outer(b) * 0.11]);
      g.add(mesh(sweep((t, o) => o.set(x0 + 0.02 + (x1 - x0 - 0.04) * t, pl[1], pl[2]), () => 0.032, 30, 20), m.castAlu));
      for (let i = 0; i < c.n; i++) {
        if (c.bankOf[i] !== b) continue;
        const port = toWorld(c, b, [c.xs[i], deckY + 0.045, outer(b) * 0.06]);
        g.add(mesh(tube([[c.xs[i], pl[1], pl[2]], port], 0.015, 200, 12), m.castAlu));
      }
      g.add(mesh(tube([[x1 - 0.02, pl[1], pl[2]], [halfLen + 0.04, pl[1] + 0.05, pl[2] * 0.8], [halfLen + 0.07, deckY + 0.12, 0]], 0.03, 120, 18), m.blastAlu));
    }
    g.add(mesh(cylX(0.04, 0.06, 28), m.blastAlu, [halfLen + 0.08, deckY + 0.12, 0]));
  }
  // electric compressor (4.0 TDI) at the front, next to the intake
  if (c.def.eBooster) {
    const e = shell(c, 'ebooster');
    const p: V3 = [halfLen + 0.02, deckY + 0.03, 0.3];
    e.add(mesh(cylX(0.045, 0.11, 28), m.blackOxide, p));
    e.add(mesh(cylX(0.05, 0.03, 28), m.blastAlu, [p[0] + 0.07, p[1], p[2]]));
    const sn = volute(0.05, 0.01, 0.01, 0.022, 0.03, 1);
    e.add(mesh(sn, m.blastAlu, [p[0] + 0.07, p[1], p[2]]));
    e.add(mesh(rbox(0.03, 0.03, 0.04, 0.006, 2), m.connector, [p[0] - 0.02, p[1] + 0.05, p[2]]));
    e.add(mesh(tube([[p[0] + 0.07, p[1] + 0.06, p[2] - 0.02], [p[0] + 0.07, deckY + 0.1, 0.2], [halfLen + 0.07, deckY + 0.12, 0.03]], 0.026, 120, 16), m.rubber));
  }
}

// ------------------------------------------------------------------ exhaust + turbo(s)

function buildTurbo(c: Ctx, shellName: string, p: V3, main: boolean, compDir: number, dpSide = 0): void {
  const { m } = c;
  const t = shell(c, shellName);
  const [tx, ty, tz] = p;
  t.add(mesh(cylX(0.03, 0.05, 28), m.castIron, [tx, ty, tz]));
  // turbine side (+X·compDir reversed), compressor side
  const tdx = -compDir * 0.05;
  const cdx = compDir * 0.055;
  const tv = volute(0.042, 0.012, 0.011, 0.028, 0.03, 1);
  tv.rotateX(voluteAim(0.042, 0.012, 0.03, 1, 1, 0));
  t.add(mesh(tv, m.hotIron, [tx + tdx, ty, tz]));
  t.add(mesh(cylX(0.044, 0.036, 32), m.hotIron, [tx + tdx, ty, tz]));
  t.add(mesh(cylX(0.032, 0.04, 28, 0.028), m.hotIron, [tx + tdx * 1.7, ty, tz]));
  const cv = volute(0.048, 0.014, 0.012, 0.03, 0.05, -1);
  cv.rotateX(voluteAim(0.048, 0.014, 0.05, -1, -0.3, 1));
  t.add(mesh(cv, m.blastAlu, [tx + cdx, ty, tz]));
  t.add(mesh(cylX(0.044, 0.03, 40), m.blastAlu, [tx + cdx, ty, tz]));
  const bell = lathe([[0.03, 0], [0.034, 0], [0.034, 0.04], [0.039, 0.046], [0.036, 0.05], [0.03, 0.044]], 40);
  bell.rotateZ(compDir > 0 ? -Math.PI / 2 : Math.PI / 2);
  t.add(mesh(bell, m.blastAlu, [tx + cdx + compDir * 0.017, ty, tz]));
  // VTG actuator can
  const can = lathe([[0, 0], [0.03, 0], [0.032, 0.006], [0.032, 0.016], [0.026, 0.026], [0.012, 0.03], [0, 0.03]], 28);
  can.rotateZ(Math.PI / 2);
  t.add(mesh(can, m.blackOxide, [tx - 0.02, ty + 0.07, tz + 0.03]));
  if (main) {
    const wheel = new THREE.Group();
    wheel.name = N.turboWheel;
    wheel.position.set(tx + cdx + compDir * 0.03, ty, tz);
    const hub = lathe([[0, 0.03], [0.006, 0.028], [0.014, 0.008], [0.026, 0], [0, 0]], 24);
    hub.rotateZ(compDir > 0 ? -Math.PI / 2 : Math.PI / 2);
    wheel.add(mesh(hub, m.brushed));
    wheel.add(instanced(rbox(0.026, 0.0016, 0.022, 0.0007, 1), m.brushed, Array.from({ length: 12 }, (_, i) => {
      const a = (i / 12) * Math.PI * 2;
      return { p: [compDir * 0.012, Math.cos(a) * 0.013, Math.sin(a) * 0.013] as V3, r: [a, 0.35, 0] as V3 };
    })));
    t.add(wheel);
    const rod = new THREE.Group();
    rod.name = N.vtgRod;
    rod.position.set(tx - 0.02, ty + 0.07, tz + 0.03);
    rod.add(mesh(cylX(0.0028, 0.07, 8), m.zinc, [0.035, 0, 0]));
    t.add(rod);
  }
  // downpipe towards the floor (extraction)
  const dx = tx + tdx * 1.7;
  const out = new THREE.Object3D();
  if (main) {
    out.name = 'exhaust_out';
    t.add(out);
  }
  if (dpSide === 0) {
    t.add(mesh(tube([[dx, ty, tz], [dx - compDir * 0.06, ty - 0.02, tz], [dx - compDir * 0.1, ty - 0.15, tz + 0.12], [dx - compDir * 0.12, -0.33, tz + 0.3]], 0.03, 140, 18), m.stainless));
    out.position.set(dx - compDir * 0.12, -0.36, tz + 0.3);
  } else {
    // hot V: up out of the valley, over the outer head, then down beside the block
    const zo = Math.abs(toWorld(c, 0, [0, c.deckY + 0.13, outer(0) * 0.14])[2]) + 0.05;
    const s = dpSide;
    t.add(mesh(tube([[dx, ty, tz], [dx, ty + 0.06, s * 0.08], [dx, ty + 0.06, s * zo * 0.8], [dx, ty - 0.06, s * zo], [dx, -0.15, s * (zo + 0.02)], [dx, -0.33, s * (zo + 0.04)]], 0.03, 160, 18), m.stainless));
    out.position.set(dx, -0.36, s * (zo + 0.04));
  }
}

function buildExhaust(c: Ctx): void {
  const { m, deckY, halfLen, hotV } = c;
  const g = shell(c, 'exhaust');
  const side = (b: number) => (hotV ? -outer(b) : outer(b));
  const logs: V3[][] = [];
  for (let b = 0; b < 2; b++) {
    const { x0, x1 } = bankX(c, b);
    const lz = side(b) * (c.def.bore / 2 + 0.07);
    const ly = deckY + 0.01;
    const a = toWorld(c, b, [x0 + 0.02, ly, lz]);
    const e = toWorld(c, b, [x1 - 0.02, ly, lz]);
    g.add(mesh(sweep((t, o) => o.set(a[0] + (e[0] - a[0]) * t, a[1], a[2]), (t) => 0.02 + 0.004 * Math.sin(Math.PI * t), 40, 18), m.hotIron));
    for (let i = 0; i < c.n; i++) {
      if (c.bankOf[i] !== b) continue;
      const port = toWorld(c, b, [c.xs[i], deckY + 0.045, side(b) * (c.def.bore / 2 + 0.03)]);
      g.add(mesh(tube([port, [c.xs[i], (port[1] + a[1]) / 2, (port[2] + a[2]) / 2], [c.xs[i], a[1], a[2]]], 0.016, 200, 12), m.hotIron));
    }
    logs.push([a, e]);
  }
  if (isNA(c.def)) {
    // naturally aspirated (Builder): each bank's manifold straight down into its own downpipe
    for (let b = 0; b < 2; b++) {
      const a = logs[b][0];
      const s = Math.sign(a[2]) || 1;
      const dp: V3[] = [a, [a[0] - 0.03, a[1] - 0.06, a[2] + s * 0.04], [a[0] - 0.05, -0.15, a[2] + s * 0.07], [a[0] - 0.06, -0.33, a[2] + s * 0.09]];
      g.add(mesh(tube(dp, 0.026, 140, 18), m.stainless));
      if (b === 0) {
        const out = new THREE.Object3D();
        out.name = 'exhaust_out';
        out.position.set(a[0] - 0.06, -0.36, a[2] + s * 0.09);
        g.add(out);
      }
    }
  } else if (!hotV) {
    // one turbo behind the V (above the bell housing); both manifolds run back to it
    const tp: V3 = [-halfLen + 0.02, deckY * Math.cos(c.tilt[0]) + 0.12, 0];
    for (let b = 0; b < 2; b++) {
      const a = logs[b][0];
      g.add(mesh(tube([a, [a[0] - 0.05, a[1] + 0.02, a[2] * 1.05], [tp[0] - 0.04, tp[1] - 0.06, a[2] * 0.5], [tp[0] - 0.05, tp[1] - 0.02, b === 0 ? 0.03 : -0.03]], 0.024, 150, 16), m.hotIron));
    }
    buildTurbo(c, 'turbo', tp, true, 1);
  } else {
    // hot V: two register turbos in the V, each fed by both banks' inner manifolds
    const y = deckY * Math.cos(c.tilt[0]) + 0.06;
    const t1: V3 = [0.11, y, 0];
    const t2: V3 = [-0.13, y, 0];
    for (let b = 0; b < 2; b++) {
      const [a, e] = logs[b];
      const mid: V3 = [(a[0] + e[0]) / 2, a[1], a[2]];
      g.add(mesh(tube([mid, [mid[0], y - 0.04, a[2] * 0.4], [t1[0] - 0.04, y - 0.03, 0]], 0.022, 150, 14), m.hotIron));
      g.add(mesh(tube([mid, [mid[0] - 0.05, y - 0.04, a[2] * 0.4], [t2[0] + 0.04, y - 0.03, 0]], 0.022, 150, 14), m.hotIron));
    }
    buildTurbo(c, 'turbo', t1, true, 1, 1);
    buildTurbo(c, 'turbo2', t2, false, -1, -1);
  }
}

// ------------------------------------------------------------------ internals (moving parts)

function buildInternals(c: Ctx): void {
  const { m, k, n, deckY, halfLen, def } = c;
  const bore = def.bore;
  // crankshaft: main journals, one pin per cylinder at its own angle (split pins on the V6)
  const crank = new THREE.Group();
  crank.name = N.crankshaft;
  for (let j = 0; j <= c.nb; j++) crank.add(mesh(cylX(0.03, 0.024, 20), m.steel, [halfLen - 0.035 - j * ((2 * halfLen - 0.07) / c.nb), 0, 0]));
  for (let i = 0; i < n; i++) {
    // pin direction at crank 0: cylinder i is at local phi = −tdcOffset, plus the bank tilt
    const a = (-k.tdcOffsets[i] * Math.PI) / 180 + c.tilt[c.bankOf[i]];
    const py = k.crankRadius * Math.cos(a);
    const pz = k.crankRadius * Math.sin(a);
    crank.add(mesh(cylX(0.026, 0.022, 20), m.steel, [c.xs[i], py, pz]));
    const web = twoCircleHull([0, 0], 0.06, [pz, py], 0.032);
    const geo = new THREE.ExtrudeGeometry(web, { depth: 0.011, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 2, curveSegments: 24 });
    geo.rotateY(Math.PI / 2);
    crank.add(mesh(geo, m.forged, [c.xs[i] + (c.bankOf[i] === 0 ? 0.012 : -0.023), 0, 0]));
  }
  crank.add(mesh(cylX(0.036, 0.03, 24), m.forged, [halfLen + 0.02, 0, 0]));
  c.root.add(crank);

  const R = bore / 2 - 0.0006;
  const pistonGeo = lathe([[0.0, 0.034], [0.014, 0.035], [0.021, 0.043], [R, 0.045], [R, 0.041], [R - 0.0018, 0.041], [R - 0.0018, 0.038], [R, 0.038], [R, 0.032], [R - 0.0018, 0.032], [R - 0.0018, 0.029], [R, 0.029], [R, -0.015], [R - 0.004, -0.015]], 36);
  const rodGeo = new THREE.ExtrudeGeometry(twoCircleHull([0, 0], 0.014, [0, -k.conrod], 0.034), { depth: 0.02, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 2, curveSegments: 20 });
  rodGeo.rotateY(Math.PI / 2);
  rodGeo.translate(-0.01, 0, 0);
  const valveGeo = (head: number) => lathe([[0, 0], [head, 0], [head, 0.0015], [0.004, 0.007], [0.003, 0.011], [0.003, 0.09], [0, 0.09]], 18);
  const bankInt = [new THREE.Group(), new THREE.Group()];
  for (let b = 0; b < 2; b++) {
    bankInt[b].rotation.x = c.tilt[b];
    c.root.add(bankInt[b]);
  }
  const cr = def.injection.system.startsWith('common-rail');
  for (let i = 0; i < n; i++) {
    const bg = bankInt[c.bankOf[i]];
    const x = c.xs[i];
    const pinY = k.pistonPinY(0, i);
    const piston = new THREE.Group();
    piston.name = N.piston(i + 1);
    piston.position.set(x, pinY, 0);
    piston.add(mesh(pistonGeo, m.piston));
    piston.add(mesh(cylX(0.012, bore - 0.01, 16), m.steel));
    bg.add(piston);
    const rod = new THREE.Group();
    rod.name = N.conrod(i + 1);
    rod.position.set(x, pinY, 0);
    rod.add(mesh(rodGeo, m.forged));
    bg.add(rod);
    // 4 valves: intake towards the inlet side, exhaust towards the exhaust side
    const ex = (c.hotV ? -outer(c.bankOf[i]) : outer(c.bankOf[i])) * 0.017;
    for (const [kind, z] of [['in', -ex], ['ex', ex]] as const) {
      for (const [kk, dx] of [[1, -0.013], [2, 0.013]] as const) {
        const v = new THREE.Group();
        v.name = kind === 'in' ? N.valveIn(i + 1, kk) : N.valveEx(i + 1, kk);
        v.position.set(x + dx, deckY + 0.002, z);
        v.add(mesh(valveGeo(kind === 'in' ? 0.0135 : 0.012), m.valve));
        bg.add(v);
      }
    }
    // injector in the middle of the 4 valves
    const inj = new THREE.Group();
    inj.position.set(x, deckY, 0);
    inj.add(mesh(lathe([[0, 0], [0.0035, 0], [0.005, 0.02], [0.009, 0.03], [0.009, 0.11], [cr ? 0.012 : 0.009, 0.12], [cr ? 0.012 : 0.009, 0.135], [0, 0.135]], 18), m.injector));
    if (cr) inj.add(mesh(rbox(0.02, 0.016, 0.02, 0.004, 2), m.connector, [0, 0.13, 0.012]));
    bg.add(inj);
  }
  // camshafts: two per bank (DOHC). "camshaft" … "camshaft_4" are animated by the rig.
  const lobe = twoCircleHull([0, 0], 0.016, [0, 0.011], 0.0075);
  let ci = 0;
  for (let b = 0; b < 2; b++) {
    const { x0, x1, mid } = bankX(c, b);
    for (const z of [-0.026, 0.026]) {
      const cam = new THREE.Group();
      cam.name = ci === 0 ? N.camshaft : `${N.camshaft}_${ci + 1}`;
      ci++;
      cam.position.set(0, deckY + 0.075, z);
      cam.add(mesh(cylX(0.012, x1 - x0 - 0.01, 14), m.steel, [mid, 0, 0]));
      for (let i = 0; i < n; i++) {
        if (c.bankOf[i] !== b) continue;
        for (const dx of [-0.013, 0.013]) {
          const geo = new THREE.ExtrudeGeometry(lobe, { depth: 0.009, bevelEnabled: false, curveSegments: 14 });
          geo.rotateY(Math.PI / 2);
          const l = mesh(geo, m.steel, [c.xs[i] + dx - 0.0045, 0, 0]);
          l.rotation.x = (-k.tdcOffsets[i] * Math.PI) / 360 + (z > 0 ? 0.6 : -0.6);
          cam.add(l);
        }
      }
      bankInt[b].add(cam);
    }
  }
}
