import { AUDI_25_TDI_V6 } from '../audi-25-tdi-v6';
import { AUDI_25_TFSI_R5 } from '../audi-25-tfsi-r5';
import { AUDI_30_TDI_V6 } from '../audi-30-tdi-v6';
import { AUDI_40_TDI_V8 } from '../audi-40-tdi-v8';
import { BMW_30_N55_R6 } from '../bmw-30-n55-r6';
import type { DrivetrainSpec, EngineDefinition } from '../types';
import { VW_10_TSI_R3 } from '../vw-10-tsi-r3';
import { VW_18T_20V } from '../vw-18t-20v';
import { VW_19_TDI_PD } from '../vw-19-tdi-pd';
import { VW_20_TDI_CR } from '../vw-20-tdi-cr';
import { VW_20_TFSI } from '../vw-20-tfsi';
import { firingFor } from './firing';
import { BUILD_SPEC_VERSION, CRANKS, type BuildSpec } from './spec';

/** the presets (same order as the garage list) – imported directly to avoid an import cycle with ../index */
export const TEMPLATE_ENGINES: readonly EngineDefinition[] = [VW_19_TDI_PD, VW_20_TDI_CR, AUDI_25_TDI_V6, AUDI_30_TDI_V6, AUDI_40_TDI_V8, VW_18T_20V, VW_20_TFSI, AUDI_25_TFSI_R5, BMW_30_N55_R6, VW_10_TSI_R3];

export interface GearboxTemplate {
  id: string;
  label: string;
  drivetrain: DrivetrainSpec;
}

/** every preset's gearbox + car is a template for the Builder */
export const GEARBOX_TEMPLATES: readonly GearboxTemplate[] = TEMPLATE_ENGINES.filter((e) => e.drivetrain).map((e) => ({
  id: e.id,
  label: `${e.drivetrain!.vehicle}`,
  drivetrain: e.drivetrain!,
}));

/**
 * Real-world head / cam / valve data the preset files don't carry (estimates from published
 * data where available: valve sizes, cam lift; else typical values). Only used to rebuild a
 * preset in the Builder ("Aus Vorlage").
 */
const HEAD: Record<string, { inMm: number; exMm: number; inLift: number; exLift: number; runner: number; exRunner: number; pipe: number; vvt: boolean; compressorMm: number; turbine: 'S' | 'M' | 'L'; compressor2Mm?: number; injSize: number; injBar?: number; intercooler: 'none' | 'small' | 'large' }> = {
  'vw-19-tdi-pd-105': { inMm: 35.95, exMm: 31.45, inLift: 8.6, exLift: 8.6, runner: 600, exRunner: 280, pipe: 55, vvt: false, compressorMm: 46, turbine: 'S', injSize: 75, intercooler: 'small' },
  'vw-20-tdi-cr-150': { inMm: 27.2, exMm: 24.9, inLift: 8.0, exLift: 8.0, runner: 600, exRunner: 280, pipe: 60, vvt: false, compressorMm: 50, turbine: 'M', injSize: 80, intercooler: 'large' },
  'audi-25-tdi-v6-180': { inMm: 26.0, exMm: 24.0, inLift: 8.0, exLift: 8.0, runner: 600, exRunner: 300, pipe: 55, vvt: false, compressorMm: 56, turbine: 'M', injSize: 62, intercooler: 'large' },
  'audi-30-tdi-v6-225': { inMm: 28.0, exMm: 25.6, inLift: 8.3, exLift: 8.3, runner: 600, exRunner: 300, pipe: 60, vvt: false, compressorMm: 62, turbine: 'M', injSize: 75, intercooler: 'large' },
  'audi-40-tdi-v8-435': { inMm: 28.0, exMm: 25.6, inLift: 8.3, exLift: 8.3, runner: 600, exRunner: 300, pipe: 65, vvt: false, compressorMm: 66, turbine: 'M', compressor2Mm: 66, injSize: 95, intercooler: 'large' },
  'vw-18t-20v-180': { inMm: 26.8, exMm: 29.0, inLift: 9.5, exLift: 9.0, runner: 380, exRunner: 300, pipe: 63, vvt: true, compressorMm: 46, turbine: 'S', injSize: 370, injBar: 4, intercooler: 'small' },
  'vw-20-tfsi-200': { inMm: 33.85, exMm: 28.0, inLift: 10.7, exLift: 10.0, runner: 380, exRunner: 300, pipe: 63, vvt: true, compressorMm: 50, turbine: 'S', injSize: 1770, injBar: 110, intercooler: 'small' },
  'audi-25-tfsi-r5-340': { inMm: 33.85, exMm: 28.0, inLift: 10.7, exLift: 10.0, runner: 360, exRunner: 320, pipe: 76, vvt: true, compressorMm: 66, turbine: 'M', injSize: 2090, injBar: 150, intercooler: 'large' },
  'bmw-30-n55-r6-306': { inMm: 32.0, exMm: 28.0, inLift: 9.9, exLift: 9.7, runner: 360, exRunner: 320, pipe: 70, vvt: true, compressorMm: 62, turbine: 'M', injSize: 2420, injBar: 200, intercooler: 'large' },
  'vw-10-tsi-r3-115': { inMm: 28.0, exMm: 24.0, inLift: 8.0, exLift: 8.0, runner: 330, exRunner: 260, pipe: 55, vvt: true, compressorMm: 36, turbine: 'S', injSize: 1290, injBar: 250, intercooler: 'small' },
};

