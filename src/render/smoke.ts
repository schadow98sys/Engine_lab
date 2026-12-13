import * as THREE from 'three';

/** what the smoke needs per frame (all from the simulation snapshot) */
export interface SmokeInput {
  running: boolean;
  /** opacity k (m⁻¹) of the exhaust, 0 … ~10 */
  smokeK: number;
  /** burned oil (blue) 0 … 1 */
  oilSmoke: number;
  /** coolant in the combustion (white steam) 0 … 1 */
  waterSmoke: number;
  /** exhaust mass flow proxy 0 … 1 (rpm × load), makes the plume faster */
  flow: number;
}

const MAX = 240;

const VERT = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
attribute vec3 aColor;
uniform float uScale;
varying float vAlpha;
varying vec3 vColor;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aAlpha > 0.0 ? aSize * uScale / max(0.05, -mv.z) : 0.0;
  vAlpha = aAlpha;
  vColor = aColor;
}`;

const FRAG = /* glsl */ `
varying float vAlpha;
varying vec3 vColor;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r2 = dot(c, c) * 4.0;
  if (r2 > 1.0) discard;
  float a = vAlpha * (1.0 - r2) * (1.0 - r2);
  gl_FragColor = vec4(vColor, a);
}`;

interface Emitter {
  /** world position */
  p: THREE.Vector3;
  /** initial direction */
  dir: THREE.Vector3;
  acc: number;
}

/**
 * Soft particle smoke at the exhaust extraction and the crankcase breather.
 * Black from soot (k-value), blue from burned oil, white from coolant.
 * Fixed pool, no allocation per frame.
 */
export class Smoke {
  readonly object: THREE.Points;
  private readonly pos = new Float32Array(MAX * 3);
  private readonly vel = new Float32Array(MAX * 3);
  private readonly col = new Float32Array(MAX * 3);
  private readonly size = new Float32Array(MAX);
  private readonly alpha = new Float32Array(MAX);
  private readonly age = new Float32Array(MAX);
  private readonly life = new Float32Array(MAX);
  private readonly a0 = new Float32Array(MAX);
  private readonly geo: THREE.BufferGeometry;
  private readonly mat: THREE.ShaderMaterial;
  private next = 0;
  private alive = 0;
  private seed = 1234567;
  readonly exhaust: Emitter;
  readonly breather: Emitter;

  constructor(exhaust: THREE.Vector3, breather: THREE.Vector3) {
    this.exhaust = { p: exhaust.clone(), dir: new THREE.Vector3(0, 1, 0), acc: 0 };
    this.breather = { p: breather.clone(), dir: new THREE.Vector3(-0.3, 0.4, -0.6).normalize(), acc: 0 };
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.5, 0), 4);
    this.geo = g;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { uScale: { value: 400 } },
      transparent: true,
      depthWrite: false,
    });
    this.object = new THREE.Points(g, this.mat);
    this.object.frustumCulled = false;
    this.object.renderOrder = 10;
    this.object.name = 'smoke';
  }

  /** pixels per world unit at distance 1 (drawing-buffer height × projection scale / 2) */
  setScale(bufferHeight: number, projYY: number): void {
    this.mat.uniforms.uScale.value = (bufferHeight * projYY) / 2;
  }

  get particles(): number {
    return this.alive;
  }

  private rnd(): number {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  private spawn(e: Emitter, speed: number, spread: number, r: number, g: number, b: number, a: number, size: number, life: number): void {
    const i = this.next;
    this.next = (this.next + 1) % MAX;
    const j = i * 3;
    this.pos[j] = e.p.x + (this.rnd() - 0.5) * 0.03;
    this.pos[j + 1] = e.p.y;
    this.pos[j + 2] = e.p.z + (this.rnd() - 0.5) * 0.03;
    this.vel[j] = e.dir.x * speed + (this.rnd() - 0.5) * spread;
    this.vel[j + 1] = e.dir.y * speed + (this.rnd() - 0.5) * spread * 0.5;
    this.vel[j + 2] = e.dir.z * speed + (this.rnd() - 0.5) * spread;
    this.col[j] = r;
    this.col[j + 1] = g;
    this.col[j + 2] = b;
    this.a0[i] = a;
    this.size[i] = size * (0.8 + this.rnd() * 0.4);
    this.age[i] = 0;
    this.life[i] = life * (0.8 + this.rnd() * 0.4);
  }

  update(dt: number, s: SmokeInput): void {
    dt = Math.min(dt, 0.05);
    if (s.running) {
      // exhaust plume: soot (from k ≈ 0.5), blue oil, white steam; mixed into one colour
      const soot = Math.max(0, Math.min(1, (s.smokeK - 0.5) / 4));
      const oil = s.oilSmoke;
      const water = s.waterSmoke;
      const amount = Math.max(soot, oil * 0.8, water);
      if (amount > 0.01) {
        const w = soot + oil + water + 1e-6;
        // soot near black, oil blue-grey, steam white (linear colours)
        const r = (soot * 0.075 + oil * 0.38 + water * 0.85) / w;
        const g = (soot * 0.075 + oil * 0.45 + water * 0.87) / w;
        const b = (soot * 0.08 + oil * 0.62 + water * 0.9) / w;
        const rate = 6 + amount * 46 + s.flow * 20 * amount;
        this.exhaust.acc += rate * dt;
        const speed = 0.25 + s.flow * 0.5;
        while (this.exhaust.acc >= 1) {
          this.exhaust.acc -= 1;
          this.spawn(this.exhaust, speed, 0.12, r, g, b, 0.35 + amount * 0.5, 0.09 + amount * 0.07, 2.6);
        }
      } else this.exhaust.acc = 0;
      // crankcase blow-by (broken piston / rings): light blue haze from the breather
      if (oil > 0.2) {
        this.breather.acc += (oil - 0.15) * 14 * dt;
        while (this.breather.acc >= 1) {
          this.breather.acc -= 1;
          this.spawn(this.breather, 0.1, 0.05, 0.16, 0.2, 0.3, 0.06 + oil * 0.1, 0.045, 1.6);
        }
      } else this.breather.acc = 0;
    }
    let alive = 0;
    for (let i = 0; i < MAX; i++) {
      const L = this.life[i];
      if (L <= 0) continue;
      const a = this.age[i] + dt;
      if (a >= L) {
        this.life[i] = 0;
        this.alpha[i] = 0;
        continue;
      }
      alive++;
      this.age[i] = a;
      const j = i * 3;
      // buoyancy, drag, slight draft towards the extraction (+x, −z)
      this.vel[j] += (0.03 - this.vel[j] * 0.8) * dt;
      this.vel[j + 1] += (0.35 - this.vel[j + 1] * 0.9) * dt;
      this.vel[j + 2] += (-0.02 - this.vel[j + 2] * 0.8) * dt;
      this.pos[j] += this.vel[j] * dt;
      this.pos[j + 1] += this.vel[j + 1] * dt;
      this.pos[j + 2] += this.vel[j + 2] * dt;
      this.size[i] += dt * 0.09;
      const u = a / L;
      // quick fade-in, long fade-out
      this.alpha[i] = this.a0[i] * Math.min(1, u * 8) * (1 - u) * (1 - u);
    }
    this.alive = alive;
    if (alive > 0 || s.running) {
      (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (this.geo.attributes.aColor as THREE.BufferAttribute).needsUpdate = true;
      (this.geo.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
      (this.geo.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
    }
    this.object.visible = alive > 0;
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
  }
}
