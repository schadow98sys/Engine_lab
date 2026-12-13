import type { EngineDefinition } from '../data/engines/types';
import type { EngineVisual } from './engine-visual';
import { RiggedEngineVisual } from './rig';

/**
 * Loads a real engine model (GLB) that follows the naming convention in
 * docs/GLB_MODELS.md and wraps it in the same rig as the procedural model.
 * Nothing in the simulation or the X-ray logic changes when a GLB is used.
 */
export async function loadGlbEngine(url: string, def: EngineDefinition): Promise<EngineVisual> {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const gltf = await new GLTFLoader().loadAsync(url);
  return new RiggedEngineVisual(gltf.scene, def);
}
