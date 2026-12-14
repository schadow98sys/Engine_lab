import type { InjectionSystem } from '../types';

/**
 * Bauanleitung eines Eigenbau-Motors (Builder). Wird im Garagen-Slot gespeichert; daraus erzeugt
 * `buildEngine()` bei jedem Laden deterministisch die vollständigen Motordaten.
 * Alle Längen in mm (wie man sie im Builder eingibt), Winkel in Grad Kurbelwelle.
 */
export const BUILD_SPEC_VERSION = 1;

export type DieselInjection = 'pumpe-duese' | 'distributor-pump' | 'common-rail-solenoid' | 'common-rail-piezo';
export type PetrolInjection = 'petrol-port' | 'petrol-direct';

export interface CamSpec {
  /** Öffnungsdauer (°KW, bei ~1 mm Hub gemessen) */
  durationDeg: number;
  /** Ventilhub (mm) */
  liftMm: number;
  /** Spreizung: Einlass = Mitte nach OT, Auslass = Mitte vor OT (°KW) */
  centerDeg: number;
}

export interface BuildSpec {
  v: number;
  name: string;
  /** Vorlage, von der aus gebaut wurde (nur Info) */
  fromPreset?: string;
  fuel: 'diesel' | 'petrol';
  layout: 'inline' | 'V';
  cylinders: number;
  /** V: Bankwinkel (°) */
  bankAngle: number;
  boreMm: number;
  strokeMm: number;
  conrodMm: number;
  compressionRatio: number;
  /** Kurbelwelle (id aus CRANKS) und Hubzapfenversatz (V, °) */
  crank: string;
  splitPinDeg: number;
  firingOrder: number[];
  head: {
    valves: 2 | 3 | 4 | 5;
    /** Tellerdurchmesser Einlass / Auslass (mm) */
    intakeValveMm: number;
    exhaustValveMm: number;
    intake: CamSpec;
    exhaust: CamSpec;
    vvt: boolean;
    drive: 'belt' | 'chain';
    balanceShafts: boolean;
  };
  injection: {
    system: InjectionSystem;
    /** Diesel: maximaler Einspritzdruck (bar). Benzin: Kraftstoffdruck (bar) */
    maxBar: number;
    /** Diesel: maximale Fördermenge (mg/Hub). Benzin: Einspritzventil (ccm/min) */
    size: number;
  };
  charge: {
    type: 'na' | 'turbo' | 'register';
    /** Verdichterrad-Durchmesser (mm), Turbinengehäuse klein/mittel/groß */
    compressorMm: number;
    turbine: 'S' | 'M' | 'L';
    /** Register-Biturbo: zweiter Lader */
    compressor2Mm: number;
    eBooster: boolean;
    intercooler: 'none' | 'small' | 'large';
    /** Ziel-Ladedruck bei Volllast (bar Überdruck) */
    boostBar: number;
  };
  intake: {
    /** Saugrohrlänge (mm) – Resonanz-Buckel */
    runnerMm: number;
    /** Benzin: Drosselklappe (mm) */
    throttleMm: number;
  };
  exhaust: {
    /** Krümmerlänge (mm) */
    runnerMm: number;
    /** Rohrdurchmesser (mm) */
    pipeMm: number;
    muffler: 'small' | 'medium' | 'large';
  };
  internals: {
    pistons: 'cast' | 'forged';
    rods: 'stock' | 'reinforced' | 'forged';
    gasket: 'stock' | 'mls';
    crankshaft: 'cast' | 'forged';
    springs: 'stock' | 'stiff';
  };
  /** Drehzahlbegrenzer (Benzin) bzw. Abregelende (Diesel), Leerlauf-Soll */
  revLimit: number;
  idleRpm: number;
  drivetrain: {
    /** Getriebe-Vorlage (Motor-Id der Vorlage) oder 'custom' */
    gearbox: string;
    gears: number[];
    finalDrive: number;
    /** Reifen "225/45 R17" */
    tyre: string;
    massKg: number;
    /** cw · A (m²) */
    cwA: number;
    drive: 'fwd' | 'awd' | 'rwd';
    mount: 'transverse' | 'longitudinal';
  };
}

/** Kalibrierung aus dem Prüflauf (gehört zur Bauanleitung, Achsen = rpmAxis(spec)). */
export interface BuildCal {
  v: number;
  /** Ladedruck-Soll Volllast (bar abs) pro Drehzahlpunkt */
  boostFull: number[];
  /** Diesel: Volllastmenge (mg/Hub) und Spritzbeginn-Korrektur (°) pro Drehzahlpunkt */
  torqueLimit?: number[];
  soiTrim?: number[];
  /** Benzin: Zündungs-Korrektur der Klopfgrenze (°) und Volllast-Lambda pro Drehzahlpunkt */
  ignTrim?: number[];
  lambdaFull?: number[];
  /** Benzin: Leerlauf-Drosselklappe warm (%) */
  idleThrottle?: number;
  /** gemessen im Prüflauf (Motorprüfstand, warm, ROZ 98) */
  rated: { powerKw: number; powerRpm: number; torqueNm: number; torqueRpm: number };
  /** Kurve (rpm, Nm) für die Anzeige im Builder */
  curve: { rpm: number[]; nm: number[] };
  /** was der Prüflauf zurückgenommen hat (Texte für den Builder) */
  notes: string[];
}

/** what a Builder slot stores */
export interface SlotBuild {
  spec: BuildSpec;
  cal: BuildCal;
}

// ------------------------------------------------------------------ Kurbelwellen

