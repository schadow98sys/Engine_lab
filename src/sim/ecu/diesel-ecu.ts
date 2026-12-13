import type { EngineDefinition } from '../../data/engines/types';
import { AFR_STOICH_DIESEL } from '../constants';
import { lookup1D, lookup2D } from '../table';

export interface EcuInputs {
  rpm: number;
  /** 0..100 % */
  pedal: number;
  coolantC: number;
  /** estimated air mass per cylinder per cycle (mg) from MAP/IAT/VE */
  airMgPerCyl: number;
  fuelEnable: boolean;
  cranking: boolean;
}

/** Which limiter defines the current fuel quantity (shown later in logs/tune). */
export type FuelLimiter = 'none' | 'idle' | 'driver' | 'torque' | 'smoke' | 'governor' | 'cranking' | 'off';

/**
 * Simplified but real diesel ECU: driver demand → limiters → mg/stroke, SOI, boost target,
 * idle PI governor, full-load governor, glow control.
 */
export class DieselEcu {
  private readonly def: EngineDefinition;
  mgCommand = 0;
  soiBtdc = 0;
  boostTargetBar = 1;
  idleTarget = 880;
  limiter: FuelLimiter = 'off';
  governorActive = false;
  smokeLambdaMin = 1.2;
  private idleI = 4;
  private rpmFilt = 0;

  constructor(def: EngineDefinition) {
    this.def = def;
  }

  reset(): void {
    this.idleI = 4;
    this.mgCommand = 0;
  }

  glowTimeFor(coolantC: number): number {
    return Math.max(0, lookup1D(this.def.ecu.glowTimeS, coolantC));
  }

  step(dt: number, inp: EcuInputs): void {
    const def = this.def;
    const ecu = def.ecu;
    const warm = Math.min(1, Math.max(0, (inp.coolantC + 10) / 90));
    this.idleTarget = def.idleRpmCold + (def.idleRpm - def.idleRpmCold) * warm;

    let mg = 0;
    let lim: FuelLimiter = 'off';
    if (!inp.fuelEnable) {
      this.idleI = 4;
      this.rpmFilt = inp.rpm;
    } else if (inp.cranking) {
      mg = ecu.crankingMg;
      lim = 'cranking';
    } else {
      // idle governor (PI), only contributes when the engine runs below/near target
      // governor works on a low-passed speed (crank speed ripples within each cycle)
      this.rpmFilt += (inp.rpm - this.rpmFilt) * Math.min(1, dt / 0.04);
      const err = this.idleTarget - this.rpmFilt;
      this.idleI += 0.01 * err * dt;
      if (this.idleI < 0) this.idleI = 0;
      if (this.idleI > 12) this.idleI = 12;
      let mgIdle = 0.012 * err + this.idleI;
      if (mgIdle < 0) mgIdle = 0;
      if (mgIdle > 20) mgIdle = 20;

      const mgDriver = lookup2D(ecu.driverDemandMg, inp.rpm, inp.pedal);
      if (mgDriver > mgIdle) {
        mg = mgDriver;
        lim = 'driver';
        // above idle: freeze the idle integrator so it does not wind up during throttle
      } else {
        mg = mgIdle;
        lim = 'idle';
      }
      const mgTorque = lookup1D(ecu.torqueLimitMg, inp.rpm);
      if (mg > mgTorque) {
        mg = mgTorque;
        lim = 'torque';
      }
      this.smokeLambdaMin = lookup1D(ecu.smokeLambdaMin, inp.rpm);
      const mgSmoke = inp.airMgPerCyl / (AFR_STOICH_DIESEL * this.smokeLambdaMin);
      if (mg > mgSmoke && mg > 6) {
        mg = Math.max(6, mgSmoke);
        lim = 'smoke';
      }
      const g = def.governor;
      const gov = Math.min(1, Math.max(0, (g.endRpm - inp.rpm) / (g.endRpm - g.startRpm)));
      this.governorActive = gov < 1 && mg > 0;
      if (gov < 1) {
        mg *= gov;
        if (this.governorActive) lim = 'governor';
      }
    }
    this.mgCommand = mg;
    this.limiter = lim;
    const soiCold = Math.max(0, 80 - inp.coolantC) * ecu.soiColdAdvancePerK;
    this.soiBtdc = lookup2D(ecu.soiDeg, inp.rpm, mg) + soiCold;
    this.boostTargetBar = lookup2D(ecu.boostTargetBar, inp.rpm, mg);
  }
}
