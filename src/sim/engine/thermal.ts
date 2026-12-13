import type { EngineDefinition } from '../../data/engines/types';

/** Lumped thermal model: coolant, oil, EGT sensor lag, oil pressure. Temperatures in °C. */
export class ThermalModel {
  private readonly def: EngineDefinition['thermal'];
  coolant = 20;
  oil = 20;
  egt = 20;
  oilPressure = 0;
  /** damage model: combustion gas leaking into the coolant (head gasket), W */
  extraCoolantW = 0;

  constructor(def: EngineDefinition) {
    this.def = def.thermal;
  }

  reset(tempC: number): void {
    this.coolant = tempC;
    this.oil = tempC;
    this.egt = tempC;
    this.oilPressure = 0;
  }

  step(dt: number, fuelPowerW: number, frictionPowerW: number, egtGasC: number, rpm: number, ambientC: number): void {
    const d = this.def;
    const open = Math.min(1, Math.max(0, (this.coolant - d.thermostatOpenC) / 10));
    const fan = this.coolant > 98 ? 0.4 : 0;
    const rad = d.radiatorWperK * (open + fan) * (this.coolant - ambientC);
    const loss = 25 * (this.coolant - ambientC);
    // oil–coolant heat exchanger (the TDI has one on the oil filter housing)
    const oilToCoolant = 320 * (this.oil - this.coolant);
    const qIn = d.coolantShare * fuelPowerW + 0.4 * frictionPowerW + this.extraCoolantW;
    this.coolant += ((qIn - rad - loss + oilToCoolant) / d.coolantCapacity) * dt;
    this.oil += ((0.3 * frictionPowerW + 0.02 * fuelPowerW - oilToCoolant - 8 * (this.oil - ambientC)) / d.oilCapacity) * dt;
    this.egt += (egtGasC - this.egt) * Math.min(1, dt / 0.6);
    // cold oil is thick (more pressure), very hot oil thins out (less pressure, film tears)
    const visc = (1 + 0.8 * Math.min(1, Math.max(0, (90 - this.oil) / 90))) * Math.max(0.35, 1 - Math.max(0, this.oil - 120) / 60);
    const target = rpm < 50 ? 0 : Math.min(5, (0.4 + (0.9 * rpm) / 1000) * visc);
    this.oilPressure += (target - this.oilPressure) * Math.min(1, dt / 0.15);
  }
}
