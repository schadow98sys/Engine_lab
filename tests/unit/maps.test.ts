import { describe, expect, it } from 'vitest';
import { renderOffline } from '../../src/audio/offline';
import { VW_19_TDI_PD as def } from '../../src/data/engines/vw-19-tdi-pd';
import type { EngineDefinition } from '../../src/data/engines/types';
import { EngineSim } from '../../src/sim/engine-sim';
import { exportMap, serieMap, tablesFor, validateImport } from '../../src/sim/maps/registry';

const DT = 1 / 20000;
const run = (sim: EngineSim, s: number) => {
  for (let i = 0, n = Math.round(s / DT); i < n; i++) sim.step(DT);
};
type Edit = (sim: EngineSim) => void;
const add = (id: string, d: number): Edit => (sim) => {
  const t = sim.ecu.maps.byId.get(id)!;
  for (let i = 0; i < t.v.length; i++) t.v[i] += d;
};
const mul = (id: string, f: number): Edit => (sim) => {
  const t = sim.ecu.maps.byId.get(id)!;
  for (let i = 0; i < t.v.length; i++) t.v[i] *= f;
};
const fill = (id: string, v: number): Edit => (sim) => sim.ecu.maps.byId.get(id)!.v.fill(v);

function point(edit: Edit, rpm: number, pedal: number, seconds = 5) {
  const sim = new EngineSim(def);
  sim.setKey(true);
  run(sim, 0.05);
  sim.start();
  run(sim, 2.5);
  edit(sim);
  sim.setDynoMode('hold');
  sim.setDynoTarget(rpm);
  sim.setPedal(pedal);
  run(sim, seconds);
  return { sim, s: sim.snapshot() };
}

describe('Kennfeld-System', () => {
  it('wählt die Tabellen über die Kraftstoffart', () => {
    const diesel = tablesFor(def).map((t) => t.id);
    expect(diesel).toContain('timing.soi');
    expect(diesel).toContain('fuel.duration');
    expect(diesel).not.toContain('ign.base');
    const petrol = tablesFor({ fuel: 'petrol' } as EngineDefinition).map((t) => t.id);
    expect(petrol).toContain('ign.base');
    expect(petrol).toContain('fuel.lambda');
    expect(petrol).not.toContain('timing.soi');
  });

  it('Serie: alle Tabellen vorhanden, Achsen steigend, Werte in den Grenzen, Grid ≤ 14×9', () => {
    const serie = serieMap(def);
    for (const spec of tablesFor(def)) {
      const t = def.ecu.tables[spec.id];
      expect(t.x.length).toBeLessThanOrEqual(14);
      expect(t.y?.length ?? 1).toBeLessThanOrEqual(9);
      for (const ax of [t.x, t.y ?? []]) for (let i = 1; i < ax.length; i++) expect(ax[i]).toBeGreaterThan(ax[i - 1]);
      for (const v of serie.tables[spec.id]) {
        expect(v).toBeGreaterThanOrEqual(spec.min);
        expect(v).toBeLessThanOrEqual(spec.max);
      }
    }
  });

  it('JSON-Export → Import ergibt dieselben Werte, kaputte Dateien werden abgelehnt', () => {
    const serie = serieMap(def);
    const json = JSON.parse(JSON.stringify(exportMap(def, { ...serie, name: 'Stage 1' })));
    const back = validateImport(def, json);
    expect(back.name).toBe('Stage 1');
    expect(back.tables).toEqual(serie.tables);
    expect(() => validateImport(def, { ...json, engineId: 'other' })).toThrow(/nicht für/);
    const bad = JSON.parse(JSON.stringify(json));
    bad.tables['timing.soi'][3] = 99;
    expect(() => validateImport(def, bad)).toThrow(/außerhalb/);
    const short = JSON.parse(JSON.stringify(json));
    short.tables['fuel.torque'].pop();
    expect(() => validateImport(def, short)).toThrow(/Werte/);
  });

  it('PD-Dauer liefert in Serie die Wunschmenge (±3 %)', () => {
    const { s } = point(() => {}, 2000, 100);
    expect(Math.abs(s.mgActual - s.mg) / s.mg).toBeLessThan(0.03);
  });
});

