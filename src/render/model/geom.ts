import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export type V3 = [number, number, number];

/** rounded box centred at the origin */
export function rbox(w: number, h: number, d: number, r: number, seg = 3): THREE.BufferGeometry {
  return new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4));
}

/** cylinder along X */
export function cylX(r: number, len: number, seg = 24, r2 = r, open = false): THREE.CylinderGeometry {
  const g = new THREE.CylinderGeometry(r2, r, len, seg, 1, open);
  g.rotateZ(-Math.PI / 2);
  return g;
}

/** cylinder along Z */
export function cylZ(r: number, len: number, seg = 24): THREE.CylinderGeometry {
  const g = new THREE.CylinderGeometry(r, r, len, seg);
  g.rotateX(Math.PI / 2);
  return g;
}

export function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, pos: V3 = [0, 0, 0], name = ''): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(pos[0], pos[1], pos[2]);
  if (name) m.name = name;
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

export function curve(points: V3[], tension = 0.5): THREE.CatmullRomCurve3 {
  return new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(p[0], p[1], p[2])), false, 'catmullrom', tension);
}

/** smooth tube along a Catmull-Rom curve through the points */
export function tube(points: V3[], r: number, segPerM = 120, radial = 14): THREE.TubeGeometry {
  const c = curve(points);
  const seg = Math.max(8, Math.round(c.getLength() * segPerM));
  return new THREE.TubeGeometry(c, seg, r, radial, false);
}

/**
 * Generic sweep: a circle of radius r(t) along a path p(t), t = 0..1.
 * Used for snail housings (growing radius along a spiral) and tapered pipes.
 */
export function sweep(path: (t: number, out: THREE.Vector3) => void, radius: (t: number) => number, steps: number, radial = 18, capEnds = true): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const p = new THREE.Vector3();
  const p2 = new THREE.Vector3();
  const tan = new THREE.Vector3();
  let normal = new THREE.Vector3();
  const bin = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    path(t, p);
    path(Math.min(1, t + 1e-3), p2);
    if (t >= 1) {
      path(1 - 1e-3, p2);
      tan.subVectors(p, p2).normalize();
    } else tan.subVectors(p2, p).normalize();
    if (i === 0) {
      // initial normal: any vector perpendicular to the tangent
      tmp.set(0, 1, 0);
      if (Math.abs(tan.dot(tmp)) > 0.9) tmp.set(1, 0, 0);
      normal = new THREE.Vector3().crossVectors(tan, tmp).normalize();
    } else {
      // parallel transport
      normal.sub(tmp.copy(tan).multiplyScalar(normal.dot(tan))).normalize();
    }
    bin.crossVectors(tan, normal).normalize();
    const r = radius(t);
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const cx = Math.cos(a);
      const sx = Math.sin(a);
      const nx = normal.x * cx + bin.x * sx;
      const ny = normal.y * cx + bin.y * sx;
      const nz = normal.z * cx + bin.z * sx;
      pos.push(p.x + nx * r, p.y + ny * r, p.z + nz * r);
      nor.push(nx, ny, nz);
      uv.push(j / radial, t * 4);
    }
  }
  const row = radial + 1;
  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * row + j;
      idx.push(a, a + row, a + 1, a + 1, a + row, a + row + 1);
    }
  }
  if (capEnds) {
    // flat caps with their own vertices and normals pointing out of the tube
    for (const end of [0, steps]) {
      const base = end * row;
      const dirSign = end === 0 ? -1 : 1;
      path(end / steps, p);
      path(end === 0 ? 1e-3 : 1 - 1e-3, p2);
      tan.subVectors(p, p2).normalize(); // points out of the tube at both ends
      const centre = pos.length / 3;
      pos.push(p.x, p.y, p.z);
      nor.push(tan.x, tan.y, tan.z);
      uv.push(0.5, 0.5);
      const first = pos.length / 3;
      for (let j = 0; j <= radial; j++) {
        const q = (base + j) * 3;
        pos.push(pos[q], pos[q + 1], pos[q + 2]);
        nor.push(tan.x, tan.y, tan.z);
        uv.push(0.5 + 0.5 * Math.cos((j / radial) * Math.PI * 2), 0.5 + 0.5 * Math.sin((j / radial) * Math.PI * 2));
      }
      // choose the winding so the face normal agrees with the outward tangent
      const a0 = new THREE.Vector3(pos[centre * 3], pos[centre * 3 + 1], pos[centre * 3 + 2]);
      const a1 = new THREE.Vector3(pos[first * 3], pos[first * 3 + 1], pos[first * 3 + 2]);
      const a2 = new THREE.Vector3(pos[(first + 1) * 3], pos[(first + 1) * 3 + 1], pos[(first + 1) * 3 + 2]);
      const fn = new THREE.Vector3().crossVectors(a1.sub(a0), a2.sub(a0));
      const ccw = fn.dot(tan) > 0;
      for (let j = 0; j < radial; j++) {
        if (ccw) idx.push(centre, first + j, first + j + 1);
        else idx.push(centre, first + j + 1, first + j);
      }
      void dirSign;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/**
 * Turbo snail (volute) around the X axis at the origin: a spiral of radius R + grow·t whose
 * cross-section grows from r0 to r1, ending in a straight tangential outlet.
 */
export function volute(R: number, grow: number, r0: number, r1: number, outletLen: number, dir = 1): THREE.BufferGeometry {
  const turn = 0.86;
  return sweep((t, out) => {
    const tSpiral = t / 0.8;
    if (tSpiral <= 1) {
      const a = dir * tSpiral * turn * Math.PI * 2;
      const rr = R + grow * tSpiral;
      out.set(0, Math.cos(a) * rr, Math.sin(a) * rr);
    } else {
      const aEnd = dir * turn * Math.PI * 2;
      const rr = R + grow;
      const k = (tSpiral - 1) / 0.25;
      // tangent direction at the end of the spiral
      const ty = -Math.sin(aEnd) * dir;
      const tz = Math.cos(aEnd) * dir;
      out.set(0, Math.cos(aEnd) * rr + ty * outletLen * k, Math.sin(aEnd) * rr + tz * outletLen * k);
    }
  }, (t) => {
    const s = Math.min(1, t / 0.8);
    return r0 + (r1 - r0) * Math.sqrt(s);
  }, 72, 20);
}

/** end point (y, z) and outlet direction of volute() before any rotation */
export function voluteEnd(R: number, grow: number, outletLen: number, dir = 1): { y: number; z: number; dy: number; dz: number } {
  const aEnd = dir * 0.86 * Math.PI * 2;
  const rr = R + grow;
  const dy = -Math.sin(aEnd) * dir;
  const dz = Math.cos(aEnd) * dir;
  return { y: Math.cos(aEnd) * rr + dy * outletLen, z: Math.sin(aEnd) * rr + dz * outletLen, dy, dz };
}

/** rotation about X (radians) that turns the volute outlet into the wanted (dy, dz) direction */
export function voluteAim(R: number, grow: number, outletLen: number, dir: number, wantDy: number, wantDz: number): number {
  const e = voluteEnd(R, grow, outletLen, dir);
  return Math.atan2(wantDz, wantDy) - Math.atan2(e.dz, e.dy);
}

/** lathe around the Y axis from [radius, y] profile points */
export function lathe(profile: [number, number][], seg = 32): THREE.LatheGeometry {
  return new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), seg);
}

