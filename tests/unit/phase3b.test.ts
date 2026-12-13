import { describe, expect, it } from 'vitest';
import { renderOffline } from '../../src/audio/offline';
import { VW_19_TDI_PD as def } from '../../src/data/engines/vw-19-tdi-pd';
import { damageParts } from '../../src/sim/damage';
import { EngineSim } from '../../src/sim/engine-sim';
import { PullRecorder } from '../../src/sim/pull-recorder';

const DT = 1e-4;
const spec = def.drivetrain!;
const parts = damageParts(def);
const iGearbox = parts.findIndex((p) => p.kind === 'gearbox');
const iClutch = parts.findIndex((p) => p.kind === 'clutch');

function run(sim: EngineSim, s: number, each?: () => void): void {
  const n = Math.round(s / DT);
  for (let i = 0; i < n; i++) {
    sim.step(DT);
    if (i % 40 === 39) {
      sim.tools(0.004);
      each?.();
    }
  }
}

function started(mode: 'auto' | 'manual' = 'auto'): EngineSim {
  const sim = new EngineSim(def, 1);
  sim.reset(85);
  sim.setKey(true);
  run(sim, 0.05);
  sim.start();
  run(sim, 2.5);
  sim.setStand('roller');
  sim.setShiftMode(mode);
  run(sim, 0.3);
  return sim;
}

describe('Getriebedaten 1.9 TDI (Golf V, 5-Gang)', () => {
  it('Übersetzungen und Reifen ergeben plausible km/h pro 1000 rpm', () => {
    const circ = 2 * Math.PI * spec.tyreRadius;
    const kmhPer1000 = (g: number) => ((1000 / (spec.gears[g] * spec.finalDrive)) * circ * 60) / 1000;
    // Golf V 1.9 TDI 5-Gang: ca. 9 / 17 / 26 / 36 / 47 km/h pro 1000 rpm
    expect(kmhPer1000(0)).toBeGreaterThan(8);
    expect(kmhPer1000(0)).toBeLessThan(10);
    expect(kmhPer1000(4)).toBeGreaterThan(44);
    expect(kmhPer1000(4)).toBeLessThan(50);
  });
});

describe('Antriebsstrang auf der Rolle (Modus Straße)', () => {
  it('0–100 km/h mit Vollgas und Automatik-Kupplung ≈ 11,3 s (± 1,2 s)', () => {
    const sim = started('auto');
    sim.requestGear(1);
    run(sim, 0.3);
    sim.setPedal(100);
    let t = 0;
    let t100 = -1;
    run(sim, 16, () => {
      t += 0.004;
      const s = sim.snapshot();
      // shift at 4300 rpm like a driver would
      if (s.rpm > 4300 && s.gear < 5 && s.clutchLocked) sim.requestGear(s.gear + 1);
      if (t100 < 0 && s.speedKmh >= 100) t100 = t;
    });
    expect(t100).toBeGreaterThan(10.1);
    expect(t100).toBeLessThan(12.5);
    expect(sim.stallCount).toBe(0);
  });

  it('Höchstgeschwindigkeit im 5. Gang ≈ 187 km/h (± 5 %)', () => {
    const sim = started('auto');
    sim.requestGear(5);
    run(sim, 0.3);
    // put the car near Vmax (as if it had accelerated) and let it settle
    sim.drive!.omegaW = 175 / 3.6 / spec.tyreRadius;
    sim.setPedal(100);
    run(sim, 1.5);
    const v0 = sim.snapshot().speedKmh;
    run(sim, 25);
    const v = sim.snapshot().speedKmh;
    expect(Math.abs(v - v0)).toBeLessThan(25);
    expect(v).toBeGreaterThan(187 * 0.95);
    expect(v).toBeLessThan(187 * 1.05);
  });
});

describe('Rollen-Pull im 4. Gang + Auslauf', () => {
  it('Radleistung < Motorleistung, errechnete Motorleistung passt zur Serie (−9 … +3 %)', () => {
    const sim = started('auto');
    const rec = new PullRecorder(sim.geo.displacement * def.cylinders * 1000, def.cylinders);
    rec.tyreRadius = spec.tyreRadius;
    sim.setRollerMode('pull');
    let run1: ReturnType<PullRecorder["sample"]> | null = null;
    run(sim, 40, () => {
      const s = sim.snapshot();
      const r = rec.sample(s);
      if (r) run1 = r;
    });
    expect(run1).not.toBeNull();
    const r = run1!;
    expect(r.stand).toBe('roller');
    expect(r.gear).toBe(4);
    const peakEng = Math.max(...r.ps);
    const peakWheel = Math.max(...r.wheelPs!);
    expect(peakWheel).toBeLessThan(peakEng);
    expect(peakWheel).toBeGreaterThan(peakEng * 0.8);
    expect(peakEng).toBeGreaterThan(105 * 0.91);
    expect(peakEng).toBeLessThan(105 * 1.03);
  });
});

