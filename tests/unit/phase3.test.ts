import { describe, expect, it } from 'vitest';
import { logToCsv, type SavedLog } from '../../src/app/log-buffer';
import { runPeaks } from '../../src/app/runs';
import { renderOffline } from '../../src/audio/offline';
import { VW_19_TDI_PD as def } from '../../src/data/engines/vw-19-tdi-pd';
import { correctionFactor } from '../../src/sim/correction';
import { EngineSim, type SimSnapshot } from '../../src/sim/engine-sim';
import { PullRecorder } from '../../src/sim/pull-recorder';
import { WarningLights } from '../../src/sim/warnings';

const DT = 1 / 10000;

/** like the worker: physics steps + tools every 4 ms */
function run(sim: EngineSim, seconds: number, each?: (s: SimSnapshot) => void): void {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) {
    sim.step(DT);
    if (i % 40 === 39) {
      sim.tools(40 * DT);
      if (each) each(sim.snapshot());
    }
  }
}

function started(): EngineSim {
  const sim = new EngineSim(def, 1);
  sim.reset(85);
  sim.setKey(true);
  run(sim, 0.05);
  sim.start();
  run(sim, 2.5);
  return sim;
}

function edit(sim: EngineSim, id: string, f: (v: number) => number): void {
  const t = sim.ecu.maps.byId.get(id)!;
  for (let i = 0; i < t.v.length; i++) t.v[i] = f(t.v[i]);
}

/** the tune that bends rods within seconds (also used in the e2e check) */
function extremeTune(sim: EngineSim): void {
  edit(sim, 'fuel.torque', () => 75);
  edit(sim, 'fuel.smoke', () => 75);
  edit(sim, 'fuel.duration', (v) => v * 1.6);
  edit(sim, 'boost.target', () => 3.2);
  edit(sim, 'boost.limit', () => 3.4);
  edit(sim, 'timing.soi', (v) => v + 10);
}

describe('Leistungskorrektur', () => {
  it('ist 1,0 bei den Normbedingungen der jeweiligen Norm', () => {
    expect(correctionFactor('none', 950, 35)).toBe(1);
    expect(correctionFactor('din', 1013, 20)).toBeCloseTo(1, 3);
    expect(correctionFactor('sae', 990, 25)).toBeCloseTo(1, 3);
    expect(correctionFactor('ewg', 990, 25, 50)).toBeCloseTo(1, 3);
  });
  it('korrigiert heiße, dünne Luft nach oben und kalte, dichte nach unten', () => {
    for (const n of ['din', 'sae', 'ewg'] as const) {
      expect(correctionFactor(n, 950, 35)).toBeGreaterThan(1.02);
      expect(correctionFactor(n, 1030, 5)).toBeLessThan(1);
    }
  });
});

describe('Warnleuchten', () => {
  it('Serie unter Volllast: keine Leuchte an', () => {
    const sim = started();
    sim.setDynoMode('hold');
    sim.setDynoTarget(2500);
    sim.setPedal(100);
    let lit = 0;
    run(sim, 8, (s) => {
      sim.updateLights(0.004, s);
      for (let i = 0; i < s.lights.length; i++) if (s.lights[i] && def.warnings.lights[i] !== 'GLOW') lit++;
    });
    expect(lit).toBe(0);
  });

  it('kurze Spitze → kurzes Blinken, Dauerzustand → an; rot sofort', () => {
    const sim = started();
    const L = new WarningLights(def);
    const s = sim.snapshot();
    const egt = L.indexOf('EGT');
    const hot = { ...s, egtC: def.warnings.egtC[0] + 20 };
    const red = { ...s, egtC: def.warnings.egtC[1] + 20 };
    // 0.1 s yellow spike: never "on", but flashes afterwards
    for (let t = 0; t < 0.1; t += 0.01) L.update(0.01, hot, 0);
    expect(L.level[egt]).toBe(0);
    L.update(0.01, s, 0);
    expect(L.flash[egt]).toBe(1);
    // steady yellow after minOn
    for (let t = 0; t < 0.5; t += 0.01) L.update(0.01, hot, 0);
    expect(L.level[egt]).toBe(1);
    // red immediately
    L.update(0.01, red, 0);
    expect(L.level[egt]).toBe(2);
    // ignition off: dark
    L.update(0.01, { ...red, keyOn: false }, 0);
    L.update(1, { ...red, keyOn: false }, 0);
    expect(L.level[egt]).toBe(0);
  });
});

describe('Dyno-Pull', () => {
  it('nimmt eine Kurve auf, Spitzen passen zur Serie (105 PS / 250 Nm ± 8 %)', () => {
    const sim = started();
    const rec = new PullRecorder(sim.geo.displacement * def.cylinders * 1000, def.cylinders);
    sim.setDynoMode('pull');
    sim.setPedal(100);
    let done: ReturnType<PullRecorder['sample']> = null;
    run(sim, 20, (s) => {
      const r = rec.sample(s);
      if (r) done = r;
    });
    expect(done).not.toBeNull();
    const r = done!;
    expect(r.rpm.length).toBeGreaterThan(30);
    const p = runPeaks({ ...r, id: 'x', name: 'x', engineId: def.id, mapName: 'Serie', createdAt: 0, pinned: false }, 'none');
    expect(p.ps).toBeGreaterThan(105 * 0.92);
    expect(p.ps).toBeLessThan(105 * 1.08);
    expect(p.nm).toBeGreaterThan(250 * 0.92);
    expect(p.nm).toBeLessThan(250 * 1.08);
    expect(p.nmRpm).toBeLessThan(p.psRpm);
  });
});