/** matching crank for a preset's layout */
function crankFor(def: EngineDefinition): string {
  const c = CRANKS.filter((k) => k.layout === def.layout && k.cylinders === def.cylinders);
  for (const k of c) {
    const spec = { layout: def.layout, cylinders: def.cylinders, crank: k.id, bankAngle: def.bankAngle ?? 90, splitPinDeg: 0, firingOrder: [...def.firingOrder] };
    for (const split of [0, 30, -30, 18, -18, 60, -60]) {
      const f = firingFor({ ...spec, splitPinDeg: split });
      if (f.ok && f.even) return `${k.id}@${split}`;
    }
  }
  return `${c[0]?.id ?? 'r4-flat'}@0`;
}

/** BuildSpec that rebuilds a preset as closely as the Builder's options allow */
export function presetToSpec(def: EngineDefinition): BuildSpec {
  const h = HEAD[def.id] ?? HEAD['vw-20-tfsi-200'];
  const vt = def.valveTiming;
  const [crank, split] = crankFor(def).split('@');
  const diesel = def.fuel === 'diesel';
  const dt = def.drivetrain!;
  const boostMax = Math.max(...((def.ecu.tables['boost.target']?.v as number[] | undefined) ?? [1]));
  return {
    v: BUILD_SPEC_VERSION,
    name: def.displayName,
    fromPreset: def.id,
    fuel: def.fuel,
    layout: def.layout,
    cylinders: def.cylinders,
    bankAngle: def.bankAngle ?? 90,
    boreMm: Math.round(def.bore * 10000) / 10,
    strokeMm: Math.round(def.stroke * 10000) / 10,
    conrodMm: Math.round(def.conrod * 1000),
    compressionRatio: def.compressionRatio,
    crank,
    splitPinDeg: Number(split),
    firingOrder: [...def.firingOrder],
    head: {
      valves: def.valvesPerCylinder as 2 | 3 | 4 | 5,
      intakeValveMm: h.inMm,
      exhaustValveMm: h.exMm,
      intake: { durationDeg: vt.ivc - vt.ivo, liftMm: h.inLift, centerDeg: (vt.ivo + vt.ivc) / 2 - 360 },
      exhaust: { durationDeg: vt.evc - vt.evo, liftMm: h.exLift, centerDeg: 360 - (vt.evo + vt.evc) / 2 },
      vvt: h.vvt,
      drive: def.valvetrainDrive ?? 'belt',
      balanceShafts: !!def.balanceShafts,
    },
    injection: {
      system: def.injection.system,
      maxBar: diesel ? def.injection.pressureMax : h.injBar ?? 4,
      size: h.injSize,
    },
    charge: {
      type: def.turbo2 ? 'register' : 'turbo',
      compressorMm: h.compressorMm,
      turbine: h.turbine,
      compressor2Mm: h.compressor2Mm ?? h.compressorMm,
      eBooster: !!def.eBooster,
      intercooler: h.intercooler,
      boostBar: Math.round((boostMax - 1) * 100) / 100,
    },
    intake: { runnerMm: h.runner, throttleMm: Math.round((def.petrol?.throttleDiameter ?? 0.065) * 1000) },
    exhaust: { runnerMm: h.exRunner, pipeMm: h.pipe, muffler: 'medium' },
    internals: { pistons: 'cast', rods: 'stock', gasket: 'stock', crankshaft: diesel ? 'forged' : 'cast', springs: 'stock' },
    revLimit: diesel ? def.governor.endRpm : (def.ecu.tables['limit.rev']?.v.at(-1) as number | undefined) ?? def.governor.startRpm,
    idleRpm: def.idleRpm,
    drivetrain: {
      gearbox: def.id,
      gears: [...dt.gears],
      finalDrive: dt.finalDrive,
      tyre: dt.tyre,
      massKg: dt.massKg,
      cwA: Math.round(dt.cwA * 1000) / 1000,
      drive: dt.drive ?? 'fwd',
      mount: dt.mount ?? (dt.drive === 'fwd' || !dt.drive ? 'transverse' : 'longitudinal'),
    },
  };
}

/** a sensible empty start ("Leer anfangen"): 2.0 R4 petrol turbo */
export function blankSpec(fuel: 'diesel' | 'petrol' = 'petrol'): BuildSpec {
  const s = presetToSpec(fuel === 'diesel' ? VW_20_TDI_CR : VW_20_TFSI);
  s.name = fuel === 'diesel' ? 'Mein Diesel' : 'Mein Benziner';
  s.fromPreset = undefined;
  return s;
}
