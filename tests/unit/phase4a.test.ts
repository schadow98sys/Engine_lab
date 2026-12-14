import { describe, expect, it } from 'vitest';
import { analyzeSegment } from '../../src/audio/analysis/orders';
import { renderOffline } from '../../src/audio/offline';
import { PRESETS, defForSlot, presetById } from '../../src/data/engines/index';
import type { EngineDefinition } from '../../src/data/engines/types';
import { EngineSim } from '../../src/sim/engine-sim';
import { UsageCounter, newEngineState, upgradeEngineState } from '../../src/sim/state/engine-state';
import { validateSlotImport } from '../../src/app/garage';

const DT = 1 / 20000;
const SR = 48000;
const run = (sim: EngineSim, s: number) => {
  for (let i = 0, n = Math.round(s / DT); i < n; i++) sim.step(DT);
};
const byId = (part: string): EngineDefinition => PRESETS.find((d) => d.id.includes(part))!;

function started(def: EngineDefinition): EngineSim {
  const sim = new EngineSim(def, 1);
  sim.reset(85);
  sim.setKey(true);
  run(sim, 0.05);
  sim.start();
  run(sim, 3);
  return sim;
}

describe('Phase 4a.1: diesel family plausibility', () => {
  for (const def of PRESETS.filter((d) => d.fuel === 'diesel' && !d.id.startsWith('vw-19'))) {
    it(`${def.displayName}: idles stable, rated power and torque within ±6 %`, () => {
      const sim = started(def);
      expect(sim.runState).toBe('run');
      let sum = 0;
      const n = 30000;
      for (let i = 0; i < n; i++) {
        sim.step(DT);
        sum += sim.rpm;
      }
      expect(Math.abs(sum / n - def.idleRpm)).toBeLessThan(80);
      sim.setDynoMode('hold');
      sim.setPedal(100);
      sim.setDynoTarget(def.rated.torqueRpm);
      run(sim, 5);
      const t = sim.snapshot();
      sim.setDynoTarget(def.rated.powerRpm);
      run(sim, 5);
      const p = sim.snapshot();
      const ratedPs = (def.rated.powerKw * 1000) / 735.5;
      expect(Math.abs(t.torqueNm - def.rated.torqueNm) / def.rated.torqueNm).toBeLessThan(0.06);
      expect(Math.abs(p.powerPs - ratedPs) / ratedPs).toBeLessThan(0.06);
      // no protection or warning reaction at stock full load
      expect(p.egtC).toBeLessThan(def.warnings.egtC[0]);
      expect(p.damageMaxPct).toBeLessThan(1);
    });
  }

  it('4.0 TDI: e-booster helps at low rpm, register turbo joins from ~2500 rpm', () => {
    const def = byId('40-tdi');
    const sim = started(def);
    sim.setDynoMode('hold');
    sim.setDynoTarget(1200);
    run(sim, 1);
    sim.setPedal(100);
    let eMax = 0;
    for (let i = 0; i < 20; i++) {
      run(sim, 0.05);
      eMax = Math.max(eMax, sim.snapshot().eBoostPct);
    }
    expect(eMax).toBeGreaterThan(50);
    run(sim, 4);
    expect(sim.snapshot().eBoostPct).toBeLessThan(5); // steady state: turbo alone
    expect(sim.snapshot().registerPct).toBeLessThan(5);
    sim.setDynoTarget(3500);
    run(sim, 5);
    const s = sim.snapshot();
    expect(s.registerPct).toBeGreaterThan(90);
    expect(s.turbo2Rpm).toBeGreaterThan(50000);
    expect(s.turbo2Rpm).toBeLessThan(def.turbo2!.maxRpm);
    expect(s.turboRpm).toBeLessThan(def.turbo.maxRpm);
  });

  it('every preset has its own gearbox', () => {
    const boxes = PRESETS.map((d) => JSON.stringify([d.drivetrain?.gears, d.drivetrain?.finalDrive]));
    expect(new Set(boxes).size).toBe(PRESETS.length);
    expect(byId('40-tdi').drivetrain!.gears.length).toBe(8);
    expect(byId('40-tdi').drivetrain!.transmission).toBe('automatic');
  });
});

