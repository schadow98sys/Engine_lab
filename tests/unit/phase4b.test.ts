import { describe, expect, it } from 'vitest';
import { renderOffline } from '../../src/audio/offline';
import { PRESETS } from '../../src/data/engines/index';
import type { EngineDefinition } from '../../src/data/engines/types';
import { EngineSim } from '../../src/sim/engine-sim';
import { channelsFor } from '../../src/sim/log-channels';
import { PETROL_TABLES } from '../../src/sim/maps/petrol-tables';

const DT = 1 / 20000;
const SR = 48000;
const run = (sim: EngineSim, s: number) => {
  for (let i = 0, n = Math.round(s / DT); i < n; i++) sim.step(DT);
};
const byId = (part: string): EngineDefinition => PRESETS.find((d) => d.id.includes(part))!;
const PETROL = PRESETS.filter((d) => d.fuel === 'petrol');

function started(def: EngineDefinition, ron = 98): EngineSim {
  const sim = new EngineSim(def, 1);
  sim.setRon(ron);
  sim.reset(85);
  sim.setKey(true);
  run(sim, 0.05);
  sim.start();
  run(sim, 3);
  return sim;
}

function fullLoad(sim: EngineSim, rpm: number, s = 4) {
  sim.setDynoMode('hold');
  sim.setPedal(100);
  sim.setDynoTarget(rpm);
  run(sim, s);
  return sim.snapshot();
}

describe('Phase 4b.1: petrol engines plausibility', () => {
  it('has the petrol presets with all petrol tables', () => {
    expect(PETROL.map((d) => d.id)).toEqual(['vw-18t-20v-180', 'vw-20-tfsi-200', 'audi-25-tfsi-r5-340', 'bmw-30-n55-r6-306', 'vw-10-tsi-r3-115']);
    for (const d of PETROL) {
      for (const t of PETROL_TABLES) expect(d.ecu.tables[t.id], `${d.id} ${t.id}`).toBeDefined();
      expect(d.warnings.lights).not.toContain('GLOW');
      expect(d.warnings.lights).toContain('KNOCK');
    }
  });

  for (const def of PETROL) {
    it(`${def.displayName}: idles stable with manifold vacuum, rated power and torque within ±6 %`, () => {
      const sim = started(def);
      expect(sim.runState).toBe('run');
      let sum = 0;
      const n = 30000;
      for (let i = 0; i < n; i++) {
        sim.step(DT);
        sum += sim.rpm;
      }
      expect(Math.abs(sum / n - def.idleRpm)).toBeLessThan(60);
      const idle = sim.snapshot();
      expect(idle.mapBarAbs).toBeGreaterThan(0.18);
      expect(idle.mapBarAbs).toBeLessThan(0.45);
      expect(idle.lambda).toBeGreaterThan(0.95);
      expect(idle.lambda).toBeLessThan(1.05);
      // torque plateau: check the middle of it (the 2.0 TFSI peaks from 1800 rpm)
      const t = fullLoad(sim, 3000);
      const p = fullLoad(sim, def.rated.powerRpm);
      const ratedPs = (def.rated.powerKw * 1000) / 735.5;
      expect(Math.abs(t.torqueNm - def.rated.torqueNm) / def.rated.torqueNm).toBeLessThan(0.06);
      expect(Math.abs(p.powerPs - ratedPs) / ratedPs).toBeLessThan(0.06);
      // stock full load: rich enough, no knock control to speak of, no warnings, no damage
      expect(p.lambda).toBeLessThan(0.86);
      expect(p.knockRetardMax).toBeLessThan(2);
      expect(p.egtC).toBeLessThan(def.warnings.egtC[0]);
      expect(p.pMaxBar).toBeLessThan(def.warnings.pMaxBar[0]);
      expect(p.damageMaxPct).toBeLessThan(1);
      expect(p.injDutyPct).toBeLessThan(90);
    });
  }

  it('ROZ 91: the knock control pulls spark and the engine loses a little torque', () => {
    const def = byId('18t');
    const a = fullLoad(started(def, 98), 2500, 5);
    const b = fullLoad(started(def, 91), 2500, 5);
    expect(b.knockRetardMax).toBeGreaterThan(a.knockRetardMax + 1);
    expect(b.knockEvents).toBeGreaterThan(a.knockEvents);
    expect(b.torqueNm).toBeLessThan(a.torqueNm);
  });

  it('much too much spark knocks hard: warning light, piston load rises', () => {
    const def = byId('18t');
    const sim = started(def, 91);
    fullLoad(sim, 2500, 2);
    const ign = def.ecu.tables['ign.base'];
    // +15° everywhere and the knock threshold raised so the control does not catch it
    sim.ecu.maps.set('ign.base', ign.v.map((v) => v + 15));
    sim.ecu.maps.set('ign.knock', def.ecu.tables['ign.knock'].v.map(() => 5));
    // like the worker: lights are evaluated once per 4 ms tick
    let s = sim.snapshot();
    for (let t = 0; t < 6; t += 0.004) {
      run(sim, 0.004);
      sim.tools(0.004);
      s = sim.snapshot();
      sim.updateLights(0.004, s);
    }
    expect(s.knockLevel).toBeGreaterThan(0.1);
    const k = def.warnings.lights.indexOf('KNOCK');
    expect(s.lights[k]).toBeGreaterThan(0);
    expect(s.damageMaxPct).toBeGreaterThan(5);
  });

  it('blow-off valve opens when the throttle shuts on boost', () => {
    const sim = started(byId('18t'));
    fullLoad(sim, 3500, 3);
    expect(sim.snapshot().chargeBarAbs).toBeGreaterThan(1.4);
    sim.setPedal(0);
    let maxBov = 0;
    for (let i = 0; i < 0.3 / DT; i++) {
      sim.step(DT);
      if (sim.turbo.bovFlow > maxBov) maxBov = sim.turbo.bovFlow;
    }
    expect(maxBov).toBeGreaterThan(0.01);
  });

  it('DI: rail pressure builds with load, port injection stays at the regulator pressure', () => {
    const tfsi = fullLoad(started(byId('tfsi')), 4000, 3);
    expect(tfsi.injPressureBar).toBeGreaterThan(90);
    const port = fullLoad(started(byId('18t')), 4000, 3);
    expect(port.injPressureBar).toBeCloseTo(3, 1);
  });

  it('late overrun spark burns in the exhaust (pops), series spark does not', () => {
    const def = byId('18t');
    const sim = started(def);
    sim.setDynoMode('hold');
    sim.setDynoTarget(3000);
    sim.setPedal(25);
    run(sim, 2);
    expect(sim.snapshot().afterburn).toBeLessThan(0.01);
    sim.ecu.maps.set('ign.base', def.ecu.tables['ign.base'].v.map(() => -25));
    run(sim, 1.5);
    expect(sim.snapshot().afterburn).toBeGreaterThan(0.1);
  });

  it('log channels: petrol list without diesel-only channels', () => {
    const ids = channelsFor(byId('18t')).map((c) => c.id);
    for (const id of ['throttle', 'map', 'charge', 'lambdaTarget', 'ign', 'knockRetard', 'duty', 'clTrim', 'wg']) expect(ids).toContain(id);
    for (const id of ['smoke', 'lambdaMin', 'pilot', 'egr', 'vtg']) expect(ids).not.toContain(id);
  });
});