export interface CrankDef {
  id: string;
  label: string;
  layout: 'inline' | 'V';
  cylinders: number;
  /**
   * OT-Winkel jeder Kröpfung (°, mod 360): Zylinder (Reihe) bzw. Zylinderpaar (V, linke Bank)
   * steht bei diesem Kurbelwinkel im OT.
   */
  throws: number[];
  hint: string;
}

export const CRANKS: readonly CrankDef[] = [
  { id: 'r2-360', label: '360° (Gleichläufer)', layout: 'inline', cylinders: 2, throws: [0, 0], hint: 'Zündet gleichmäßig alle 360°, aber freie Massenkräfte 1. Ordnung (vibriert).' },
  { id: 'r2-180', label: '180°', layout: 'inline', cylinders: 2, throws: [0, 180], hint: 'Zündabstand 180/540°: brabbelt ungleichmäßig, dafür bessere Massenkräfte.' },
  { id: 'r2-270', label: '270°', layout: 'inline', cylinders: 2, throws: [0, 270], hint: 'Zündabstand 270/450°: klingt wie ein V2.' },
  { id: 'r3-120', label: '120°', layout: 'inline', cylinders: 3, throws: [0, 240, 120], hint: 'Zündet alle 240°. Freies Moment 1. Ordnung (Brummen im Leerlauf).' },
  { id: 'r4-flat', label: '180° flach', layout: 'inline', cylinders: 4, throws: [0, 180, 180, 0], hint: 'Standard-R4: zündet alle 180°, freie Kräfte 2. Ordnung.' },
  { id: 'r4-cross', label: 'Crossplane 90°', layout: 'inline', cylinders: 4, throws: [0, 90, 270, 180], hint: 'Ungleiche Zündabstände, Klang wie ein V4.' },
  { id: 'r5-72', label: '72° (144° Zündabstand)', layout: 'inline', cylinders: 5, throws: [0, 144, 216, 288, 72], hint: 'Zündet alle 144°: das typische Fünfzylinder-Wobbeln.' },
  { id: 'r6-120', label: '120°', layout: 'inline', cylinders: 6, throws: [0, 120, 240, 240, 120, 0], hint: 'Vollständig ausgeglichen, zündet alle 120°: seidig.' },
  { id: 'v6-120', label: '3 Kröpfungen 120°', layout: 'V', cylinders: 6, throws: [0, 120, 240], hint: 'Gleiche Zündabstände nur mit passendem Hubzapfenversatz (Bankwinkel + Versatz = 120°).' },
  { id: 'v8-cross', label: 'Crossplane', layout: 'V', cylinders: 8, throws: [0, 270, 90, 180], hint: 'US-V8-Bauart: ungleich pro Bank, daher das Blubbern.' },
  { id: 'v8-flat', label: 'Flatplane', layout: 'V', cylinders: 8, throws: [0, 180, 180, 0], hint: 'Rennsport-Bauart: jede Bank zündet wie ein R4, hohes Kreischen.' },
  { id: 'v10-72', label: '5 Kröpfungen 72°', layout: 'V', cylinders: 10, throws: [0, 144, 216, 288, 72], hint: 'Gleichmäßig bei 72° Bankwinkel, bei 90° mit 18° Versatz.' },
  { id: 'v12-120', label: '6 Kröpfungen 120°', layout: 'V', cylinders: 12, throws: [0, 120, 240, 240, 120, 0], hint: 'Zwei R6 auf einer Welle: gleichmäßig bei 60° Bankwinkel.' },
];

export function cranksFor(layout: 'inline' | 'V', cylinders: number): CrankDef[] {
  return CRANKS.filter((c) => c.layout === layout && c.cylinders === cylinders);
}

export const LAYOUT_CYLINDERS: Record<'inline' | 'V', readonly number[]> = { inline: [2, 3, 4, 5, 6], V: [6, 8, 10, 12] };

/** cylinder numbers per bank (V: left bank 1…n/2, right bank n/2+1…n, Audi numbering) */
export function banksOf(spec: Pick<BuildSpec, 'layout' | 'cylinders'>): number[][] {
  const n = spec.cylinders;
  if (spec.layout !== 'V') return [Array.from({ length: n }, (_, i) => i + 1)];
  const h = n / 2;
  return [Array.from({ length: h }, (_, i) => i + 1), Array.from({ length: h }, (_, i) => i + 1 + h)];
}

// ------------------------------------------------------------------ Hilfen

export const displacementL = (s: Pick<BuildSpec, 'boreMm' | 'strokeMm' | 'cylinders'>): number =>
  ((Math.PI / 4) * (s.boreMm / 10) ** 2 * (s.strokeMm / 10) * s.cylinders) / 1000;

/** mittlere Kolbengeschwindigkeit (m/s) */
export const pistonSpeed = (strokeMm: number, rpm: number): number => (2 * strokeMm * rpm) / 60000;

/** dynamic tyre radius (m) from "225/45 R17" */
export function tyreRadius(tyre: string): number | null {
  const m = /^\s*(\d{3})\s*\/\s*(\d{2})\s*Z?R\s*(\d{2})\s*$/i.exec(tyre);
  if (!m) return null;
  const w = Number(m[1]);
  const ar = Number(m[2]);
  const d = Number(m[3]);
  return ((d * 25.4) / 2 + (w * ar) / 100) / 1000 * 0.97;
}

export const isDieselSystem = (s: InjectionSystem): s is DieselInjection => s !== 'petrol-port' && s !== 'petrol-direct';
