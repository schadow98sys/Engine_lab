import type * as THREE from 'three';
import type { EngineDefinition } from '../data/engines/types';
import { buildTdiEngine } from './model/tdi-engine';

/**
 * Procedural engine built from the engine definition. Node names follow the GLB
 * convention, so RiggedEngineVisual animates it exactly like a GLB.
 * Phase 2: detailed R4 diesel model (src/render/model/).
 */
export function buildProceduralEngine(def: EngineDefinition): THREE.Group {
  return buildTdiEngine(def);
}
