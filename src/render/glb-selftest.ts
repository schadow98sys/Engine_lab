import type * as THREE from 'three';
import type { EngineDefinition } from '../data/engines/types';
import { GLB_NODE_NAMES } from './engine-visual';
import { loadGlbEngine } from './glb-engine';
import { buildProceduralEngine } from './procedural-engine';

/**
 * Proves the GLB path works: export the procedural model as GLB, load it back
 * through the GLB adapter and drive it like the real thing. Used by the e2e test.
 */
export async function glbSelfTest(def: EngineDefinition): Promise<{ bytes: number; pistonsFound: number; pistonMoved: boolean; crankFound: boolean }> {
  const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
  const model = buildProceduralEngine(def);
  // the test checks node names + rig, not textures: drop the separate roughness maps (glTF wants
  // them packed with metalness, the exporter would warn about merging them)
  model.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
    if (m && 'roughnessMap' in m && m.roughnessMap) {
      const c = m.clone();
      c.roughnessMap = null;
      (o as THREE.Mesh).material = c;
    }
  });
  const glb = (await new GLTFExporter().parseAsync(model, { binary: true })) as ArrayBuffer;
  const url = URL.createObjectURL(new Blob([glb], { type: 'model/gltf-binary' }));
  try {
    const visual = await loadGlbEngine(url, def);
    let pistons = 0;
    for (let n = 1; n <= def.cylinders; n++) if (visual.object.getObjectByName(GLB_NODE_NAMES.piston(n))) pistons++;
    const p1 = visual.object.getObjectByName(GLB_NODE_NAMES.piston(1))!;
    visual.setXray(true);
    visual.setCrankAngle(0);
    const y0 = p1.position.y;
    visual.setCrankAngle(180);
    const y1 = p1.position.y;
    const crankFound = !!visual.object.getObjectByName(GLB_NODE_NAMES.crankshaft);
    visual.dispose();
    return { bytes: glb.byteLength, pistonsFound: pistons, pistonMoved: Math.abs(y0 - y1 - def.stroke) < 0.002, crankFound };
  } finally {
    URL.revokeObjectURL(url);
  }
}
