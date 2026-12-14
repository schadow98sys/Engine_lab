import * as THREE from 'three';
import { surfaces } from './textures';

/** PBR-Materialien für Motor und Prüfstand (einmal erzeugt, geteilt). */
export function engineMaterials() {
  const s = surfaces();
  const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(p);
  const ns = (x: number) => new THREE.Vector2(x, x);
  return {
    /** Grauguss-Block: rau, dunkelgrau */
    castIron: std({ color: 0x34373b, metalness: 0.35, roughness: 1, roughnessMap: s.castIron.rough, normalMap: s.castIron.normal, normalScale: ns(0.9) }),
    /** Krümmer + Turbinengehäuse: angelaufener Grauguss */
    hotIron: std({ color: 0x3f342e, metalness: 0.4, roughness: 1, roughnessMap: s.castIron.rough, normalMap: s.castIron.normal, normalScale: ns(1.1) }),
    /** Zylinderkopf, Ölwanne: Alu-Guss */
    castAlu: std({ color: 0x8e9399, metalness: 0.7, roughness: 1, roughnessMap: s.castAlu.rough, normalMap: s.castAlu.normal, normalScale: ns(0.6) }),
    /** Verdichtergehäuse, Ladeluftrohre: hell, fein gestrahlt */
    blastAlu: std({ color: 0x9da2a8, metalness: 0.85, roughness: 1, roughnessMap: s.castAlu.rough, normalMap: s.castAlu.normal, normalScale: ns(0.35) }),
    /** gebürstet / poliert */
    brushed: std({ color: 0xb3b8be, metalness: 1, roughness: 1, roughnessMap: s.brushed.rough, normalMap: s.brushed.normal, normalScale: ns(0.25) }),
    /** Edelstahl (Downpipe, Hitzeblech) mit leichter Anlauffarbe */
    stainless: std({ color: 0x9a9893, metalness: 1, roughness: 0.3, normalMap: s.brushed.normal, normalScale: ns(0.15) }),
    heatShield: std({ color: 0x8f8b83, metalness: 0.9, roughness: 0.5 }),
    /** Kunststoff-Abdeckungen (Ventildeckel, Zahnriemen) */
    plastic: std({ color: 0x17191c, metalness: 0.05, roughness: 0.62, normalMap: s.castAlu.normal, normalScale: ns(0.15) }),
    plasticGloss: std({ color: 0x1c1f23, metalness: 0.05, roughness: 0.38 }),
    /** Gummischläuche */
    rubber: std({ color: 0x101113, metalness: 0, roughness: 1, roughnessMap: s.rubber.rough, normalMap: s.rubber.normal, normalScale: ns(0.5) }),
    /** verzinkte Schrauben, Schellen */
    zinc: std({ color: 0xa7adb5, metalness: 1, roughness: 0.35 }),
    blackOxide: std({ color: 0x24272b, metalness: 0.8, roughness: 0.45 }),
    /** Stahl für bewegte Teile */
    steel: std({ color: 0xc8cdd3, metalness: 1, roughness: 0.28 }),
    forged: std({ color: 0x8e959e, metalness: 1, roughness: 0.4 }),
    piston: std({ color: 0xcfd3d8, metalness: 0.85, roughness: 0.33 }),
    valve: std({ color: 0xb7bcc4, metalness: 1, roughness: 0.3 }),
    /** PD-Elemente */
    injector: std({ color: 0x8c8f94, metalness: 0.9, roughness: 0.35 }),
    connector: std({ color: 0x2a2d31, metalness: 0.05, roughness: 0.5 }),
    copper: std({ color: 0xb87333, metalness: 1, roughness: 0.35 }),
    /** Zündkerzen-Isolator (Keramik) */
    ceramic: std({ color: 0xe8e4da, metalness: 0, roughness: 0.35 }),
    /** Mehrlagen-Stahl-Zylinderkopfdichtung */
    gasket: std({ color: 0x2c3036, metalness: 0.8, roughness: 0.5 }),
    /** Ölmessstab-Griff */
    yellow: std({ color: 0xf0bf1a, metalness: 0, roughness: 0.45 }),
    orangeCap: std({ color: 0xd26a1c, metalness: 0, roughness: 0.5 }),
    filter: std({ color: 0x2b2e33, metalness: 0.2, roughness: 0.7 }),
    belt: std({ color: 0x141517, metalness: 0, roughness: 0.75 }),
  };
}

export type EngineMats = ReturnType<typeof engineMaterials>;
