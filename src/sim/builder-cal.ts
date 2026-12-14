import { buildEngine, defaultCal, gearboxRatingNm, petrolSpark, rpmAxis } from '../data/engines/builder/generate';
import type { BuildCal, BuildSpec } from '../data/engines/builder/spec';
import type { EngineDefinition } from '../data/engines/types';
import { EngineSim, type SimSnapshot } from './engine-sim';

/**
 * Prüflauf (test run) of a Builder engine: the engine runs warm on the engine dyno in the
 * simulation (fast, without real time), full load at every rpm point of the maps. Where a limit
 * is exceeded the base map is made safer – spark back off knock, richer against EGT, less boost
 * when the turbo overspeeds or cannot deliver, less fuel against smoke / EGT / peak pressure.
 * Result: a careful series-like map. Same input → same result (the simulation is deterministic).
 */

const DT = 1 / 15000;
const r1 = (v: number): number => Math.round(v * 10) / 10;
const r2 = (v: number): number => Math.round(v * 100) / 100;

export interface CalProgress {
  /** 0…1 */
  frac: number;
  text: string;
}

interface Point {
  rpm: number;
  nm: number;
  lambda: number;
  egt: number;
  pmax: number;
  rate: number;
  turboRel: number;
  charge: number;
  target: number;
  knockRetard: number;
  knock: number;
  smoke: number;
  duty: number;
  fuelLimit: boolean;
  airMg: number;
}

function run(sim: EngineSim, seconds: number): void {
  for (let i = 0, n = Math.round(seconds / DT); i < n; i++) sim.step(DT);
}

/** average the interesting values over a window (s) at the current operating point */
function measure(sim: EngineSim, def: EngineDefinition, seconds: number): Point {
  const p: Point = { rpm: 0, nm: 0, lambda: 0, egt: 0, pmax: 0, rate: 0, turboRel: 0, charge: 0, target: 0, knockRetard: 0, knock: 0, smoke: 0, duty: 0, fuelLimit: false, airMg: 0 };
  const n = 10;
  let s: SimSnapshot;
  for (let k = 0; k < n; k++) {
    run(sim, seconds / n);
    s = sim.snapshot();
    p.rpm += s.rpm / n;
    p.nm += s.torqueNm / n;
    p.airMg += s.airMg / n;
    p.lambda += Math.min(4, s.lambda) / n;
    p.egt = Math.max(p.egt, s.egtC);
    p.pmax = Math.max(p.pmax, s.pMaxBar);
    p.rate = Math.max(p.rate, s.combRateMax);
    p.turboRel = Math.max(p.turboRel, Math.max(s.turboRpm / def.turbo.maxRpm, def.turbo2 ? s.turbo2Rpm / def.turbo2.maxRpm : 0));
    p.charge += (def.fuel === 'petrol' ? s.chargeBarAbs : s.mapBarAbs) / n;
    p.target += (def.fuel === 'petrol' ? s.boostTargetBar + s.ambientMbar / 1000 : s.boostTargetBar) / n;
    p.knockRetard = Math.max(p.knockRetard, s.knockRetardMax ?? 0);
    p.knock = Math.max(p.knock, s.knockLevel ?? 0);
    p.smoke = Math.max(p.smoke, s.smokeK);
    p.duty = Math.max(p.duty, s.injDutyPct ?? 0);
    if (s.injectorLimit) p.fuelLimit = true;
  }
  return p;
}

function newSim(spec: BuildSpec, cal: BuildCal): { sim: EngineSim; def: EngineDefinition } {
  const def = buildEngine(spec, 'pruflauf', cal);
  const sim = new EngineSim(def, 1);
  sim.damage.enabled = false;
  sim.setRon(98);
  sim.reset(88);
  sim.setKey(true);
  run(sim, 0.05);
  sim.start();
  run(sim, 2.0);
  return { sim, def };
}