describe('Kennfelder wirken sofort auf die Physik', () => {
  const serie = point(() => {}, 2000, 100).s;

  it('früherer Spritzbeginn: mehr Spitzendruck, härterer Druckanstieg, kühleres Abgas', () => {
    const s = point(add('timing.soi', 6), 2000, 100).s;
    expect(s.pMaxBar).toBeGreaterThan(serie.pMaxBar + 15);
    expect(s.combRateMax).toBeGreaterThan(serie.combRateMax * 1.2);
    expect(s.egtC).toBeLessThan(serie.egtC - 8);
    expect(s.torqueNm).toBeGreaterThan(serie.torqueNm - 2);
  });

  it('längere PD-Dauer: mehr Ist-Menge, mehr Drehmoment, heißeres Abgas, weniger Lambda', () => {
    const s = point(mul('fuel.duration', 1.2), 2000, 100).s;
    expect(s.mgActual).toBeGreaterThan(s.mg * 1.15);
    expect(s.torqueNm).toBeGreaterThan(serie.torqueNm * 1.12);
    expect(s.egtC).toBeGreaterThan(serie.egtC + 50);
    expect(s.lambda).toBeLessThan(serie.lambda - 0.15);
  });

  it('mehr Ladedruck-Soll: mehr Ladedruck und mehr Lambda', () => {
    const s = point(add('boost.target', 0.15), 2000, 100).s;
    expect(s.mapBarAbs).toBeGreaterThan(serie.mapBarAbs + 0.1);
    expect(s.lambda).toBeGreaterThan(serie.lambda + 0.05);
  });

  it('ohne Voreinspritzung nagelt er deutlich härter', () => {
    const s = point(fill('timing.pilot', 0), 2000, 100).s;
    expect(s.combRateMax).toBeGreaterThan(serie.combRateMax * 1.6);
  });

  it('AGR: weniger Frischluft, weichere Verbrennung', () => {
    const egr0 = point(fill('egr.rate', 0), 1500, 20).s;
    const egr45 = point(fill('egr.rate', 45), 1500, 20).s;
    expect(egr45.egrPct).toBeGreaterThan(40);
    expect(egr45.airMg).toBeLessThan(egr0.airMg * 0.7);
    expect(egr45.lambda).toBeLessThan(egr0.lambda * 0.6);
    expect(egr45.combRateMax).toBeLessThan(egr0.combRateMax * 0.95);
  });

  it('extreme Werte: Physik bleibt endlich und begrenzt, Schutzfunktionen greifen', () => {
    const { sim, s } = point((x) => {
      fill('fuel.torque', 75)(x);
      fill('fuel.smoke', 75)(x);
      fill('fuel.demand', 75)(x);
      mul('fuel.duration', 2)(x);
      fill('boost.target', 3.2)(x);
      fill('boost.vtg', 100)(x);
      add('timing.soi', 20)(x);
      fill('timing.pilot', 0)(x);
    }, 2500, 100, 8);
    for (const v of [s.torqueNm, s.egtC, s.mapBarAbs, s.pMaxBar, s.turboRpm, s.lambda, s.rpm]) expect(Number.isFinite(v)).toBe(true);
    expect(s.mgActual).toBeLessThanOrEqual(def.injection.maxMg + 1e-6);
    expect(s.injectorLimit || s.boostProtect || s.egtProtect).toBe(true);
    expect(s.pMaxBar).toBeLessThan(400);
    expect(s.turboRpm).toBeLessThanOrEqual(def.turbo.maxRpm);
    for (const c of sim.cylinders) expect(c.t).toBeLessThanOrEqual(3500);
  });

  it('Map-Wechsel im Lauf: Werte setzen wirkt ohne Neustart', () => {
    const { sim } = point(() => {}, 2000, 100);
    const before = sim.snapshot().torqueNm;
    const t = def.ecu.tables['fuel.torque'];
    sim.ecu.maps.set('fuel.torque', t.v.map((v) => v * 0.7));
    run(sim, 3);
    expect(sim.snapshot().torqueNm).toBeLessThan(before * 0.8);
  });
});

describe('Kennfeld → Sound', () => {
  /** RMS of the nail layer alone (all other layers muted) */
  function nailEnergy(edit: Edit): number {
    const res = renderOffline(def, 5, [
      { at: 0, do: (s) => { s.setKey(true); s.start(); } },
      { at: 2.0, do: (s) => { edit(s); s.setDynoMode('hold'); s.setDynoTarget(2000); s.setPedal(60); } },
    ], { profile: { reverb: 0, exhaust: 0, intake: 0, turboWhistle: 0, turboWhoosh: 0, mechanical: 0, pdTick: 0 } });
    const x = res.left;
    let e = 0;
    let n = 0;
    for (let i = Math.round(3.5 * 48000); i < x.length; i++) {
      const d = x[i] - x[i - 1]; // first difference ≈ high-pass
      e += d * d;
      n++;
    }
    return Math.sqrt(e / n);
  }

  it('früherer Spritzbeginn / ohne Pilot nagelt hörbar lauter, später leiser', () => {
    const base = nailEnergy(() => {});
    const early = nailEnergy(add('timing.soi', 6));
    const nopilot = nailEnergy(fill('timing.pilot', 0));
    const late = nailEnergy(add('timing.soi', -4));
    expect(early).toBeGreaterThan(base * 1.15);
    expect(nopilot).toBeGreaterThan(base * 1.15);
    expect(late).toBeLessThan(base);
  });

  it('harter Map-Wechsel bei Last knackt nicht', () => {
    const res = renderOffline(def, 5, [
      { at: 0, do: (s) => { s.setKey(true); s.start(); } },
      { at: 1.5, do: (s) => { s.setDynoMode('hold'); s.setDynoTarget(2200); s.setPedal(100); } },
      { at: 3.5, do: (s) => { add('timing.soi', 8)(s); mul('fuel.duration', 1.3)(s); add('boost.target', 0.2)(s); } },
    ], { profile: { nail: 0, pdTick: 0, mechanical: 0, reverb: 0 } });
    const x = res.left;
    const curv = (a: number, b: number) => {
      let m = 0;
      for (let i = Math.max(2, a); i < b; i++) m = Math.max(m, Math.abs(x[i] - 2 * x[i - 1] + x[i - 2]));
      return m;
    };
    const steady = curv(2.8 * 48000, 3.45 * 48000);
    const after = curv(3.5 * 48000, 3.7 * 48000);
    expect(after).toBeLessThan(steady * 2 + 1e-3);
  });
});
