import { buildDieselCal } from '../diesel-cal';
import { buildPetrolCal } from '../petrol-cal';
import type { DrivetrainSpec, EngineDefinition, WarningLightId } from '../types';
import { firingFor } from './firing';
import { kitTurbo, knockFactor, strength, valveTiming, veAt } from './model';
import { GEARBOX_TEMPLATES } from './templates';
import { banksOf, displacementL, isDieselSystem, tyreRadius, type BuildCal, type BuildSpec } from './spec';

/**
 * BuildSpec (+ optional calibration from the test run) → complete EngineDefinition.
 * Deterministic: the same input always gives the same engine. Everything then runs through the
 * normal simulation – there is no special physics for built engines.
 */

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const r1 = (v: number): number => Math.round(v * 10) / 10;
const r2 = (v: number): number => Math.round(v * 100) / 100;
const R_AIR = 287;

function interp(xs: readonly number[], ys: readonly number[], x: number): number {
  if (x <= xs[0]) return ys[0];
  for (let i = 0; i < xs.length - 1; i++) {
    if (x <= xs[i + 1]) {
      const t = (x - xs[i]) / (xs[i + 1] - xs[i]);
      return ys[i] + (ys[i + 1] - ys[i]) * t;
    }
  }
  return ys[ys.length - 1];
}

/** rpm axis of all maps (≤ 14 points), deterministic from fuel + rev limit */
export function rpmAxis(spec: Pick<BuildSpec, 'fuel' | 'revLimit'>): number[] {
  if (spec.fuel === 'diesel') {
    const end = spec.revLimit + 250;
    const out = [600, 800, 1000, 1250, 1500, 1750, 2000];
    const step = Math.max(500, Math.ceil((end - 2000) / 7 / 250) * 250);
    for (let r = 2000 + step; out[out.length - 1] < end; r += step) out.push(r);
    return out;
  }
  const end = spec.revLimit + 400;
  const out = [800, 1000, 1500, 2000];
  const step = Math.max(500, Math.ceil((end - 2000) / 10 / 250) * 250);
  for (let r = 2000 + step; out[out.length - 1] < end; r += step) out.push(r);
  return out;
}

/** engine air flow (kg/s) at an rpm and manifold pressure (bar abs) */
function airFlow(spec: BuildSpec, rpm: number, barAbs: number, iatK = 315): number {
  const vd = displacementL(spec) / 1000;
  return (veAt(spec, rpm) * ((barAbs * 1e5) / (R_AIR * iatK)) * vd * rpm) / 120;
}

/**
 * Default full-load boost curve (bar abs) before the test run: the turbo needs exhaust flow to
 * spool (small turbo early, big late) and chokes when the engine wants more air than its wheel
 * can deliver. The test run then measures what really comes and trims it.
 */
export function defaultBoost(spec: BuildSpec, rpm: readonly number[]): number[] {
  if (spec.charge.type === 'na') return rpm.map(() => 1.0);
  const target = 1 + spec.charge.boostBar;
  const t = kitTurbo(spec.charge.compressorMm, spec.charge.turbine, spec.fuel === 'petrol', spec.charge.intercooler);
  const flowRef = (t.flowRef ?? 0.17) * (spec.charge.type === 'register' ? 2 * (spec.charge.compressor2Mm / spec.charge.compressorMm) ** 2 * 0.5 + 0.5 : 1);
  // engine flow at 1 bar (share of the turbo's nominal flow) where full boost is there
  const spoolShare = { S: 0.16, M: 0.2, L: 0.26 }[spec.charge.turbine] * (spec.charge.eBooster ? 0.6 : 1) * (spec.fuel === 'diesel' ? 1.15 : 1);
  return rpm.map((r) => {
    const m1 = airFlow(spec, r, 1.0);
    // boost builds up once the engine flow reaches the spool share of the turbo flow
    const spool = clamp01((m1 / (t.flowRef ?? 0.17) - spoolShare * 0.5) / (spoolShare * 0.5));
    let b = 1.0 + (target - 1.0) * spool;
    // choke: the compressor cannot deliver much more than ~1.1 × its nominal flow
    const mAt = airFlow(spec, r, b);
    const cap = 1.1 * flowRef;
    if (mAt > cap) b = Math.max(1.05, b * (cap / mAt));
    // taper towards the limiter like production maps (they take back 15–45 % of the overpressure
    // up there: turbine inlet temperature, back pressure, turbo efficiency)
    const x = clamp01((r - 0.62 * spec.revLimit) / (0.38 * spec.revLimit));
    const taper = 1 - (spec.fuel === 'diesel' ? 0.25 : 0.3) * x * (0.5 + 0.5 * x);
    return r2(1 + (b - 1) * taper);
  });
}

