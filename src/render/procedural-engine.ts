import type * as THREE from 'three';
import type { EngineDefinition } from '../data/engines/types';
import { buildTdiEngine } from './model/tdi-engine';
import { buildVEngine } from './model/v-engine';

/**
 * Procedural engine built from the engine definition. Node names follow the GLB
 * convention, so RiggedEngineVisual animates it exactly like a GLB.
 * Inline engines use the detailed R4 diesel model, V engines the V6/V8 generator.
 */
export function buildProceduralEngine(def: EngineDefinition): THREE.Group {
  return def.layout === 'V' ? buildVEngine(def) : buildTdiEngine(def);
}