describe('Schadensmodell', () => {
  it('Serie hält 90 s Volllast bei 4000 rpm ohne Warnung', () => {
    const sim = started();
    sim.setDynoMode('hold');
    sim.setDynoTarget(4000);
    sim.setPedal(100);
    run(sim, 90);
    expect(sim.damage.maxLoadPct).toBeLessThan(50);
    expect(sim.damage.events.length).toBe(0);
    expect([...sim.damage.stage].every((x) => x === 0)).toBe(true);
  });

  it('Extrem-Tune: Pleuel verbiegen sofort, deterministisch, Motor geht aus', () => {
    const go = () => {
      const sim = started();
      extremeTune(sim);
      sim.setDynoMode('hold');
      sim.setDynoTarget(2000);
      sim.setPedal(100);
      run(sim, 12);
      return sim;
    };
    const a = go();
    const b = go();
    expect(a.damage.events.length).toBeGreaterThan(0);
    expect(a.damage.events.some((e) => e.partId.startsWith('rod_'))).toBe(true);
    expect(a.damage.events.map((e) => e.title)).toEqual(b.damage.events.map((e) => e.title));
    expect([...a.damage.load]).toEqual([...b.damage.load]);
    expect(a.snapshot().seized).toBe(true);
    // seized: start does nothing
    a.start();
    run(a, 1);
    expect(a.rpm).toBeLessThan(50);
    // repair → runs again (pedal off, otherwise the tune breaks it right away)
    a.setPedal(0);
    a.setDynoMode('free');
    a.repair();
    expect(a.damage.maxLoadPct).toBe(0);
    a.start();
    run(a, 2.5);
    expect(a.rpm).toBeGreaterThan(600);
  });

  it('Schalter "Schäden aus": Belastung zählt, nichts geht kaputt', () => {
    const sim = started();
    sim.damage.enabled = false;
    extremeTune(sim);
    sim.setDynoMode('hold');
    sim.setDynoTarget(2000);
    sim.setPedal(100);
    run(sim, 8);
    expect(sim.damage.maxLoadPct).toBeGreaterThan(50);
    expect(sim.damage.maxLoadPct).toBeLessThan(100);
    expect([...sim.damage.stage].every((x) => x === 0)).toBe(true);
    expect(sim.snapshot().seized).toBe(false);
  });
});

describe('Log-Export', () => {
  it('CSV für deutsches Excel: Semikolon, Dezimalkomma, BOM', () => {
    const log: SavedLog = {
      id: 'a', name: 'n', createdAt: 0, engineId: def.id, mapName: 'Serie', channelIds: ['rpm', 'boost'],
      t0: 0, dt: 0.02, n: 2, data: new Float32Array([800, 0.25, 1500, 1.5]), events: [],
    };
    const csv = logToCsv(log, [{ label: 'Drehzahl', unit: 'rpm', decimals: 0 }, { label: 'Ladedruck', unit: 'bar', decimals: 2 }]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const lines = csv.slice(1).trim().split('\r\n');
    expect(lines[0]).toBe('Zeit [s];Drehzahl [rpm];Ladedruck [bar]');
    expect(lines[1]).toBe('0,00;800;0,25');
    expect(lines[2]).toBe('0,02;1500;1,50');
  });
});

describe('Schadens-Sound (offline, gleicher Code wie im Worklet)', () => {
  const rms = (x: Float32Array, a: number, b: number) => {
    let s = 0;
    for (let i = a; i < b; i++) s += x[i] * x[i];
    return Math.sqrt(s / (b - a));
  };
  const SR = 48000;
  const scenario = (load: number[], stage: number[]) => {
    const sim = new EngineSim(def, 1);
    return renderOffline(def, 4, [
      { at: 0, do: (s) => { s.setKey(true); s.start(); } },
      { at: 0.01, do: (s) => s.damage.restore(load, stage, '') },
    ], { sim });
  };
  const n = def.cylinders;
  const parts = 2 * n + 3;
  const zero = new Array<number>(parts).fill(0);
  const base = scenario(zero, zero);

  it('Lagerschaden klopft hörbar, ohne zu übersteuern', () => {
    const load = zero.slice();
    const stage = zero.slice();
    load[2 * n] = 1.2;
    stage[2 * n] = 1;
    const res = scenario(load, stage);
    let peak = 0;
    for (let i = 0; i < res.left.length; i++) {
      expect(Number.isFinite(res.left[i])).toBe(true);
      peak = Math.max(peak, Math.abs(res.left[i]));
    }
    expect(peak).toBeLessThan(0.99);
    expect(rms(res.left, 2.5 * SR, 3.8 * SR)).toBeGreaterThan(rms(base.left, 2.5 * SR, 3.8 * SR) * 1.3);
  });

  it('Dichtung + Turbo: Zischen/Schleifen ohne Klicks im Dauerlauf', () => {
    const load = zero.slice();
    const stage = zero.slice();
    load[2 * n + 1] = 1.2;
    stage[2 * n + 1] = 1;
    load[2 * n + 2] = 1.2;
    stage[2 * n + 2] = 1;
    const res = scenario(load, stage);
    let peak = 0;
    let maxStep = 0;
    let baseStep = 0;
    for (let i = Math.round(2.5 * SR); i < 3.8 * SR; i++) {
      peak = Math.max(peak, Math.abs(res.left[i]));
      maxStep = Math.max(maxStep, Math.abs(res.left[i] - res.left[i - 1]));
      baseStep = Math.max(baseStep, Math.abs(base.left[i] - base.left[i - 1]));
    }
    expect(peak).toBeLessThan(0.99);
    // the noise layers are band-limited: steepest sample step stays near the clean engine
    expect(maxStep).toBeLessThan(baseStep * 1.6 + 0.02);
  });
});