/** smoke limit lambda over rpm (diesel) */
const LAMBDA_MIN = { rpm: [0, 0.15, 0.3, 0.4, 0.6, 0.8, 1.0], v: [1.45, 1.35, 1.25, 1.18, 1.18, 1.2, 1.25] };

export interface BuildResult {
  def: EngineDefinition;
  /** the default calibration used when none is passed */
  cal: BuildCal;
}

/** first guess of the calibration (used for the builder preview and as start of the test run) */
export function defaultCal(spec: BuildSpec): BuildCal {
  const rpm = rpmAxis(spec);
  const boostFull = defaultBoost(spec, rpm);
  const cal: BuildCal = { v: 1, boostFull, rated: { powerKw: 0, powerRpm: 0, torqueNm: 0, torqueRpm: 0 }, curve: { rpm: [], nm: [] }, notes: [] };
  if (spec.fuel === 'diesel') {
    const maxMg = spec.injection.size;
    cal.torqueLimit = rpm.map((r, i) => {
      const airMg = (airFlow(spec, r, boostFull[i]) / (r / 120) / spec.cylinders) * 1e6;
      const lam = interp(LAMBDA_MIN.rpm, LAMBDA_MIN.v, r / spec.revLimit) + 0.07;
      return r1(Math.min(maxMg * 0.95, airMg / (14.5 * lam)));
    });
    cal.soiTrim = rpm.map(() => 0);
  } else {
    cal.ignTrim = rpm.map(() => 0);
    cal.lambdaFull = rpm.map((r, i) => {
      const full = spec.charge.type === 'na' ? 0.9 : 0.86 - 0.06 * clamp01((boostFull[i] - 1.3) / 1.0);
      return r2(Math.max(0.8, r <= 1000 ? 1 : 1 - (1 - full) * clamp01((r - 1000) / 1500) - 0.04 * clamp01((r - 0.6 * spec.revLimit) / (0.4 * spec.revLimit))));
    });
    cal.idleThrottle = r1(3.2 * Math.sqrt(displacementL(spec) / 2) + (spec.charge.type === 'na' ? 0.4 : 0));
  }
  return cal;
}

/** Builder engine id prefix (slot ids of custom engines start with it) */
export const CUSTOM_PREFIX = 'custom-';