describe('Phase 4b.1: petrol sound', () => {
  for (const def of PETROL) {
    it(`${def.displayName}: start, full load, lift-off (pssh), stop without clicks`, () => {
      const r = renderOffline(def, 9, [
        { at: 0, do: (s) => s.setKey(true) },
        { at: 0.2, do: (s) => s.start() },
        { at: 2.5, do: (s) => { s.setDynoMode('hold'); s.setDynoTarget(3500); s.setPedal(100); } },
        { at: 6, do: (s) => s.setPedal(0) },
        { at: 8, do: (s) => s.stop() },
      ]);
      let peak = 0;
      let maxStep = 0;
      for (let i = 1; i < r.left.length; i++) {
        expect(Number.isFinite(r.left[i])).toBe(true);
        peak = Math.max(peak, Math.abs(r.left[i]));
        maxStep = Math.max(maxStep, Math.abs(r.left[i] - r.left[i - 1]));
      }
      expect(peak).toBeLessThan(0.99);
      expect(maxStep).toBeLessThan(0.4);
      // the blow-off adds high-frequency energy right after the lift-off
      const rms = (a: number, b: number) => {
        let s = 0;
        let prev = 0;
        for (let i = Math.round(a * SR); i < Math.round(b * SR); i++) {
          const d = r.left[i] - prev; // first difference ≈ high-pass
          prev = r.left[i];
          s += d * d;
        }
        return Math.sqrt(s / ((b - a) * SR));
      };
      expect(rms(6.02, 6.25)).toBeGreaterThan(rms(1.5, 2.3));
    });
  }
});
