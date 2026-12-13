import type { EngineSim, SimSnapshot } from '../sim/engine-sim';
import { AF } from './protocol';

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
  for (let i = 0; i < 4; i++) {
    f[AF.COMB_RATE + i] = s.combRate[i] ?? 0;
    f[AF.PEVO + i] = s.pEvo[i] ?? 1;
    f[AF.MISFIRE + i] = s.misfire[i] ?? 0;
  }
}