export function buildEngine(spec: BuildSpec, slotId: string, calIn?: BuildCal | null): EngineDefinition {
  const cal = calIn && calIn.boostFull.length === rpmAxis(spec).length ? calIn : defaultCal(spec);
  const diesel = spec.fuel === 'diesel';
  const na = spec.charge.type === 'na';
  const n = spec.cylinders;
  const liters = displacementL(spec);
  const RPM = rpmAxis(spec);
  const st = strength(spec);
  const vt = valveTiming(spec);
  const fire = firingFor(spec);
  const banks = banksOf(spec);
  const turbo = kitTurbo(spec.charge.compressorMm, spec.charge.turbine, !diesel, spec.charge.intercooler);
  if (na) turbo.flowRef = r2(0.17 * (liters / 2) * (spec.revLimit / 6000));
  const veRpm = RPM.map((r) => Math.round(veAt(spec, r) * 1000) / 1000);
  const boostMax = Math.max(...cal.boostFull);

  // ---------------------------------------------------------------- calibration (series map)
  let ve: EngineDefinition['ve'];
  let tables: EngineDefinition['ecu']['tables'];
  let injection: EngineDefinition['injection'];
  let petrol: EngineDefinition['petrol'];
  if (diesel) {
    const sys = spec.injection.system;
    const maxMg = spec.injection.size;
    const mgAxis = [0, 0.07, 0.14, 0.21, 0.29, 0.43, 0.57, 0.71, 0.86, 1].map((f) => Math.round(f * maxMg));
    const airMax = (airFlow(spec, spec.revLimit * 0.5, Math.max(1.2, boostMax + 0.2)) / (spec.revLimit * 0.5 / 120) / n) * 1e6;
    const airAxis = [0.15, 0.27, 0.39, 0.5, 0.62, 0.73, 0.85, 0.96, 1.08].map((f) => Math.round((f * airMax) / 10) * 10);
    const barAxis = [0.8, 1.0];
    for (let b = 1.4; b < boostMax + 0.45; b += 0.4) barAxis.push(r1(b));
    const torque = cal.torqueLimit ?? defaultCal(spec).torqueLimit!;
    const soiTrim = cal.soiTrim ?? RPM.map(() => 0);
    const tMax = Math.max(...torque);
    const cr = sys === 'common-rail-solenoid' || sys === 'common-rail-piezo';
    const piezo = sys === 'common-rail-piezo';
    const vp = sys === 'distributor-pump';
    const pd = sys === 'pumpe-duese';
    const rEnd = spec.revLimit;
    // series-like start of injection: VP44 earlier, PD later, more advance with speed and load
    const soiBase = (r: number, m: number) =>
      (pd ? 0 : vp ? 2 : 0.5) + (vp ? 11 : 9) * clamp01((r - 700) / (0.72 * rEnd)) + 4 * Math.min(1, m / tMax) * (r / rEnd) + Math.min(1, m / tMax);
    const register = spec.charge.type === 'register'
      ? RPM.map((r) => (r >= 0.42 * rEnd ? 100 : 0))
      : undefined;
    const ebooster = spec.charge.eBooster
      ? RPM.map((r) => Math.round(100 * clamp01((0.55 * rEnd - r) / (0.18 * rEnd)) * (r < 700 ? 0 : 1)))
      : undefined;
    const c = buildDieselCal({
      rpm: RPM,
      mg: mgAxis,
      air: airAxis,
      bar: barAxis,
      torqueLimit: torque,
      demandMaxMg: r1(Math.min(maxMg, tMax * 1.2)),
      lambdaMin: { rpm: LAMBDA_MIN.rpm.map((f) => Math.max(600, Math.round(f * rEnd))).map((v, i, a) => (i > 0 && v <= a[i - 1] ? a[i - 1] + 1 : v)), v: LAMBDA_MIN.v },
      boostFull: cal.boostFull,
      boostLoadMg: [Math.round(0.12 * tMax), Math.round(0.65 * tMax)],
      soi: (r, m) => soiBase(r, m) + interp(RPM, soiTrim, r) * Math.min(1, m / (0.6 * tMax)),
      pilotDeg: vp ? undefined : pd ? 8 : 10,
      rail: cr ? (r, m) => Math.min(spec.injection.maxBar, 300 + (spec.injection.maxBar - 300) * clamp01((r - 700) / (0.6 * rEnd)) * (0.35 + 0.65 * Math.min(1, m / (0.8 * tMax)))) : undefined,
      egr: { maxPct: 30, mgEnd: Math.round(0.5 * tMax), rpmEnd: Math.round(0.7 * rEnd) },
      veRpm,
      veBoostGain: 0.02,
      vtg: { r0: Math.round(0.37 * rEnd), r1: rEnd, maxClosedAtHighRpm: 0.75 },
      boostLimitAbs: r2(Math.max(1.3, boostMax + 0.4)),
      register,
      ebooster,
      glow: { x: [-20, 0, 15, 25], v: [8, 4, 1.5, 0] },
      startMg: { x: [-20, 0, 20, 80], v: [20, 18, 15, 15].map((v) => r1(v * Math.sqrt(liters / n / 0.49))) },
      idle: { x: [-20, -10, 20, 50, 80, 110], v: [150, 150, 100, 50, 0, 0].map((d) => spec.idleRpm + d) },
    });
    ve = c.ve;
    tables = c.tables;
    injection = {
      system: sys,
      pressureBase: pd ? 200 : vp ? 300 : 300,
      pressurePerRpm: pd ? 0.3 : 0.3,
      pressurePerMg: pd ? 12 : 9,
      pressureMax: spec.injection.maxBar,
      flowCoeff: r2(0.85 * Math.sqrt(maxMg / 75)),
      pilotMg: vp ? 0 : pd ? 1.5 : 1.5,
      maxMg,
      pilotMaxRpm: vp ? 0 : pd ? 3200 : 5500,
    };
    if (cr) {
      injection.pilots = 2;
      injection.rail = { tauS: piezo ? 0.1 : 0.12, maxBar: spec.injection.maxBar };
    }
    if (vp) injection.cylinderTrims = Array.from({ length: n }, (_, i) => [1.03, 0.97, 1.02, 0.98, 1.025, 0.975][i % 6]);
    if (pd) {
      // PD: the duration map meters the fuel – the series map delivers exactly the commanded quantity
      tables['fuel.duration'] = { x: RPM, y: mgAxis, v: mgAxis.flatMap((m) => RPM.map((r) => r2(m <= 0 ? 0 : durationFor(injection, r, m)))) };
    }
  } else {
    const di = spec.injection.system === 'petrol-direct';
    const mapAxis = na ? [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0, 1.1] : [0.2, 0.3, 0.4, 0.6, 0.8, 1.0];
    if (!na) for (let b = 1.2; b < boostMax + 0.35; b += 0.2) mapAxis.push(r1(b));
    const ignTrim = cal.ignTrim ?? RPM.map(() => 0);
    const lambdaFull = cal.lambdaFull ?? defaultCal(spec).lambdaFull!;
    const p = buildPetrolCal({
      rpm: RPM,
      map: mapAxis,
      boost: na ? undefined : [1.0, 1.2, 1.4, 1.6, 1.8, 2.0, 2.2, 2.4, 2.6].filter((b) => b <= boostMax + 0.45),
      veRpm,
      veBoostGain: 0.02,
      veVacuumLoss: r2(0.12 + 0.003 * Math.max(0, vt.evc - vt.ivo - 22)),
      boostFull: cal.boostFull,
      boostPedalStart: 40,
      wgFull: RPM.map((r) => Math.round(Math.max(40, 100 - 60 * clamp01((r - 1800) / (spec.revLimit - 1500))))),
      boostLimitMargin: 0.3,
      lambdaFull,
      ign: (r, b) => {
        const sp = petrolSpark(spec, r, b, interp(RPM, ignTrim, r));
        const idle = r <= 1000 && b < 0.6 ? 6 + 8 * clamp01((r - 800) / 200) : 99;
        return Math.min(sp.mbt, sp.kl, idle);
      },
      idleRpm: spec.idleRpm,
      idleThrottleWarm: cal.idleThrottle ?? 4.5,
      revLimit: spec.revLimit,
      overrunCutRpm: Math.max(1100, spec.idleRpm + 500),
      crankMgWarm: r1(26 * (liters / n / 0.5)),
      dwellMs: 3.0,
    });
    ve = p.ve;
    tables = p.tables;
    const mgPerMs = r1((spec.injection.size * 0.745) / 60);
    injection = {
      system: spec.injection.system,
      pressureBase: di ? 50 : spec.injection.maxBar,
      pressurePerRpm: 0,
      pressurePerMg: 0,
      pressureMax: spec.injection.maxBar,
      flowCoeff: 0,
      pilotMg: 0,
      maxMg: 160,
      pilotMaxRpm: 0,
    };
    petrol = {
      injection: di ? 'direct' : 'port',
      injectorMgPerMs: mgPerMs,
      fuelPressureBar: spec.injection.maxBar,
      throttleDiameter: spec.intake.throttleMm / 1000,
      manifoldVolume: r2(1.6 * liters) / 1000 * (na ? 1.2 : 1),
      burnDeg: { 2: 54, 3: 52, 4: 47, 5: 49 }[spec.head.valves] - (di ? 1 : 0),
      knockFactor: knockFactor(spec),
      bov: !na,
    };
    if (di) petrol.hpPumpMgPerRev = Math.round(140 * liters * (1 + (boostMax - 1) / 2));
  }

  // ---------------------------------------------------------------- warnings + damage
  const lights: WarningLightId[] = diesel
    ? ['GLOW', 'SMOKE', 'EGT', ...(na ? [] : (['BOOST'] as WarningLightId[])), 'PRESS', 'HOT', 'LIMIT']
    : ['KNOCK', 'LEAN', 'FUEL', 'EGT', ...(na ? [] : (['BOOST'] as WarningLightId[])), 'HOT', 'LIMIT'];
  const pWarn = Math.min(st.rodFatigueBar, st.gasketBar);
  const heat = Array.from({ length: n }, (_, i) => {
    // inner cylinders run a bit hotter (deterministic)
    const bank = banks.find((b) => b.includes(i + 1))!;
    const pos = bank.indexOf(i + 1);
    const inner = 1 - Math.abs((pos - (bank.length - 1) / 2) / Math.max(1, (bank.length - 1) / 2));
    return r2(0.99 + 0.04 * inner);
  });

  // ---------------------------------------------------------------- drivetrain
  const drivetrain = buildDrivetrain(spec, cal);

  // ---------------------------------------------------------------- sound
  const muffler = { small: 0.35, medium: 0.5, large: 0.65 }[spec.exhaust.muffler];
  const runner = spec.exhaust.runnerMm / 1000;
  const runnerLengths = Array.from({ length: n }, (_, i) => {
    const bank = banks.find((b) => b.includes(i + 1))!;
    const pos = bank.indexOf(i + 1);
    const edge = Math.abs(pos - (bank.length - 1) / 2) / Math.max(1, (bank.length - 1) / 2);
    return r2(runner * (0.88 + 0.12 * (1 - edge)));
  });

  const rated = cal.rated.powerKw > 0 ? cal.rated : estimateRated(spec, cal);
  const ps = Math.round(rated.powerKw * 1.35962);
  const chargeText = na ? 'Sauger' : spec.charge.type === 'register' ? 'Register-Biturbo' : diesel ? 'VTG-Turbo' : 'Turbo';
  const layoutText = spec.layout === 'V' ? `V${n} ${spec.bankAngle}°` : `R${n}`;

  const def: EngineDefinition = {
    id: slotId,
    baseId: slotId,
    custom: true,
    name: `${spec.name} (Eigenbau)`,
    displayName: spec.name,
    description: `${layoutText} ${diesel ? 'Diesel' : 'Benziner'}, ${liters.toFixed(1).replace('.', ',')} l, ${chargeText}, ~${ps} PS (Eigenbau)`,
    fuel: spec.fuel,
    layout: spec.layout,
    valvetrainDrive: spec.head.drive,
    balanceShafts: spec.head.balanceShafts || undefined,
    cylinders: n,
    firingOrder: [...spec.firingOrder],
    firingTdc: fire.ok && !fire.even ? fire.tdc.map((a) => r1(a)) : undefined,
    bore: spec.boreMm / 1000,
    stroke: spec.strokeMm / 1000,
    conrod: spec.conrodMm / 1000,
    compressionRatio: spec.compressionRatio,
    valvesPerCylinder: spec.head.valves,
    valveTiming: vt,
    inertia: r2((0.07 + 0.06 * liters) * (diesel ? 1.1 : 1) * (spec.layout === 'V' ? 1.05 : 1)),
    rated,
    idleRpm: spec.idleRpm,
    governor: diesel ? { startRpm: spec.revLimit - 450, endRpm: spec.revLimit } : { startRpm: spec.revLimit, endRpm: spec.revLimit + 200 },
    injection,
    ve,
    ecu: { tables, soiColdAdvancePerK: diesel ? 0.04 : 0 },
    warnings: {
      lights,
      smokeK: [1.5, 3.0],
      // modern common rail engines (better cooled turbines) tolerate more than PD / VP44
      egtC: diesel ? (spec.injection.system.startsWith('common-rail') ? [850, 900] : [800, 860]) : [980, 1030],
      pMaxBar: [Math.round(pWarn * 0.97), Math.round(Math.min(st.rodBendBar, pWarn * 1.1))],
      pRiseBarPerDeg: diesel ? [12, 16] : [8, 12],
      coolantC: diesel ? [105, 115] : [110, 120],
      oilC: [130, 145],
      overboostBar: [0.2, 0.3],
      turboRel: [1.0, 1.08],
      minOnS: 0.3,
    },
    damage: {
      cylinderHeat: heat,
      limits: {
        rodFatigueBar: st.rodFatigueBar, rodBendBar: st.rodBendBar, rodBreakBentBar: st.rodBreakBentBar,
        gasketBar: st.gasketBar, gasketBoostAbs: st.gasketBoostAbs,
        pistonOnsetC: st.pistonOnsetC, knockRate: st.knockRate,
        rodMaxRpm: st.rodMaxRpm, valveFloatRpm: st.valveFloatRpm,
      },
    },
    turbo,
    service: diesel
      ? { oilKm: 30000, oilMonths: 24, ...(spec.head.drive === 'belt' ? { timingBeltKm: 180000 } : {}), airFilterKm: 60000, fuelFilterKm: 60000, glowPlugsKm: 150000 }
      : { oilKm: 15000, oilMonths: 12, ...(spec.head.drive === 'belt' ? { timingBeltKm: 120000 } : {}), airFilterKm: 60000, fuelFilterKm: 60000, sparkPlugsKm: 60000 },
    friction: {
      a: r2((diesel ? 0.45 : 0.65) + (spec.layout === 'V' ? 0.05 : 0) + (spec.head.valves === 2 ? -0.03 : 0) + (spec.head.balanceShafts ? 0.04 : 0) + (spec.head.drive === 'chain' ? 0.02 : 0)),
      b: diesel ? 0.004 : 0.005,
      c: 0.09,
      d: 0.0009,
      coldFactor: 1.8,
    },
    thermal: {
      coolantShare: diesel ? 0.27 : 0.3,
      coolantCapacity: Math.round((20000 + 17000 * liters) / 1000) * 1000,
      oilCapacity: Math.round((6000 + 5000 * liters) / 1000) * 1000,
      thermostatOpenC: 87,
      radiatorWperK: Math.round((450 + 540 * liters) * (diesel ? 1.05 : 1) * (1 + 0.25 * clamp01((rated.powerKw / liters - 70) / 60)) / 50) * 50,
    },
    exhaust: {
      runnerLengths,
      downpipeLength: r2(0.5 + 0.1 * (spec.exhaust.pipeMm / 60)),
      bankDownpipes: spec.layout === 'V' ? [0.55, 0.75] : undefined,
      midpipeLength: r2(1.6 + 0.4 * muffler),
      tailpipeLength: 0.5,
    },
    sound: {
      master: 0.6,
      exhaust: r2(1 + 0.25 * (0.5 - muffler) * 2),
      exhaustDepth: r2(muffler),
      exhaustResonance: r2(0.4 + 0.15 * (1 - muffler)),
      intake: na && !diesel ? 1.2 : 1,
      nail: diesel ? 1 : 0,
      pdTick: diesel ? 1 : 0,
      turboWhistle: na ? 0 : 1,
      turboWhoosh: na ? 0 : 1,
      mechanical: 1,
      starter: 1,
      reverb: 0.25,
    },
    drivetrain,
  };
  if (spec.layout === 'V') {
    def.bankAngle = spec.bankAngle;
    def.banks = banks;
  }
  if (na) def.aspiration = 'na';
  if (petrol) def.petrol = petrol;
  if (spec.charge.type === 'register') {
    const t2 = kitTurbo(spec.charge.compressor2Mm, spec.charge.turbine, !diesel, spec.charge.intercooler);
    def.turbo2 = t2;
    def.turbo.vtgKd = 0.08;
    def.turbo2.vtgKd = 0.08;
  }
  if (spec.charge.eBooster && !na) {
    def.eBooster = { powerW: Math.round(1500 + 1400 * liters), maxRpm: 70000, inertia: 3.7e-5, prCoeff: 0.4, refRpm: 70000, efficiency: 0.68, blades: 11 };
  }
  return def;
}

