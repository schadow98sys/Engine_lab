import { describe, expect, it } from 'vitest';
import { renderOffline } from '../../src/audio/offline';
import { validateSlotImport } from '../../src/app/garage';
import { firingFor, suggestFiringOrder } from '../../src/data/engines/builder/firing';
import { buildEngine } from '../../src/data/engines/builder/generate';
import type { BuildCal, BuildSpec } from '../../src/data/engines/builder/spec';
import { blankSpec, presetToSpec } from '../../src/data/engines/builder/templates';
import { analyze, canBuild } from '../../src/data/engines/builder/validate';
import { PRESETS } from '../../src/data/engines/index';
import type { EngineDefinition } from '../../src/data/engines/types';
import { runTestBench } from '../../src/sim/builder-cal';
import { EngineSim } from '../../src/sim/engine-sim';
import { channelsFor, defaultLanes } from '../../src/sim/log-channels';

const DT = 1 / 20000;
const PS = 1.35962;
const run = (sim: EngineSim, s: number) => {
  for (let i = 0, n = Math.round(s / DT); i < n; i++) sim.step(DT);
};

function started(def: EngineDefinition): EngineSim {
  const sim = new EngineSim(def, 1);
  sim.setRon(98);
  sim.reset(85);
  sim.setKey(true);
  run(sim, 0.05);
  sim.start();
  run(sim, 3);
  return sim;
}

/** naturally aspirated 2.0 R4 (from the 2.0 TFSI template, turbo removed, CR 11) */
function naSpec(): BuildSpec {
  const s = presetToSpec(PRESETS.find((p) => p.id === 'vw-20-tfsi-200')!);
  s.charge.type = 'na';
  s.compressionRatio = 11;
  s.name = 'Sauger 2.0';
  return s;
}

/** V6 90° without split pins: uneven firing (90°/150°) */
function unevenV6(): BuildSpec {
  const s = blankSpec('petrol');
  s.layout = 'V';
  s.cylinders = 6;
  s.bankAngle = 90;
  s.crank = 'v6-120';
  s.splitPinDeg = 0;
  s.boreMm = 84;
  s.strokeMm = 80;
  s.conrodMm = 150;
  s.charge.type = 'na';
  s.compressionRatio = 10.5;
  s.drivetrain = { ...s.drivetrain, drive: 'rwd', mount: 'longitudinal' };
  s.firingOrder = suggestFiringOrder(s)!;
  return s;
}

describe('Builder: crankshafts and firing orders', () => {
  it('every template engine comes out with its real, even firing order', () => {
    for (const d of PRESETS) {
      const s = presetToSpec(d);
      const f = firingFor(s);
      expect(f.ok, d.id).toBe(true);
      expect(f.even, `${d.id} ${f.intervals.join('/')}`).toBe(true);
      expect(f.intervals[0]).toBeCloseTo(720 / d.cylinders, 5);
    }
  });

  it('V6 90° without split pins fires unevenly, a wrong order is refused', () => {
    const s = unevenV6();
    const f = firingFor(s);
    expect(f.ok).toBe(true);
    expect(f.even).toBe(false);
    expect([...new Set(f.intervals.map((x) => Math.round(x)))].sort()).toEqual([150, 90]);
    const bad = { ...s, firingOrder: [1, 1, 2, 3, 4, 5] };
    expect(firingFor(bad).ok).toBe(false);
    expect(canBuild(analyze(bad).issues)).toBe(false);
  });
});

describe('Builder: validation', () => {
  it('templates have no red and no yellow points', () => {
    for (const d of PRESETS) {
      const { issues } = analyze(presetToSpec(d));
      expect(issues.filter((i) => i.level !== 'info').map((i) => i.text), d.id).toEqual([]);
    }
  });

  it('only things the simulation cannot compute are red', () => {
    const red = (mod: (s: BuildSpec) => void, fuel: 'diesel' | 'petrol' = 'petrol') => {
      const s = blankSpec(fuel);
      mod(s);
      return analyze(s).issues.filter((i) => i.level === 'red').length > 0;
    };
    expect(red(() => {})).toBe(false);
    expect(red(() => {}, 'diesel')).toBe(false);
    expect(red((s) => { s.compressionRatio = 12; }, 'diesel')).toBe(true); // diesel does not ignite
    expect(red((s) => { s.conrodMm = 100; })).toBe(true); // piston hits the crank web
    expect(red((s) => { s.head.intakeValveMm = 45; s.head.exhaustValveMm = 40; })).toBe(true); // valves do not fit
    expect(red((s) => { s.drivetrain.drive = 'fwd'; s.drivetrain.mount = 'longitudinal'; })).toBe(true);
    expect(red((s) => { s.drivetrain.tyre = 'groß'; })).toBe(true);
    expect(red((s) => { s.charge.type = 'register'; })).toBe(true); // petrol register: B.2
    // allowed but risky (only yellow): huge boost on stock internals
    const s = blankSpec('petrol');
    s.charge.boostBar = 2.2;
    const { issues } = analyze(s);
    expect(canBuild(issues)).toBe(true);
    expect(issues.some((i) => i.level === 'yellow')).toBe(true);
  });
});

