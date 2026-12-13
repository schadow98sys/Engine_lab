import { describe, expect, it } from 'vitest';
import { VW_19_TDI_PD } from '../../src/data/engines/vw-19-tdi-pd';
import { EngineSim } from '../../src/sim/engine-sim';

const DT = 1 / 20000;

function run(sim: EngineSim, seconds: number, dt = DT): void {
  const n = Math.round(seconds / dt);
  for (let i = 0; i < n; i++) sim.step(dt);
}

function started(tempC = 85, seed = 1): EngineSim {
  const sim = new EngineSim(VW_19_TDI_PD, seed);
  sim.reset(tempC);
  sim.setKey(true);
  run(sim, 0.05);
  sim.start();
  run(sim, 3);
  return sim;
}

function avgRpm(sim: EngineSim, seconds: number): { avg: number; min: number; max: number } {
  const n = Math.round(seconds / DT);
  let sum = 0;
  let min = Infinity;
  let max = 0;
  for (let i = 0; i < n; i++) {
    sim.step(DT);
    const r = sim.rpm;
    sum += r;
    if (r < min) min = r;
    if (r > max) max = r;
  }
  return { avg: sum / n, min, max };
}

function wotAt(sim: EngineSim, rpm: number): { torque: number; power: number; boost: number; egt: number } {
  sim.setDynoMode('hold');
  sim.setDynoTarget(rpm);
  sim.setPedal(100);
  run(sim, 5);
  const s = sim.snapshot();
  return { torque: s.torqueNm, power: s.powerPs, boost: s.mapBarAbs, egt: s.egtC };
}

describe('1.9 TDI PD plausibility', () => {
  it('starts warm and idles stable at ~880 rpm', () => {
    const sim = started();
    expect(sim.runState).toBe('run');
    const r = avgRpm(sim, 2);
    expect(r.avg).toBeGreaterThan(855);
    expect(r.avg).toBeLessThan(905);
    const s = sim.snapshot();
    expect(s.mg).toBeGreaterThan(1.5);
    expect(s.mg).toBeLessThan(8);
    expect(s.egtC).toBeGreaterThan(100);
    expect(s.egtC).toBeLessThan(250);
  });

  it('full-load torque ≈ 250 Nm around 1900 rpm (±8 %)', () => {
    const sim = started();
    const r = wotAt(sim, 1900);
    expect(r.torque).toBeGreaterThan(250 * 0.92);
    expect(r.torque).toBeLessThan(250 * 1.08);
    expect(r.boost).toBeGreaterThan(1.95);
    expect(r.boost).toBeLessThan(2.3);
  });

  it('rated power ≈ 105 PS around 4000 rpm (±8 %)', () => {
    const sim = started();
    wotAt(sim, 3000);
    const r = wotAt(sim, 4000);
    expect(r.power).toBeGreaterThan(105 * 0.92);
    expect(r.power).toBeLessThan(105 * 1.08);
    expect(r.egt).toBeGreaterThan(600);
    expect(r.egt).toBeLessThan(800);
  });

  it('governor: free-revving at full pedal never exceeds ~4900 rpm', () => {
    const sim = started();
    sim.setPedal(100);
    const r = avgRpm(sim, 4);
    expect(r.max).toBeLessThan(4900);
    expect(sim.snapshot().governorActive).toBe(true);
  });

  it('turbo lag: boost needs time to build from idle at 2000 rpm hold', () => {
    const sim = started();
    sim.setDynoMode('hold');
    sim.setDynoTarget(2000);
    run(sim, 2);
    sim.setPedal(100);
    run(sim, 0.2);
    const early = sim.snapshot().mapBarAbs;
    run(sim, 2.5);
    const late = sim.snapshot().mapBarAbs;
    expect(early).toBeLessThan(1.5);
    expect(late).toBeGreaterThan(1.95);
  });

  it('stop cuts fuel and the engine spins down', () => {
    const sim = started();
    sim.stop();
    run(sim, 3);
    expect(sim.rpm).toBeLessThan(5);
    expect(sim.snapshot().mg).toBe(0);
  });

  it('cold start at 0 °C works with glow plugs and idles higher', () => {
    const sim = new EngineSim(VW_19_TDI_PD);
    sim.reset(0);
    sim.setKey(true);
    expect(sim.runState).toBe('glow');
    run(sim, sim.glowRemaining + 0.1);
    sim.start();
    run(sim, 4);
    expect(sim.runState).toBe('run');
    const r = avgRpm(sim, 1);
    expect(r.avg).toBeGreaterThan(930);
  });

  it('pull mode ramps to the governor start and ends by itself', () => {
    const sim = started();
    sim.setDynoMode('pull');
    let finished = false;
    for (let t = 0; t < 16 && !finished; t += 0.1) {
      run(sim, 0.1);
      const s = sim.snapshot();
      if (s.pullFinished) finished = true;
    }
    expect(finished).toBe(true);
    expect(sim.dyno.mode).toBe('free');
  });

  it('stays numerically sane (no NaN) and works at reduced sim rate', () => {
    for (const rate of [20000, 10000, 7500]) {
      const sim = new EngineSim(VW_19_TDI_PD);
      sim.reset(85);
      sim.setKey(true);
      sim.start();
      run(sim, 3, 1 / rate);
      sim.setPedal(100);
      run(sim, 3, 1 / rate);
      const s = sim.snapshot();
      for (const v of [s.rpm, s.torqueNm, s.mapBarAbs, s.egtC, s.coolantC, s.turboRpm]) expect(Number.isFinite(v)).toBe(true);
      expect(s.rpm).toBeGreaterThan(3500);
      expect(s.rpm).toBeLessThan(4900);
    }
  });
});