/** many identical small parts (bolts, ribs, clamps) as one draw call */
export function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, transforms: { p: V3; r?: V3; s?: V3 }[]): THREE.InstancedMesh {
  const im = new THREE.InstancedMesh(geo, mat, transforms.length);
  const o = new THREE.Object3D();
  transforms.forEach((t, i) => {
    o.position.set(...t.p);
    o.rotation.set(...(t.r ?? [0, 0, 0]));
    o.scale.set(...(t.s ?? [1, 1, 1]));
    o.updateMatrix();
    im.setMatrixAt(i, o.matrix);
  });
  im.castShadow = true;
  im.receiveShadow = true;
  return im;
}

/** hex bolt head with washer, axis Y, origin at the bottom */
export function boltGeo(r: number): THREE.BufferGeometry {
  const head = new THREE.CylinderGeometry(r, r, r * 0.9, 6);
  head.translate(0, r * 0.45 + r * 0.25, 0);
  const washer = new THREE.CylinderGeometry(r * 1.35, r * 1.35, r * 0.25, 16);
  washer.translate(0, r * 0.125, 0);
  return mergeGeos([head, washer]);
}

/** merge non-indexed/indexed geometries with the same attributes (position, normal, uv) */
export function mergeGeos(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const parts = geos.map((g) => (g.index ? g.toNonIndexed() : g));
  let n = 0;
  for (const g of parts) n += g.getAttribute('position').count;
  const pos = new Float32Array(n * 3);
  const nor = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  let o = 0;
  for (const g of parts) {
    const c = g.getAttribute('position').count;
    pos.set(g.getAttribute('position').array as Float32Array, o * 3);
    nor.set(g.getAttribute('normal').array as Float32Array, o * 3);
    const u = g.getAttribute('uv');
    if (u) uv.set(u.array as Float32Array, o * 2);
    o += c;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return out;
}

/** hose clamp (worm-drive band) around an axis given by a direction */
export function clampGeo(r: number): THREE.BufferGeometry {
  const band = new THREE.TorusGeometry(r * 1.04, r * 0.09, 6, 28);
  const screw = new THREE.BoxGeometry(r * 0.35, r * 0.3, r * 0.5);
  screw.translate(0, r * 1.12, 0);
  return mergeGeos([band, screw]);
}

/** convex outline of two circles (same x), as a THREE.Shape in the (z, y) plane */
export function twoCircleHull(c1: [number, number], r1: number, c2: [number, number], r2: number): THREE.Shape {
  const s = new THREE.Shape();
  const [z1, y1] = c1;
  const [z2, y2] = c2;
  const ang = Math.atan2(y2 - y1, z2 - z1);
  const d = Math.hypot(z2 - z1, y2 - y1);
  const phi = Math.acos((r1 - r2) / d);
  // arc on circle 1 from ang+phi to ang-phi+2π (the far side), then circle 2 the near side
  s.absarc(z1, y1, r1, ang + phi, ang - phi + Math.PI * 2, false);
  s.absarc(z2, y2, r2, ang - phi, ang + phi, false);
  s.closePath();
  return s;
}