describe('Schalten mit Kupplung (manuell)', () => {
  it('ohne Kupplung: Gang geht nicht rein, kracht, Getriebe nimmt Schaden', () => {
    const sim = started('manual');
    sim.requestGear(1);
    expect(sim.drive!.gear).toBe(0);
    run(sim, 0.1);
    const s = sim.snapshot();
    expect(s.grindCount).toBe(1);
    expect(s.shiftHint).toContain('Kupplung');
    expect(s.damageLoad[iGearbox]).toBeGreaterThan(0);
  });

  it('Kupplung schnappen lassen ohne Gas würgt ab; mit Gefühl fährt er an', () => {
    const sim = started('manual');
    sim.setClutch(1);
    run(sim, 0.2);
    sim.requestGear(1);
    expect(sim.drive!.gear).toBe(1);
    sim.setClutch(0);
    run(sim, 1);
    expect(sim.stallCount).toBe(1);
    // restart with the clutch pressed, then a smooth launch with a bit of throttle
    sim.setClutch(1);
    sim.start();
    run(sim, 2.5);
    expect(sim.runState).toBe('run');
    sim.setPedal(25);
    for (let p = 1; p >= 0; p -= 0.05) {
      sim.setClutch(p);
      run(sim, 0.12);
    }
    run(sim, 2);
    const s = sim.snapshot();
    expect(sim.stallCount).toBe(1);
    expect(s.clutchLocked).toBe(true);
    expect(s.speedKmh).toBeGreaterThan(10);
  });

  it('Runterschalten, das überdreht (100 km/h in den 1.), schadet dem Getriebe', () => {
    const sim = started('auto');
    sim.requestGear(4);
    run(sim, 0.5);
    sim.drive!.omegaW = 100 / 3.6 / spec.tyreRadius;
    run(sim, 1.5);
    sim.setShiftMode('manual');
    sim.setClutch(1);
    run(sim, 0.2);
    const before = sim.snapshot().damageLoad[iGearbox];
    sim.requestGear(1);
    sim.setClutch(0);
    run(sim, 1);
    expect(sim.snapshot().damageLoad[iGearbox]).toBeGreaterThan(before + 0.3);
  });

  it('Kupplung schleifen lassen: Belag wird heiß und verschleißt', () => {
    const sim = started('manual');
    sim.setClutch(1);
    run(sim, 0.2);
    sim.requestGear(1);
    sim.setRollerMode('hold');
    sim.setRollerTarget(0);
    sim.setPedal(100);
    // half clutch against the brake = pure slip
    sim.setClutch(0.5);
    let maxT = 0;
    run(sim, 30, () => {
      maxT = Math.max(maxT, sim.snapshot().clutchTempC);
    });
    expect(maxT).toBeGreaterThan(250);
    expect(sim.snapshot().damageLoad[iClutch]).toBeGreaterThan(0);
  });

  it('ist deterministisch', () => {
    const a = started('auto');
    const b = started('auto');
    for (const sim of [a, b]) {
      sim.requestGear(1);
      sim.setPedal(60);
    }
    run(a, 3);
    run(b, 3);
    expect(a.snapshot().speedKmh).toBe(b.snapshot().speedKmh);
    expect(a.rpm).toBe(b.rpm);
  });
});

describe('Antriebs-Sound (offline, gleicher Code wie im Worklet)', () => {
  const SR = 48000;
  const scen = (roller: boolean) => {
    const sim = new EngineSim(def, 1);
    sim.reset(85);
    return renderOffline(def, 7, [
      { at: 0, do: (s) => { s.setKey(true); s.start(); } },
      ...(roller
        ? [
            { at: 2, do: (s: EngineSim) => { s.setStand('roller'); s.setShiftMode('auto'); } },
            { at: 2.3, do: (s: EngineSim) => { s.requestGear(1); s.setPedal(60); } },
            { at: 3.6, do: (s: EngineSim) => s.requestGear(2) },
            { at: 4.8, do: (s: EngineSim) => { s.setShiftMode('manual'); s.requestGear(3); } }, // grind
            { at: 5.6, do: (s: EngineSim) => s.setPedal(0) },
          ]
        : [{ at: 2.3, do: (s: EngineSim) => s.setPedal(60) }, { at: 5.6, do: (s: EngineSim) => s.setPedal(0) }]),
    ], { sim });
  };
  const base = scen(false);
  const dt = scen(true);

  it('Getriebeheulen, Rolle, Krachen: endlich, nicht übersteuert, ohne Klicks', () => {
    let peak = 0;
    let maxStep = 0;
    let baseStep = 0;
    for (let i = 1; i < dt.left.length; i++) {
      expect(Number.isFinite(dt.left[i])).toBe(true);
      peak = Math.max(peak, Math.abs(dt.left[i]));
      if (i > 2 * SR) {
        maxStep = Math.max(maxStep, Math.abs(dt.left[i] - dt.left[i - 1]));
        baseStep = Math.max(baseStep, Math.abs(base.left[i] - base.left[i - 1]));
      }
    }
    expect(peak).toBeLessThan(0.99);
    expect(maxStep).toBeLessThan(baseStep * 1.6 + 0.02);
  });
});