describe('Phase 4a.1: every diesel sounds different', () => {
  const renders = new Map<string, ReturnType<typeof renderOffline>>();
  const get = (def: EngineDefinition) => {
    let r = renders.get(def.id);
    if (!r) {
      r = renderOffline(def, 6, [
        { at: 0, do: (s) => s.setKey(true) },
        { at: 0.2, do: (s) => s.start() },
        { at: 5, do: (s) => s.stop() },
      ]);
      renders.set(def.id, r);
    }
    return r;
  };
  const simRpm = (r: ReturnType<typeof renderOffline>, a: number, b: number) => {
    let sum = 0;
    const i0 = Math.round((a * SR) / 128);
    const i1 = Math.round((b * SR) / 128);
    for (let i = i0; i < i1; i++) sum += r.rpmTrack[i];
    return sum / (i1 - i0);
  };

  for (const def of PRESETS) {
    it(`${def.displayName}: idle dominated by the firing order (${def.cylinders / 2}.), no clicks at start/stop`, () => {
      const r = get(def);
      const a = analyzeSegment(r.left, SR, 2.5 * SR, 4.5 * SR, def.cylinders, simRpm(r, 2.5, 4.5));
      const o = (k: number) => a.orders.find((x) => x.order === k)!.db;
      const fo = def.cylinders / 2;
      expect(Math.max(o(fo), o(fo * 2))).toBeGreaterThan(-3);
      // half orders (uneven cylinders) stay well below the firing order
      expect(o(fo)).toBeGreaterThan(o(fo - 0.5) + 10);
      let peak = 0;
      let maxStep = 0;
      for (let i = 1; i < r.left.length; i++) {
        peak = Math.max(peak, Math.abs(r.left[i]));
        maxStep = Math.max(maxStep, Math.abs(r.left[i] - r.left[i - 1]));
      }
      expect(peak).toBeLessThan(0.99);
      expect(maxStep).toBeLessThan(0.4);
    });
  }

  it('injection hardness: PD and VP44 nail harder than common rail, piezo the softest', () => {
    // energy share in the 1–4 kHz bands at idle (the diesel "nail")
    const nail = (def: EngineDefinition) => {
      const r = get(def);
      const a = analyzeSegment(r.left, SR, 2.5 * SR, 4.5 * SR, def.cylinders, simRpm(r, 2.5, 4.5));
      const lin = a.bands.filter((b) => b.from >= 1000 && b.to <= 4000).reduce((s, b) => s + 10 ** (b.db / 10), 0);
      return 10 * Math.log10(lin);
    };
    const pd = nail(byId('19-tdi'));
    const cr = nail(byId('20-tdi'));
    const vp = nail(byId('25-tdi'));
    const pz = nail(byId('30-tdi'));
    expect(pd).toBeGreaterThan(cr + 2);
    expect(vp).toBeGreaterThan(cr);
    expect(vp).toBeGreaterThan(pz + 3);
    expect(cr).toBeGreaterThan(pz);
  });
});

describe('Phase 4a.1: engine state and garage slots', () => {
  it('upgrades unknown and partial saved state safely', () => {
    const parts = ['piston_1', 'turbo'];
    expect(upgradeEngineState(null, 's1', parts)).toEqual(newEngineState('s1', parts));
    const st = upgradeEngineState({ hours: 12.5, odometerKm: -4, parts: { turbo: { wear: 3 } }, history: 'x' }, 's2', parts);
    expect(st.slotId).toBe('s2');
    expect(st.hours).toBe(12.5);
    expect(st.odometerKm).toBe(0);
    expect(st.parts.turbo.wear).toBe(1);
    expect(st.parts.piston_1.wear).toBe(0);
    expect(st.history).toEqual([]);
  });

  it('counts hours always, km only on the roller', () => {
    const u = new UsageCounter();
    for (let i = 0; i < 3600; i++) u.step(1, true, 100, false);
    expect(u.hours).toBeCloseTo(1, 6);
    expect(u.km).toBe(0);
    for (let i = 0; i < 1800; i++) u.step(1, true, 100, true);
    expect(u.km).toBeCloseTo(50, 6);
  });

  it('slot definitions keep the base engine but get their own id and name', () => {
    const base = byId('25-tdi');
    const d = defForSlot(base.id, 'slot-x', 'Mein A6');
    expect(d.id).toBe('slot-x');
    expect(d.displayName).toBe('Mein A6');
    expect(d.cylinders).toBe(6);
    expect(presetById(base.id)!.id).toBe(base.id);
  });

  it('rejects broken slot imports before anything is written', () => {
    expect(() => validateSlotImport(null)).toThrow();
    expect(() => validateSlotImport({ format: 'x' })).toThrow();
    expect(() => validateSlotImport({ format: 'engine-lab-slot', schema: 2 })).toThrow();
    expect(() => validateSlotImport({ format: 'engine-lab-slot', schema: 1, baseId: 'nope', data: {} })).toThrow();
    const ok = validateSlotImport({ format: 'engine-lab-slot', schema: 1, baseId: byId('40-tdi').id, name: '  ', data: {} });
    expect(ok.name).toBe(byId('40-tdi').displayName);
  });
});