/**
 * Spark advance (° BTDC) of a petrol engine: MBT (best torque) and the knock limit. The knock limit
 * is a first guess from compression, chamber (knock factor) and boost; the test run trims it per rpm.
 */
export function petrolSpark(spec: BuildSpec, rpm: number, mapBar: number, trim: number): { mbt: number; kl: number } {
  const mbt = 14 + 24 * clamp01((rpm - 800) / 3200) - 8 * clamp01((mapBar - 0.3) / 0.7) + 3 * clamp01((rpm - 4000) / 3000);
  const bRef = 1.9 - 0.3 * (spec.compressionRatio - 10) + 0.35 * (knockFactor(spec) - 3.2);
  const kl = 3.5 + 15 * clamp01((rpm - 1500) / 4500) + 3 * clamp01((rpm - 3000) / 2000) + ((20 * (bRef - mapBar)) / 0.9) * (mapBar > 0.9 ? 1 : 0.5) + trim;
  return { mbt, kl };
}

/** duration (°CA) the PD element needs for a quantity (series map = exact) */
function durationFor(inj: EngineDefinition['injection'], rpm: number, mg: number): number {
  const p = Math.min(inj.pressureMax, inj.pressureBase + inj.pressurePerRpm * rpm + inj.pressurePerMg * mg);
  const rate = inj.flowCoeff * Math.sqrt(p);
  const degPerMs = Math.max(0.3, rpm * 0.006);
  return (mg / rate) * degPerMs;
}

