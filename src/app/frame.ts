import type { EngineSim, SimSnapshot } from '../sim/engine-sim';
import { AF, AF_MAX_CYL } from './protocol';

/** Fill the fixed-layout audio frame from the simulation (no allocation). */
export function fillFrame(f: Float32Array, sim: EngineSim, s: SimSnapshot): void {
  f[AF.RPM] = s.rpm;
  f[AF.CRANK] = s.crankDeg;
  f[AF.RUNNING] = s.runState === 'run' ? 1 : 0;
  f[AF.STARTER] = s.runState === 'crank' ? 1 : 0;
  f[AF.LOAD] = s.load;
  f[AF.BOOST] = s.boostBar;
  f[AF.TURBO_RPM] = s.turboRpm;
  f[AF.AIRFLOW] = sim.turbo.massFlowAir;
  f[AF.PEDAL] = s.pedalEffective / 100;
  f[AF.GOVERNOR] = s.governorActive ? 1 : 0;
  f[AF.OVERRUN] = s.mgActual <= 0.01 && s.rpm > 1100 ? 1 : 0;
  f[AF.MG] = s.mgActual;
  f[AF.COOLANT] = s.coolantC;
  f[AF.VTG] = s.vtgPos;
  f[AF.PEM] = sim.turbo.pEm / 1e5;
  const fx = sim.damage.fx;
  f[AF.KNOCK] = fx.knock;
  f[AF.KNOCK_CYL] = fx.knockCyl;
  f[AF.TURBO_GRIND] = fx.turboGrind;
  f[AF.HISS] = fx.hiss;
  f[AF.HISS_CYL] = fx.hissCyl;
  f[AF.FAIL] = sim.damage.failCount;
  f[AF.TURBO2_RPM] = sim.turbo.rpm2;
  f[AF.EBOOST_RPM] = sim.turbo.eRpm;
  f[AF.EBOOST_POWER] = sim.turbo.ePowerRel;
  const dr = sim.drive;
  if (dr && s.stand === 'roller') {
    f[AF.DT_ON] = 1;
    f[AF.GEAR] = dr.gear;
    f[AF.IN_RPM] = dr.gear > 0 ? dr.inputRpm() : 0;
    f[AF.GEAR_LOAD] = Math.min(1.5, Math.abs(dr.clutchTorque) / 250);
    f[AF.KMH] = dr.speedKmh;
    f[AF.SLIP] = dr.locked ? 0 : Math.min(1, (Math.abs(dr.slip) * Math.abs(dr.clutchTorque)) / 15000);
    f[AF.GRIND] = dr.ev.grindCount;
    f[AF.WHINE_DMG] = fx.gearWhine;
  } else {
    f[AF.DT_ON] = 0;
    f[AF.GEAR] = 0;
    f[AF.IN_RPM] = 0;
    f[AF.GEAR_LOAD] = 0;
    f[AF.KMH] = 0;
    f[AF.SLIP] = 0;
    f[AF.WHINE_DMG] = 0;
    if (dr) f[AF.GRIND] = dr.ev.grindCount;
  }
  f[AF.BOV_FLOW] = s.bovFlow;
  f[AF.KNOCK_LEVEL] = s.knockLevel;
  f[AF.KNOCK_EVENTS] = s.knockEvents;
  f[AF.AFTERBURN] = s.afterburn;
  const nc = Math.min(AF_MAX_CYL, s.combRate.length);
  for (let i = 0; i < nc; i++) {
    f[AF.COMB_RATE + i] = s.combRate[i] ?? 0;
    f[AF.PEVO + i] = s.pEvo[i] ?? 1;
    f[AF.MISFIRE + i] = s.misfire[i] ?? 0;
  }
}