/** full-load sweep over the rpm axis (hold mode), returns one point per axis rpm (NaN = skipped) */
export function sweep(spec: BuildSpec, cal: BuildCal, onPoint?: (i: number, n: number) => void): Point[] {
  const { sim, def } = newSim(spec, cal);
  const rpm = rpmAxis(spec);
  sim.setDynoMode('hold');
  sim.setPedal(100);
  const out: Point[] = [];
  let last = 0;
  for (let i = 0; i < rpm.length; i++) {
    const r = Math.min(rpm[i], spec.revLimit - (spec.fuel === 'diesel' ? 500 : 100));
    if (r < spec.idleRpm + 150 || r <= last) {
      out.push({ rpm: NaN } as Point);
      continue;
    }
    last = r;
    sim.setDynoTarget(r);
    run(sim, i === 0 ? 2.2 : 1.6);
    out.push(measure(sim, def, 0.6));
    onPoint?.(i, rpm.length);
  }
  return out;
}

/** idle speed check (petrol: base throttle so the idle controller has room) */
function idleRpm(spec: BuildSpec, cal: BuildCal): number {
  const { sim } = newSim(spec, cal);
  run(sim, 1.5);
  let sum = 0;
  const n = 30;
  for (let k = 0; k < n; k++) {
    run(sim, 0.05);
    sum += sim.rpm;
  }
  return sum / n;
}

