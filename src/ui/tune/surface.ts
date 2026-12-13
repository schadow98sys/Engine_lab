import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { h } from '../dom';
import { heatRgb, rangeOf } from './heat';

const W = 2.2;
const D = 1.4;
const H = 0.85;

/**
 * 3D-Ansicht eines Kennfelds: schattierte Fläche mit Gitterlinien, Heatmap-Farben,
 * pinker Live-Punkt, markierte Zellen. Rendert nur bei Änderungen.
 */
export class TableSurface {
  readonly root: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
  private readonly controls: OrbitControls;
  private readonly group = new THREE.Group();
  private mesh: THREE.Mesh | null = null;
  private lines: THREE.LineSegments | null = null;
  private selPoints: THREE.Points | null = null;
  private readonly dot: THREE.Mesh;
  private readonly halo: THREE.Mesh;
  private cols = 0;
  private rows = 0;
  private srcRows = 1;
  private values: readonly number[] = [];
  private lo = 0;
  private hi = 1;
  private dirty = true;
  private visible = false;
  private readonly tmpColor: [number, number, number] = [0, 0, 0];
  private readonly tmpV = new THREE.Vector3();

  constructor() {
    const canvas = h('canvas');
    this.root = h('div.tsurf', {}, canvas, h('div.tsurf-hint', { text: 'drag to rotate' }));
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.camera.position.set(1.25, 1.55, 2.25);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enablePan = false;
    this.controls.enableDamping = false;
    this.controls.minDistance = 1.6;
    this.controls.maxDistance = 6;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.target.set(0, 0.22, 0.05);
    this.controls.addEventListener('change', () => (this.dirty = true));
    this.scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x1a1d24, 1.3));
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(2, 4, 3);
    this.scene.add(key);
    this.scene.add(this.group);
    this.dot = new THREE.Mesh(new THREE.SphereGeometry(0.035, 16, 12), new THREE.MeshBasicMaterial({ color: 0xff4fb8 }));
    this.halo = new THREE.Mesh(
      new THREE.SphereGeometry(0.075, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0xff4fb8, transparent: true, opacity: 0.28, depthWrite: false }),
    );
    this.dot.add(this.halo);
    this.dot.visible = false;
    this.scene.add(this.dot);
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.dirty = true;
  }

  setTable(cols: number, rows: number, values: readonly number[]): void {
    this.cols = cols;
    this.srcRows = rows;
    // 1D tables are drawn as a ribbon (two identical rows)
    this.rows = rows > 1 ? rows : 2;
    this.build();
    this.setValues(values);
  }

  private build(): void {
    for (const o of [this.mesh, this.lines, this.selPoints]) {
      if (!o) continue;
      this.group.remove(o);
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
    const n = this.cols * this.rows;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const idx: number[] = [];
    for (let r = 0; r < this.rows - 1; r++) {
      for (let c = 0; c < this.cols - 1; c++) {
        const a = r * this.cols + c;
        idx.push(a, a + 1, a + this.cols, a + 1, a + this.cols + 1, a + this.cols);
      }
    }
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0, side: THREE.DoubleSide, flatShading: true }));
    this.group.add(this.mesh);
    const lg = new THREE.BufferGeometry();
    const seg: number[] = [];
    for (let r = 0; r < this.rows; r++) for (let c = 0; c < this.cols - 1; c++) seg.push(r * this.cols + c, r * this.cols + c + 1);
    for (let c = 0; c < this.cols; c++) for (let r = 0; r < this.rows - 1; r++) seg.push(r * this.cols + c, (r + 1) * this.cols + c);
    lg.setAttribute('position', g.getAttribute('position'));
    lg.setIndex(seg);
    this.lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x0b0d10, transparent: true, opacity: 0.55 }));
    this.group.add(this.lines);
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.cols * this.srcRows * 3), 3));
    pg.setDrawRange(0, 0);
    this.selPoints = new THREE.Points(pg, new THREE.PointsMaterial({ color: 0xffffff, size: 7, sizeAttenuation: false, depthTest: false }));
    this.selPoints.renderOrder = 2;
    this.group.add(this.selPoints);
  }

  private pos(c: number, r: number, v: number, out: THREE.Vector3): THREE.Vector3 {
    const x = (this.cols > 1 ? c / (this.cols - 1) - 0.5 : 0) * W;
    const z = (this.rows > 1 ? 0.5 - r / (this.rows - 1) : 0) * D;
    return out.set(x, ((v - this.lo) / (this.hi - this.lo)) * H, z);
  }

  setValues(values: readonly number[]): void {
    if (!this.mesh) return;
    this.values = values;
    [this.lo, this.hi] = rangeOf(values);
    const pos = this.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const col = this.mesh.geometry.getAttribute('color') as THREE.BufferAttribute;
    const v3 = new THREE.Vector3();
    const c3 = new THREE.Color();
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const src = (this.srcRows > 1 ? r : 0) * this.cols + c;
        const v = values[src];
        this.pos(c, r, v, v3);
        const i = r * this.cols + c;
        pos.setXYZ(i, v3.x, v3.y, v3.z);
        const [R, G, B] = heatRgb((v - this.lo) / (this.hi - this.lo), this.tmpColor);
        c3.setRGB(R / 255, G / 255, B / 255, THREE.SRGBColorSpace);
        col.setXYZ(i, c3.r, c3.g, c3.b);
      }
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
    this.mesh.geometry.computeBoundingSphere();
    this.dirty = true;
  }

  setSelection(mask: Uint8Array): void {
    if (!this.selPoints) return;
    const attr = this.selPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
    const v3 = new THREE.Vector3();
    let n = 0;
    for (let i = 0; i < mask.length && i < attr.count; i++) {
      if (!mask[i]) continue;
      const c = i % this.cols;
      const r = Math.floor(i / this.cols);
      this.pos(c, this.srcRows > 1 ? r : 0.5, this.values[i], v3);
      attr.setXYZ(n++, v3.x, v3.y + 0.012, v3.z);
    }
    attr.needsUpdate = true;
    this.selPoints.geometry.setDrawRange(0, n);
    this.dirty = true;
  }

  /** fractional grid position + interpolated value */
  setCursor(col: number | null, row: number, value: number): void {
    if (col === null) {
      if (this.dot.visible) this.dirty = true;
      this.dot.visible = false;
      return;
    }
    const r = this.srcRows > 1 ? row : 0.5;
    const p = this.pos(col, r, value, this.tmpV);
    if (!this.dot.visible || p.distanceToSquared(this.dot.position) > 1e-7) this.dirty = true;
    this.dot.visible = true;
    this.dot.position.copy(p);
    this.dot.position.y += 0.02;
  }

  render(): void {
    if (!this.visible) return;
    const el = this.renderer.domElement;
    const w = el.clientWidth;
    const hgt = el.clientHeight;
    if (w === 0 || hgt === 0) return;
    if (el.width !== Math.round(w * this.renderer.getPixelRatio()) || el.height !== Math.round(hgt * this.renderer.getPixelRatio())) {
      this.renderer.setSize(w, hgt, false);
      this.camera.aspect = w / hgt;
      this.camera.updateProjectionMatrix();
      this.dirty = true;
    }
    if (!this.dirty) return;
    this.dirty = false;
    this.renderer.render(this.scene, this.camera);
  }
}
