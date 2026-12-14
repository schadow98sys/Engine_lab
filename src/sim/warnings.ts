import type { EngineDefinition, WarningLightId } from '../data/engines/types';
import type { SimSnapshot } from './engine-sim';

/** level per light: 0 off, 1 yellow, 2 red */
export type LightLevel = 0 | 1 | 2;

/** Why a light is on: the value that triggered it and the limit it crossed (for the popover / log). */
export interface LightReason {
  text: string;
  value: number;
  limit: number;
  unit: string;
}

const FLASH_S = 0.4;
const HOLD_S = 0.5;

/**
 * Warning-light logic (runs in the worker, same data as the damage model).
 * - a condition must hold `minOnS` before the light comes on (no flicker),
 * - a shorter spike makes the light flash for 0.4 s,
 * - once on, the light stays at least 0.5 s after the condition ends.
 * `extra[i]` lets the damage model raise a light (e.g. piston load > 70 % → EGT red).
 */
export class WarningLights {
  readonly ids: readonly WarningLightId[];
  readonly level: Uint8Array;
  readonly flash: Uint8Array;
  /** raw condition from the last evaluation (before timing) */
  readonly raw: Uint8Array;
  readonly extra: Uint8Array;
  readonly reasons: LightReason[];
  private readonly onTime: Float64Array;
  private readonly offTime: Float64Array;
  private readonly flashTime: Float64Array;
  private readonly w: EngineDefinition['warnings'];
  private readonly turboMax: number;
  private overboostT = 0;
  /** time since the rev limiter / overrun cut last cut fuel: the wideband still averages air for a moment */
  private sinceCut = 99;

  constructor(def: EngineDefinition) {
    this.w = def.warnings;
    this.turboMax = def.turbo.maxRpm;
    this.ids = def.warnings.lights;
    const n = this.ids.length;
    this.level = new Uint8Array(n);
    this.flash = new Uint8Array(n);
    this.raw = new Uint8Array(n);
    this.extra = new Uint8Array(n);
    this.onTime = new Float64Array(n);
    this.offTime = new Float64Array(n);
    this.flashTime = new Float64Array(n);
    this.reasons = this.ids.map(() => ({ text: '', value: 0, limit: 0, unit: '' }));
  }

  reset(): void {
    this.level.fill(0);
    this.flash.fill(0);
    this.raw.fill(0);
    this.onTime.fill(0);
    this.offTime.fill(0);
    this.flashTime.fill(0);
    this.overboostT = 0;
  }

  indexOf(id: WarningLightId): number {
    return this.ids.indexOf(id);
  }