describe('Builder: generator', () => {
  it('is deterministic (same spec → same engine)', () => {
    const s = presetToSpec(PRESETS[1]);
    expect(JSON.stringify(buildEngine(s, 'custom-a', null))).toBe(JSON.stringify(buildEngine(structuredClone(s), 'custom-a', null)));
  });

  it('naturally aspirated engine: no turbo part, no boost lane, idles and pulls', () => {
    const s = naSpec();
    const cal = runTestBench(s);
    const def = buildEngine(s, 'custom-na', cal);
    expect(def.aspiration).toBe('na');
    expect(def.custom).toBe(true);
    expect(channelsFor(def).map((c) => c.id)).not.toContain('boost');
    expect(defaultLanes('petrol', 'na').flat()).not.toContain('boost');
    // plausible for a 2.0 NA with direct injection: ~130–165 PS, ~180–215 Nm
    expect(cal.rated.powerKw * PS).toBeGreaterThan(125);
    expect(cal.rated.powerKw * PS).toBeLessThan(165);
    expect(cal.rated.torqueNm).toBeGreaterThan(175);
    expect(cal.rated.torqueNm).toBeLessThan(215);
    const sim = started(def);
    expect(sim.damage.parts.some((p) => p.kind === 'turbo')).toBe(false);
    run(sim, 2);
    expect(Math.abs(sim.rpm - s.idleRpm)).toBeLessThan(120);
    sim.setDynoMode('hold');
    sim.setDynoTarget(3500);
    sim.setPedal(100);
    run(sim, 3);
    const snap = sim.snapshot();
    expect(snap.torqueNm).toBeGreaterThan(160);
    expect(snap.mapBarAbs).toBeLessThan(1.05);
  }, 30_000);
});

/**
 * Nachbau: every template rebuilt in the Builder (its own BuildSpec + test run) must land
 * near the series engine. Torque ±10 % for all. Power ±10 %, with two documented exceptions:
 * the 1.9 TDI 105 PS and the 1.0 TSI 115 PS are software-detuned series versions (the series ECU
 * runs λ ≈ 1.66 / takes boost back much more up top); the Builder's careful base map still makes
 * more there – README "Offene Punkte".
 */
const POWER_EXCEPTIONS: Record<string, [number, number]> = {
  'vw-19-tdi-pd-105': [-0.1, 0.25],
  'vw-10-tsi-r3-115': [-0.1, 0.18],
};

describe('Builder: Nachbau of the ten templates', () => {
  const results = new Map<string, BuildCal>();
  for (const d of PRESETS) {
    it(`${d.displayName}: test run lands near series`, () => {
      const cal = runTestBench(presetToSpec(d));
      results.set(d.id, cal);
      const dT = cal.rated.torqueNm / d.rated.torqueNm - 1;
      const dP = cal.rated.powerKw / d.rated.powerKw - 1;
      const [lo, hi] = POWER_EXCEPTIONS[d.id] ?? [-0.105, 0.105];
      expect(Math.abs(dT), `torque ${cal.rated.torqueNm} vs ${d.rated.torqueNm}`).toBeLessThan(0.1);
      expect(dP, `power ${Math.round(cal.rated.powerKw * PS)} vs ${Math.round(d.rated.powerKw * PS)} PS`).toBeGreaterThan(lo);
      expect(dP, `power ${Math.round(cal.rated.powerKw * PS)} vs ${Math.round(d.rated.powerKw * PS)} PS`).toBeLessThan(hi);
    }, 60_000);
  }
});

describe('Builder: sound of new layouts', () => {
  for (const [name, spec] of [['uneven V6 NA', unevenV6()], ['NA R4', naSpec()]] as const) {
    it(`${name}: start, full load, stop without clicks`, () => {
      const def = buildEngine(spec, 'custom-snd', null);
      const r = renderOffline(def, 7, [
        { at: 0, do: (s) => s.setKey(true) },
        { at: 0.2, do: (s) => s.start() },
        { at: 2.5, do: (s) => { s.setDynoMode('hold'); s.setDynoTarget(4000); s.setPedal(100); } },
        { at: 5, do: (s) => s.setPedal(0) },
        { at: 6.2, do: (s) => s.stop() },
      ]);
      let peak = 0;
      let maxStep = 0;
      for (let i = 1; i < r.left.length; i++) {
        expect(Number.isFinite(r.left[i])).toBe(true);
        peak = Math.max(peak, Math.abs(r.left[i]));
        maxStep = Math.max(maxStep, Math.abs(r.left[i] - r.left[i - 1]));
      }
      expect(peak).toBeLessThan(0.99);
      expect(peak).toBeGreaterThan(0.05);
      expect(maxStep).toBeLessThan(0.4);
    }, 30_000);
  }
});

describe('Builder: garage import', () => {
  it('accepts a valid custom slot and refuses a broken one', () => {
    const spec = naSpec();
    const build = { spec, cal: quickCal() };
    const ok = validateSlotImport({ format: 'engine-lab-slot', schema: 1, baseId: 'custom', name: 'X', data: {}, build });
    expect(ok.build?.spec.name).toBe('Sauger 2.0');
    const broken = structuredClone(build);
    broken.spec.compressionRatio = 30;
    expect(() => validateSlotImport({ format: 'engine-lab-slot', schema: 1, baseId: 'custom', name: 'X', data: {}, build: broken })).toThrow();
    expect(() => validateSlotImport({ format: 'engine-lab-slot', schema: 1, baseId: 'custom', name: 'X', data: {} })).toThrow();
  });
});

/** a calibration without the test run (enough for the import check) */
function quickCal(): BuildCal {
  return { v: 1, boostFull: [1, 1], rated: { powerKw: 100, powerRpm: 6000, torqueNm: 190, torqueRpm: 3500 }, curve: { rpm: [], nm: [] }, notes: [] };
}
