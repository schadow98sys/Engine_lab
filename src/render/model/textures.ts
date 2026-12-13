import * as THREE from 'three';

/**
 * Prozedurale Oberflächen-Texturen (einmalig beim Start auf Canvas erzeugt):
 * Rauigkeit + Normal-Map für Grauguss, gebürstetes Alu, Gummi, Epoxy-Boden.
 * Kein externes Bildmaterial, keine fremden Assets.
 */

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** tileable value noise, several octaves */
function heightField(size: number, seed: number, octaves: { scale: number; amp: number }[], stretchX = 1): Float32Array {
  const r = rng(seed);
  const out = new Float32Array(size * size);
  for (const o of octaves) {
    const gx = Math.max(1, Math.round(o.scale / stretchX));
    const gy = o.scale;
    const grid = new Float32Array(gx * gy);
    for (let i = 0; i < grid.length; i++) grid[i] = r();
    for (let y = 0; y < size; y++) {
      const fy = (y / size) * gy;
      const y0 = Math.floor(fy);
      const ty = fy - y0;
      const sy = ty * ty * (3 - 2 * ty);
      for (let x = 0; x < size; x++) {
        const fx = (x / size) * gx;
        const x0 = Math.floor(fx);
        const tx = fx - x0;
        const sx = tx * tx * (3 - 2 * tx);
        const a = grid[(y0 % gy) * gx + (x0 % gx)];
        const b = grid[(y0 % gy) * gx + ((x0 + 1) % gx)];
        const c = grid[((y0 + 1) % gy) * gx + (x0 % gx)];
        const d = grid[((y0 + 1) % gy) * gx + ((x0 + 1) % gx)];
        out[y * size + x] += o.amp * ((a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy);
      }
    }
  }
  return out;
}

function toCanvas(size: number, fill: (img: ImageData) => void): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const img = g.createImageData(size, size);
  fill(img);
  g.putImageData(img, 0, 0);
  return c;
}

function normalFrom(h: Float32Array, size: number, strength: number): HTMLCanvasElement {
  return toCanvas(size, (img) => {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const l = h[y * size + ((x - 1 + size) % size)];
        const r = h[y * size + ((x + 1) % size)];
        const u = h[((y - 1 + size) % size) * size + x];
        const d = h[((y + 1) % size) * size + x];
        let nx = (l - r) * strength;
        let ny = (u - d) * strength;
        let nz = 1;
        const len = Math.hypot(nx, ny, nz);
        nx /= len;
        ny /= len;
        nz /= len;
        const i = (y * size + x) * 4;
        img.data[i] = (nx * 0.5 + 0.5) * 255;
        img.data[i + 1] = (ny * 0.5 + 0.5) * 255;
        img.data[i + 2] = (nz * 0.5 + 0.5) * 255;
        img.data[i + 3] = 255;
      }
    }
  });
}

function grayFrom(h: Float32Array, size: number, lo: number, hi: number): HTMLCanvasElement {
  let mn = Infinity;
  let mx = -Infinity;
  for (const v of h) {
    if (v < mn) mn = v;
    if (v > mx) mx = v;
  }
  return toCanvas(size, (img) => {
    for (let i = 0; i < h.length; i++) {
      const t = (h[i] - mn) / (mx - mn || 1);
      const v = (lo + (hi - lo) * t) * 255;
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
      img.data[i * 4 + 3] = 255;
    }
  });
}

function tex(c: HTMLCanvasElement, repeat: number, color = false): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 4;
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export interface SurfaceSet {
  normal: THREE.Texture;
  rough: THREE.Texture;
}

export interface Surfaces {
  castIron: SurfaceSet;
  brushed: SurfaceSet;
  castAlu: SurfaceSet;
  rubber: SurfaceSet;
  floor: SurfaceSet & { color: THREE.Texture };
}

let cache: Surfaces | null = null;

export function surfaces(): Surfaces {
  if (cache) return cache;
  const S = 256;
  // sand-cast iron: coarse pitted grain
  const iron = heightField(S, 11, [{ scale: 64, amp: 1 }, { scale: 128, amp: 0.7 }, { scale: 16, amp: 0.25 }]);
  // brushed aluminium: long streaks along X
  const brushed = heightField(S, 23, [{ scale: 128, amp: 1 }, { scale: 64, amp: 0.4 }], 32);
  // cast aluminium: fine orange-peel
  const castAlu = heightField(S, 37, [{ scale: 32, amp: 1 }, { scale: 96, amp: 0.5 }]);
  const rubber = heightField(S, 41, [{ scale: 128, amp: 1 }, { scale: 32, amp: 0.3 }]);
  // epoxy floor with soft stains + tile joints
  const floorH = heightField(S, 53, [{ scale: 4, amp: 1 }, { scale: 16, amp: 0.4 }]);
  const floorFine = heightField(S, 59, [{ scale: 128, amp: 1 }]);
  const floorColor = toCanvas(S, (img) => {
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const i = y * S + x;
        const joint = x % 128 < 2 || y % 128 < 2;
        const v = joint ? 14 : 27 + floorH[i] * 3.5;
        img.data[i * 4] = v;
        img.data[i * 4 + 1] = v + 2;
        img.data[i * 4 + 2] = v + 5;
        img.data[i * 4 + 3] = 255;
      }
    }
  });
  cache = {
    castIron: { normal: tex(normalFrom(iron, S, 1.5), 3), rough: tex(grayFrom(iron, S, 0.7, 0.95), 3) },
    brushed: { normal: tex(normalFrom(brushed, S, 0.8), 2), rough: tex(grayFrom(brushed, S, 0.25, 0.45), 2) },
    castAlu: { normal: tex(normalFrom(castAlu, S, 1.2), 3), rough: tex(grayFrom(castAlu, S, 0.45, 0.65), 3) },
    rubber: { normal: tex(normalFrom(rubber, S, 0.6), 4), rough: tex(grayFrom(rubber, S, 0.7, 0.9), 4) },
    floor: { normal: tex(normalFrom(floorFine, S, 0.08), 7), rough: tex(grayFrom(floorH, S, 0.5, 0.85), 7), color: tex(floorColor, 7, true) },
  };
  return cache;
}