/** rough rated values without a test run (only for the preview) */
export function estimateRated(spec: BuildSpec, cal: BuildCal): BuildCal['rated'] {
  const curve = estimateCurve(spec, cal);
  let iT = 0;
  let iP = 0;
  for (let i = 0; i < curve.rpm.length; i++) {
    if (curve.nm[i] > curve.nm[iT]) iT = i;
    if (curve.nm[i] * curve.rpm[i] > curve.nm[iP] * curve.rpm[iP]) iP = i;
  }
  return {
    powerKw: Math.round((curve.nm[iP] * curve.rpm[iP] * Math.PI) / 30 / 1000),
    powerRpm: curve.rpm[iP],
    torqueNm: Math.round(curve.nm[iT]),
    torqueRpm: curve.rpm[iT],
  };
}

/**
 * Quick full-load estimate (no simulation): air from VE + boost, fuel from lambda / smoke limit,
 * indicated efficiency from compression (Otto/Seiliger, scaled), friction from piston speed.
 */
export function estimateCurve(spec: BuildSpec, cal: BuildCal): { rpm: number[]; nm: number[] } {
  const rpm = rpmAxis(spec).filter((r) => r <= spec.revLimit + 1);
  const diesel = spec.fuel === 'diesel';
  const vd = displacementL(spec) / 1000;
  const axis = rpmAxis(spec);
  const ic = spec.charge.type === 'na' ? 0 : spec.charge.intercooler === 'none' ? 0 : spec.charge.intercooler === 'small' ? 0.62 : 0.75;
  const nm = rpm.map((r) => {
    const b = interp(axis, cal.boostFull, r);
    const tComp = 298 * (1 + (Math.pow(b, 0.2857) - 1) / 0.72);
    const iat = tComp - ic * (tComp - 298) + 8;
    const airCyl = veAt(spec, r) * ((b * 1e5) / (R_AIR * iat)) * vd; // kg per cycle (all cylinders)
    let fuel: number;
    let etaI: number;
    if (diesel) {
      const tl = cal.torqueLimit ? interp(axis, cal.torqueLimit, r) : 50;
      fuel = Math.min((tl * spec.cylinders) / 1e6, airCyl / (14.5 * 1.15));
      etaI = 0.75 * (1 - Math.pow(spec.compressionRatio, -0.3)) * 0.82;
    } else {
      const lam = cal.lambdaFull ? interp(axis, cal.lambdaFull, r) : 0.9;
      fuel = airCyl / (14.7 * lam);
      // rich mixtures waste fuel, knock-limited spark costs a bit more with boost and high CR
      const knockLoss = 1 - 0.035 * Math.max(0, b - 1) * (1 + 0.15 * (spec.compressionRatio - 9.5));
      etaI = 0.75 * (1 - Math.pow(spec.compressionRatio, -0.3)) * Math.min(1, lam / 0.98 + 0.05) * knockLoss;
    }
    const lhv = diesel ? 42.8e6 : 43.0e6;
    const imep = (fuel * lhv * etaI) / vd / 1e5; // bar
    const sp = (2 * spec.strokeMm * r) / 60000;
    const fmep = (diesel ? 0.45 : 0.65) + 0.005 * imep * 2 + 0.09 * sp + 0.0009 * sp * sp + 0.15 * Math.max(0, b - 1);
    return Math.max(0, ((imep - fmep) * 1e5 * vd) / (4 * Math.PI));
  });
  return { rpm, nm: nm.map((v) => Math.round(v)) };
}