  /** evaluate one light condition, fills the reason; returns 0/1/2 */
  private condition(i: number, id: WarningLightId, s: SimSnapshot, smokeK: number): LightLevel {
    const w = this.w;
    const r = this.reasons[i];
    const running = s.runState === 'run';
    const set = (lvl: LightLevel, text: string, value: number, limit: number, unit: string): LightLevel => {
      if (lvl > 0) {
        r.text = text;
        r.value = value;
        r.limit = limit;
        r.unit = unit;
      }
      return lvl;
    };
    switch (id) {
      case 'GLOW':
        return s.keyOn && s.glowRemaining > 0 ? set(1, 'Vorglühen läuft', s.glowRemaining, 0, 's') : 0;
      case 'SMOKE': {
        if (!running) return 0;
        if (smokeK > w.smokeK[1]) return set(2, 'Starker Rauch – viel zu fett', smokeK, w.smokeK[1], '1/m');
        if (smokeK > w.smokeK[0]) return set(1, 'Rauch über AU-Grenze', smokeK, w.smokeK[0], '1/m');
        return 0;
      }
      case 'EGT':
        if (s.egtC > w.egtC[1]) return set(2, 'Abgastemperatur gefährlich hoch', s.egtC, w.egtC[1], '°C');
        if (s.egtC > w.egtC[0]) return set(1, 'Abgastemperatur hoch', s.egtC, w.egtC[0], '°C');
        if (s.egtProtect) return set(1, 'EGT-Schutz der ECU nimmt Menge weg', s.egtC, w.egtC[0], '°C');
        return 0;
      case 'BOOST': {
        const abs = s.mapBarAbs;
        if (running && abs > s.boostLimitBar + w.overboostBar[1]) return set(2, 'Ladedruck weit über der Begrenzung', abs, s.boostLimitBar + w.overboostBar[1], 'bar abs');
        if (s.boostProtect) return set(1, 'Ladedruck-Begrenzung greift (Menge reduziert)', abs, s.boostLimitBar, 'bar abs');
        if (this.overboostT > 0) return set(1, 'Überladen: Ist über Soll', s.boostBar - s.boostTargetBar, w.overboostBar[0], 'bar');
        return 0;
      }
      case 'PRESS': {
        if (!running) return 0;
        if (s.pMaxBar > w.pMaxBar[1]) return set(2, 'Spitzendruck gefährlich', s.pMaxBar, w.pMaxBar[1], 'bar');
        if (s.combRateMax > w.pRiseBarPerDeg[1]) return set(2, 'Druckanstieg viel zu hart', s.combRateMax, w.pRiseBarPerDeg[1], 'bar/°');
        if (s.pMaxBar > w.pMaxBar[0]) return set(1, 'Spitzendruck hoch', s.pMaxBar, w.pMaxBar[0], 'bar');
        if (s.combRateMax > w.pRiseBarPerDeg[0]) return set(1, 'Druckanstieg hart (lautes Nageln)', s.combRateMax, w.pRiseBarPerDeg[0], 'bar/°');
        return 0;
      }
      case 'HOT':
        if (s.coolantC > w.coolantC[1]) return set(2, 'Kühlmittel kocht gleich', s.coolantC, w.coolantC[1], '°C');
        if (s.oilC > w.oilC[1]) return set(2, 'Öl viel zu heiß', s.oilC, w.oilC[1], '°C');
        if (s.coolantC > w.coolantC[0]) return set(1, 'Kühlmittel heiß', s.coolantC, w.coolantC[0], '°C');
        if (s.oilC > w.oilC[0]) return set(1, 'Öl heiß', s.oilC, w.oilC[0], '°C');
        return 0;
      case 'LIMIT': {
        const rel = s.turboRpm / this.turboMax;
        if (rel > w.turboRel[1]) return set(2, 'Turbo überdreht', s.turboRpm, this.turboMax * w.turboRel[1], 'rpm');
        if (rel > w.turboRel[0]) return set(1, 'Turbo über Nenndrehzahl', s.turboRpm, this.turboMax * w.turboRel[0], 'rpm');
        if (running && s.governorActive) return set(1, 'Abregler', s.rpm, 0, 'rpm');
        if (running && s.limiter === 'protect') return set(1, 'Schutzfunktion nimmt Menge weg', s.mgActual, 0, 'mg');
        return 0;
      }
      case 'KNOCK': {
        if (!running) return 0;
        // heavy knock that the control cannot catch, or the control at its end stop
        if (s.knockLevel > 0.35) return set(2, 'Starkes Klopfen – Kolben in Gefahr', s.knockLevel, 0.35, 'KI');
        if (s.knockRetardMax >= 12) return set(2, 'Klopfregelung am Anschlag', s.knockRetardMax, 12, '°');
        if (s.knockRetardMax > 3) return set(1, 'Klopfregelung nimmt Zündung zurück', s.knockRetardMax, 3, '°');
        return 0;
      }
      case 'LEAN': {
        if (!running || s.lambda > 50 || this.sinceCut < 0.6) return 0;
        const boosted = s.mapBarAbs > 1.1;
        if (boosted && s.lambda > 1.0) return set(2, 'Mager unter Ladedruck', s.lambda, 1.0, 'λ');
        if (boosted && s.lambda > s.lambdaTarget + 0.06) return set(1, 'Magerer als Soll unter Last', s.lambda, s.lambdaTarget + 0.06, 'λ');
        if (s.lambda > 1.2) return set(1, 'Gemisch mager', s.lambda, 1.2, 'λ');
        return 0;
      }
      case 'FUEL': {
        if (!running) return 0;
        if (s.injDutyPct > 98) return set(2, 'Einspritzdüsen am Limit (Dauer offen)', s.injDutyPct, 98, '%');
        if (s.railTargetBar > 0 && s.injPressureBar < s.railTargetBar * 0.75 && s.mapBarAbs > 1.0)
          return set(1, 'Raildruck bricht ein – Pumpe am Limit', s.injPressureBar, s.railTargetBar * 0.75, 'bar');
        if (s.injDutyPct > 90) return set(1, 'Einspritzdüsen fast am Limit', s.injDutyPct, 90, '%');
        return 0;
      }
      default:
        return 0;
    }
  }

  update(dt: number, s: SimSnapshot, smokeK: number): void {
    const over = s.runState === 'run' && s.boostBar > s.boostTargetBar + this.w.overboostBar[0] && s.boostBar > 0.3;
    this.overboostT = over ? this.overboostT + dt : 0;
    this.sinceCut = s.limiter === 'rev' || s.limiter === 'overrun' ? 0 : this.sinceCut + dt;
    const minOn = this.w.minOnS;
    for (let i = 0; i < this.ids.length; i++) {
      let c = this.condition(i, this.ids[i], s, smokeK);
      // ignition off: the whole cluster is dark
      if (!s.keyOn) c = 0;
      else if (this.extra[i] > c) {
        c = this.extra[i] as LightLevel;
        if (this.reasons[i].text === '' || c === 2) this.reasons[i].text = 'Bauteil-Belastung kritisch';
      }
      this.raw[i] = c;
      if (c > 0) {
        this.onTime[i] += dt;
        this.offTime[i] = 0;
        // red shows immediately (danger), yellow needs minOn
        if (c === 2 || this.onTime[i] >= minOn) this.level[i] = c;
      } else {
        if (this.onTime[i] > 0 && this.onTime[i] < minOn && this.level[i] === 0) this.flashTime[i] = FLASH_S;
        this.onTime[i] = 0;
        this.offTime[i] += dt;
        if (this.offTime[i] >= HOLD_S) this.level[i] = 0;
      }
      if (this.flashTime[i] > 0) this.flashTime[i] = Math.max(0, this.flashTime[i] - dt);
      this.flash[i] = this.flashTime[i] > 0 ? 1 : 0;
    }
  }
}