export function runTestBench(spec: BuildSpec, onProgress?: (p: CalProgress) => void, maxPasses = 6): BuildCal {
  const cal = structuredClone(defaultCal(spec));
  const rpm = rpmAxis(spec);
  const diesel = spec.fuel === 'diesel';
  const na = spec.charge.type === 'na';
  const notes = new Set<string>();
  const def0 = buildEngine(spec, 'pruflauf', cal);
  const egtLimit = def0.warnings.egtC[0] - (diesel ? 20 : 30);
  const pLimit = def0.warnings.pMaxBar[0];
  const rateLimit = def0.warnings.pRiseBarPerDeg[0];
  const gearboxNm = gearboxRatingNm(spec);
  const totalSteps = maxPasses + 2;
  let step = 0;
  const report = (text: string, sub = 0) => onProgress?.({ frac: Math.min(1, (step + sub) / totalSteps), text });

  // --- idle (petrol): throttle base opening so the warm idle sits on target ---
  if (!diesel) {
    report('Leerlauf einregeln');
    for (let k = 0; k < 3; k++) {
      const got = idleRpm(spec, cal);
      const err = spec.idleRpm - got;
      if (Math.abs(err) < 30) break;
      cal.idleThrottle = r1(Math.max(1, Math.min(14, (cal.idleThrottle ?? 4) * Math.pow(spec.idleRpm / Math.max(300, got), 1.3))));
    }
  }
  step++;

  const sparkLocked = new Uint8Array(rpm.length);
  // diesel: what each limit has taken away per rpm point (multiplies the air-based quantity)
  const kEgt = new Float64Array(rpm.length).fill(1);
  const kSmoke = new Float64Array(rpm.length).fill(1);
  const kGear = new Float64Array(rpm.length).fill(1);
  const kPress = new Float64Array(rpm.length).fill(1);
  // --- full-load passes ---
  let points: Point[] = [];
  for (let pass = 0; pass < maxPasses; pass++) {
    report(`Volllast-Durchgang ${pass + 1}`);
    points = sweep(spec, cal, (i, n) => report(`Volllast-Durchgang ${pass + 1}: ${rpm[i]} rpm`, i / n));
    let changed = false;
    for (let i = 0; i < rpm.length; i++) {
      const p = points[i];
      if (!Number.isFinite(p.rpm)) continue;
      // turbo overspeed: less boost
      if (!na && p.turboRel > 0.97) {
        cal.boostFull[i] = r2(Math.max(1.05, cal.boostFull[i] - 0.08 - 0.6 * (p.turboRel - 0.97)));
        notes.add('Ladedruck oben zurückgenommen: Der Turbo würde überdrehen (Lader zu klein für die Drehzahl).');
        changed = true;
      }
      if (diesel) {
        // full-load quantity from the measured air: series smoke margin λ ≥ ~1.32 (rising towards
        // the governor), times the factors the limits have taken away so far
        const tl = cal.torqueLimit!;
        const lamMin = 1.32 + 0.12 * (rpm[i] / spec.revLimit) ** 2;
        // each factor also gives back once the limit is far enough away again (air or boost
        // may have changed since it was taken – otherwise one early pass would stick)
        const stI = cal.soiTrim!;
        if (p.egt > egtLimit && stI[i] < 4 && p.pmax < pLimit - 12 && p.rate < rateLimit - 1) {
          // like a calibrator: earlier injection burns earlier → cooler exhaust, as long as the
          // peak pressure has room – before any fuel is taken away
          stI[i] = r1(stI[i] + 1);
          notes.add('Spritzbeginn früher gelegt: kühleres Abgas, der Spitzendruck hat noch Luft.');
          changed = true;
        } else if (p.egt > egtLimit) {
          kEgt[i] *= 1 - Math.min(0.15, (p.egt - egtLimit) / 400);
        } else if (kEgt[i] < 1 && p.egt < egtLimit - 50) kEgt[i] = Math.min(1, kEgt[i] * (1 + Math.min(0.08, (egtLimit - 50 - p.egt) / 600)));
        if (p.smoke > 1.2) {
          kSmoke[i] *= 0.93;
        } else if (kSmoke[i] < 1 && p.smoke < 0.8) kSmoke[i] = Math.min(1, kSmoke[i] * 1.03);
        if (p.nm > gearboxNm * 1.01 || kGear[i] < 1) {
          kGear[i] = Math.min(1, kGear[i] * (gearboxNm / Math.max(1, p.nm)) * 0.995);
        }
        if (p.pmax > pLimit || p.rate > rateLimit) {
          const st = cal.soiTrim!;
          if (st[i] > -6) {
            st[i] = r1(st[i] - (p.pmax > pLimit + 10 ? 2 : 1));
            notes.add('Spritzbeginn später gelegt: Spitzendruck zu hoch für Pleuel und Kopfdichtung.');
            changed = true;
          } else {
            kPress[i] *= 0.95;
            notes.add('Menge zurückgenommen: Spitzendruck auch mit spätem Spritzbeginn zu hoch.');
          }
        }
        const mgAir = p.airMg > 1 ? p.airMg / (14.5 * lamMin) : tl[i];
        const next = r1(Math.min(spec.injection.size * 0.95, mgAir * kEgt[i] * kSmoke[i] * kGear[i] * kPress[i]));
        if (Math.abs(next - tl[i]) > 0.3) {
          tl[i] = next;
          changed = true;
        }
      } else {
        const it = cal.ignTrim!;
        const lf = cal.lambdaFull!;
        if (p.knockRetard > 0.3 || p.knock > 0.05) {
          it[i] = r1(it[i] - Math.min(6, p.knockRetard + 1.5));
          sparkLocked[i] = 1;
          notes.add('Zündung zurückgenommen: Der Motor klopft (ROZ 98).');
          changed = true;
        } else if (!sparkLocked[i] && it[i] < 6 && pass < 3) {
          // no knock yet: spark towards the knock limit / MBT (like on a real test bench)
          const sp = petrolSpark(spec, rpm[i], p.charge, it[i]);
          if (sp.kl < sp.mbt - 1) {
            it[i] = r1(it[i] + 1.5);
            changed = true;
          }
        }
        if (p.pmax > pLimit) {
          it[i] = r1(it[i] - 2);
          notes.add('Zündung zurückgenommen: Spitzendruck zu hoch für die Pleuel.');
          changed = true;
        }
        if (p.nm > gearboxNm * 1.01 && !na) {
          cal.boostFull[i] = r2(Math.max(1.0, 1 + (cal.boostFull[i] - 1) * Math.pow(gearboxNm / p.nm, 1.6)));
          notes.add(`Ladedruck so begrenzt, dass das Nennmoment des Getriebes (${gearboxNm} Nm) nicht überschritten wird.`);
          changed = true;
        }
        if (p.egt > egtLimit) {
          // series-like: not richer than λ 0.80, then less boost
          if (lf[i] > 0.81) {
            lf[i] = r2(Math.max(0.8, lf[i] - 0.03));
            notes.add('Volllast angefettet: Abgastemperatur zu hoch.');
          } else if (!na) {
            cal.boostFull[i] = r2(Math.max(1.05, cal.boostFull[i] - 0.1));
            notes.add('Ladedruck zurückgenommen: Abgastemperatur auch fett zu hoch.');
          }
          changed = true;
        }
        if ((p.duty > 88 || p.fuelLimit) && !na) {
          cal.boostFull[i] = r2(Math.max(1.05, cal.boostFull[i] - 0.1));
          notes.add('Ladedruck zurückgenommen: Die Einspritzventile schaffen nicht mehr Sprit.');
          changed = true;
        }
      }
    }
    step++;
    if (!changed) break;
  }

  if (diesel) {
    const took = (k: Float64Array) => k.some((v, i) => v < 0.99 && points[i] && Number.isFinite(points[i].rpm));
    if (took(kEgt)) notes.add('Menge zurückgenommen: Abgastemperatur zu hoch.');
    if (took(kSmoke)) notes.add('Menge zurückgenommen: Der Motor rußt (zu wenig Luft für den Diesel).');
    if (took(kGear)) notes.add(`Drehmoment auf das Nennmoment des Getriebes begrenzt (${gearboxNm} Nm), wie im Serien-Steuergerät.`);
  }

  // points above the last measured rpm (beyond the limiter) take the last measured values
  let lastI = -1;
  for (let i = 0; i < rpm.length; i++) if (points[i] && Number.isFinite(points[i].rpm)) lastI = i;
  for (let i = lastI + 1; lastI >= 0 && i < rpm.length; i++) {
    cal.boostFull[i] = Math.min(cal.boostFull[i], cal.boostFull[lastI]);
    if (cal.torqueLimit) cal.torqueLimit[i] = Math.min(cal.torqueLimit[i], cal.torqueLimit[lastI]);
    if (cal.soiTrim) cal.soiTrim[i] = cal.soiTrim[lastI];
    if (cal.ignTrim) cal.ignTrim[i] = cal.ignTrim[lastI];
    if (cal.lambdaFull) cal.lambdaFull[i] = cal.lambdaFull[lastI];
  }

  // --- final sweep with the finished map: the curve and rated values ---
  report('Abschluss-Messung');
  points = sweep(spec, cal);
  const cr: number[] = [];
  const cn: number[] = [];
  for (const p of points) {
    if (!Number.isFinite(p.rpm)) continue;
    cr.push(Math.round(p.rpm / 10) * 10);
    cn.push(Math.round(p.nm));
  }
  let iT = 0;
  let iP = 0;
  for (let i = 0; i < cr.length; i++) {
    if (cn[i] > cn[iT]) iT = i;
    if (cn[i] * cr[i] > cn[iP] * cr[iP]) iP = i;
  }
  cal.curve = { rpm: cr, nm: cn };
  cal.rated = cr.length
    ? { powerKw: Math.round((cn[iP] * cr[iP] * Math.PI) / 30 / 1000), powerRpm: cr[iP], torqueNm: cn[iT], torqueRpm: cr[iT] }
    : { powerKw: 0, powerRpm: 0, torqueNm: 0, torqueRpm: 0 };
  cal.notes = [...notes];
  onProgress?.({ frac: 1, text: 'Fertig' });
  return cal;
}
