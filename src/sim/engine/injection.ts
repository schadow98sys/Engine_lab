import type { EngineDefinition } from '../../data/engines/types';

type Inj = EngineDefinition['injection'];

/** injection pressure (bar) of the PD element */
export function injPressure(inj: Inj, rpm: number, mg: number): number {
  const p = inj.pressureBase + inj.pressurePerRpm * rpm + inj.pressurePerMg * mg;
  return p > inj.pressureMax ? inj.pressureMax : p;
}

/** crank degrees per millisecond (floored for cranking) */
export function degPerMs(rpm: number): number {
  const d = rpm * 0.006;
  return d < 0.3 ? 0.3 : d;
}

/** fuel delivered (mg) for an injection duration (°CA); pressure from the commanded quantity */
export function mgFromDuration(inj: Inj, rpm: number, mgCommand: number, durationDeg: number): number {
  const rate = inj.flowCoeff * Math.sqrt(injPressure(inj, rpm, mgCommand)); // mg per ms
  const mg = (durationDeg / degPerMs(rpm)) * rate;
  return mg < 0 ? 0 : mg;
}

/** duration (°CA) needed so that delivered = commanded */
export function durationForMg(inj: Inj, rpm: number, mg: number): number {
  const rate = inj.flowCoeff * Math.sqrt(injPressure(inj, rpm, mg));
  return (mg / rate) * degPerMs(rpm);
}
