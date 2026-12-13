import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Draw-call reduction: merges all static, non-instanced meshes below `group` that share a
 * material into one mesh (transforms baked into group-local space). Subtrees whose root has a
 * name for which `keep` returns true (animated nodes) are left untouched.
 * Runs once at build time – never in the render loop.
 */
export function mergeStatic(group: THREE.Object3D, keep: (o: THREE.Object3D) => boolean = () => false): void {
  group.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const buckets = new Map<string, { mat: THREE.Material; cast: boolean; recv: boolean; geos: THREE.BufferGeometry[]; meshes: THREE.Mesh[] }>();
  const visit = (o: THREE.Object3D): void => {
    if (o !== group && keep(o)) return;
    const m = o as THREE.Mesh;
    if (m.isMesh && !(m as unknown as THREE.InstancedMesh).isInstancedMesh && !Array.isArray(m.material) && m.visible) {
      const key = `${m.material.uuid}|${m.castShadow ? 1 : 0}${m.receiveShadow ? 1 : 0}`;
      let b = buckets.get(key);
      if (!b) {
        b = { mat: m.material, cast: m.castShadow, recv: m.receiveShadow, geos: [], meshes: [] };
        buckets.set(key, b);
      }
      const g = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone());
      for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      if (!g.attributes.normal) g.computeVertexNormals();
      g.clearGroups();
      g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
      b.geos.push(g);
      b.meshes.push(m);
    }
    for (const ch of o.children) visit(ch);
  };
  visit(group);
  for (const b of buckets.values()) {
    if (b.meshes.length < 2) {
      for (const g of b.geos) g.dispose();
      continue;
    }
    const merged = mergeGeometries(b.geos, false);
    for (const g of b.geos) g.dispose();
    if (!merged) continue;
    for (const m of b.meshes) {
      m.parent?.remove(m);
      m.geometry.dispose();
    }
    const out = new THREE.Mesh(merged, b.mat);
    out.castShadow = b.cast;
    out.receiveShadow = b.recv;
    out.name = 'merged';
    group.add(out);
  }
}