/**
 * Nominal torque of the chosen gearbox (Nm). The production clutches of the templates are sized
 * ~1.4 × the gearbox rating; the series ECU limits full-load torque to the rating.
 */
export function gearboxRatingNm(spec: Pick<BuildSpec, 'drivetrain'>): number {
  const tpl = GEARBOX_TEMPLATES.find((t) => t.id === spec.drivetrain.gearbox) ?? GEARBOX_TEMPLATES[0];
  return Math.round(tpl.drivetrain.clutch.maxTorqueNm / 1.4 / 5) * 5;
}

function buildDrivetrain(spec: BuildSpec, _cal: BuildCal): DrivetrainSpec {
  const d = spec.drivetrain;
  const tpl = GEARBOX_TEMPLATES.find((t) => t.id === d.gearbox) ?? GEARBOX_TEMPLATES[0];
  const base = tpl.drivetrain;
  const gears = d.gears.length >= 4 ? d.gears : [...base.gears];
  const awd = d.drive === 'awd';
  const eff = gears.map((_g, i) => base.efficiency[Math.min(i, base.efficiency.length - 1)] ?? 0.97);
  const r = tyreRadius(d.tyre) ?? base.tyreRadius;
  const w = Number(/^\s*(\d{3})/.exec(d.tyre)?.[1] ?? 205) / 1000;
  return {
    vehicle: `Eigenbau, ${gears.length}-Gang (${tpl.label})`,
    gears,
    finalDrive: d.finalDrive,
    tyreRadius: Math.round(r * 1000) / 1000,
    tyre: d.tyre,
    massKg: d.massKg,
    cwA: d.cwA,
    rollRoad: 0.011,
    rollRoller: 0.014,
    drivenAxleShare: awd ? 1 : d.drive === 'rwd' ? 0.5 : 0.62,
    drive: d.drive,
    mount: d.mount,
    wheelbase: base.wheelbase ?? 2.6,
    track: base.track ?? 1.55,
    tyreWidth: w,
    frontTyreWidth: d.drive === 'rwd' ? Math.max(0.185, w - 0.03) : undefined,
    transmission: base.transmission,
    pullGear: Math.min(gears.length, gears.reduce((bi, g, i) => (Math.abs(g - 1) < Math.abs(gears[bi] - 1) ? i : bi), 0) + 1),
    efficiency: eff,
    dragNm: awd ? { c0: 17, c1: 0.14 } : { c0: 9, c1: 0.08 },
    // the clutch comes with the gearbox: an engine stronger than the gearbox rating makes it slip
    clutch: { ...base.clutch },
    inertia: { ...base.inertia, wheels: awd ? Math.max(3.2, base.inertia.wheels) : base.inertia.wheels, roller: awd ? Math.max(18, base.inertia.roller) : base.inertia.roller },
    rollerDiameter: base.rollerDiameter,
  };
}

export { isDieselSystem };
