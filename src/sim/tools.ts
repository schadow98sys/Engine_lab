import type { LiveTable } from './maps/lookup';

/** minimal view of the sim the SOI search needs (avoids a circular import) */
interface SearchHost {
  readonly ecu: { soiTrim: number; mgCommand: number };
  readonly torqueDisplay: number;
  readonly rpmAvg: number;
  readonly pMaxBar: number;
  readonly combRateMax: number;
  readonly thermal: { egt: number };
  readonly dyno: { mode: string };
  readonly runState: string;
  /** petrol: knock control (the spark search must stay below the knock limit) */
  readonly petrolEcu: { knockRetard: Float64Array } | null;
  readonly turbo: { pIm: number };
}

/**
 * "Learn map" für die VTG-Vorsteuerung: sammelt im stationären Betrieb die Schaufelstellung,
 * die der Regler wirklich braucht, bilinear verteilt auf die Stützstellen.
 */
export class VtgLearner {
  on = false;
  seconds = 0;
  readonly sum: Float64Array;
  readonly weight: Float64Array;
  private readonly table: LiveTable;
  private readonly w = new Float64Array(8);
  private lastRpm = 0;
  private steady = 0;

  constructor(table: LiveTable) {
    this.table = table;
    this.sum = new Float64Array(table.v.length);
    this.weight = new Float64Array(table.v.length);
  }

  reset(): void {
    this.sum.fill(0);
    this.weight.fill(0);
    this.seconds = 0;
  }

  update(dt: number, running: boolean, rpm: number, mg: number, boostTarget: number, mapBar: number, vtgPos: number): void {
    const drpm = Math.abs(rpm - this.lastRpm) / Math.max(1e-3, dt);
    this.lastRpm = rpm;
    if (!this.on || !running || rpm < 1000 || boostTarget < 1.1) {
      this.steady = 0;
      return;
    }
    // only learn when speed is steady and the controller has settled
    if (drpm > 150 || Math.abs(boostTarget - mapBar) > 0.06) {
      this.steady = 0;
      return;
    }
    this.steady += dt;
    if (this.steady < 0.5) return;
    const closedPct = (1 - vtgPos) * 100;
    this.table.weights(rpm, mg, this.w);
    for (let k = 0; k < 8; k += 2) {
      const idx = this.w[k];
      const wt = this.w[k + 1] * dt;
      if (wt <= 0) continue;
      this.sum[idx] += closedPct * wt;
      this.weight[idx] += wt;
    }
    this.seconds += dt;
  }
}

const SOI_OFFSETS = [-4, -2, 0, 2, 4, 6];
const SETTLE_S = 0.8;
const MEASURE_S = 0.5;
/** limits for the search (no damage model yet, so we stay in sane territory) */
export const SOI_LIMITS = { pMaxBar: 185, rateBarPerDeg: 12, egtC: 800 };

export interface SoiSearchResult {
  ok: boolean;
  message: string;
  /** best SOI offset relative to the current map value (°) */
  offset: number;
  rpm: number;
  mg: number;
  /** manifold pressure at the start (bar abs): row of the petrol spark map */
  map: number;
  points: { offset: number; torque: number; pMax: number; rate: number; egt: number; knock: number; allowed: boolean }[];
}

/**
 * Quick tune für den Spritzbeginn: fährt im Dyno-Hold mehrere SOI-Versätze an, misst
 * Drehmoment, Spitzendruck, Druckanstieg und EGT und wählt den besten erlaubten Wert
 * (MBT: der späteste Wert, der höchstens 0,5 % unter dem besten Drehmoment liegt).
 */
export class SoiSearch {
  /** engine-specific limits (default: 1.9 TDI) */
  limits = SOI_LIMITS;
  progress = -1;
  result: SoiSearchResult | null = null;
  private step = 0;
  private t = 0;
  private acc = { torque: 0, pMax: 0, rate: 0, egt: 0, knock: 0, n: 0 };
  private points: SoiSearchResult['points'] = [];
  private rpm0 = 0;
  private mg0 = 0;
  private map0 = 1;
  private petrol = false;

  get running(): boolean {
    return this.progress >= 0;
  }

  start(host: SearchHost): string | null {
    if (host.runState !== 'run') return 'Motor läuft nicht.';
    if (host.dyno.mode !== 'hold') return host.petrolEcu ? 'Quick tune für die Zündung braucht den Dyno im Hold-Modus.' : 'Quick tune für den Spritzbeginn braucht den Dyno im Hold-Modus.';
    if (host.ecu.mgCommand < 3) return 'Zu wenig Last: gib etwas Gas, damit der Motor Drehmoment liefert.';
    this.step = 0;
    this.t = 0;
    this.points = [];
    this.rpm0 = host.rpmAvg;
    this.mg0 = host.ecu.mgCommand;
    this.map0 = host.turbo.pIm / 1e5;
    this.petrol = !!host.petrolEcu;
    host.petrolEcu?.knockRetard.fill(0);
    this.progress = 0;
    this.result = null;
    host.ecu.soiTrim = SOI_OFFSETS[0];
    this.resetAcc();
    return null;
  }

  cancel(): void {
    this.progress = -1;
  }

  private resetAcc(): void {
    this.acc.torque = 0;
    this.acc.pMax = 0;
    this.acc.rate = 0;
    this.acc.egt = 0;
    this.acc.knock = 0;
    this.acc.n = 0;
  }

  update(dt: number, host: SearchHost): void {
    if (this.progress < 0) return;
    if (host.runState !== 'run' || host.dyno.mode !== 'hold') {
      host.ecu.soiTrim = 0;
      this.progress = -1;
      this.result = { ok: false, message: 'Abgebrochen: Motor aus oder Dyno nicht mehr im Hold.', offset: 0, rpm: this.rpm0, mg: this.mg0, map: this.map0, points: this.points };
      return;
    }
    this.t += dt;
    if (this.t > SETTLE_S) {
      const a = this.acc;
      a.torque += host.torqueDisplay;
      a.pMax += host.pMaxBar;
      a.rate += host.combRateMax;
      a.egt += host.thermal.egt;
      const kr = host.petrolEcu?.knockRetard;
      if (kr) {
        let m = 0;
        for (let i = 0; i < kr.length; i++) if (kr[i] > m) m = kr[i];
        a.knock += m;
      }
      a.n++;
    }
    if (this.t >= SETTLE_S + MEASURE_S) {
      const a = this.acc;
      const n = Math.max(1, a.n);
      const pt = { offset: SOI_OFFSETS[this.step], torque: a.torque / n, pMax: a.pMax / n, rate: a.rate / n, egt: a.egt / n, knock: a.knock / n, allowed: true };
      // petrol: any knock-control activity means the spark is past the knock limit
      pt.allowed = pt.pMax <= this.limits.pMaxBar && pt.rate <= this.limits.rateBarPerDeg && pt.egt <= this.limits.egtC && pt.knock < 0.5;
      this.points.push(pt);
      this.step++;
      this.t = 0;
      this.resetAcc();
      if (this.step >= SOI_OFFSETS.length) {
        host.ecu.soiTrim = 0;
        this.progress = -1;
        this.result = this.evaluate();
        return;
      }
      host.ecu.soiTrim = SOI_OFFSETS[this.step];
      // every step starts without learnt knock retard, so it measures its own knock
      host.petrolEcu?.knockRetard.fill(0);
    }
    this.progress = (this.step + this.t / (SETTLE_S + MEASURE_S)) / SOI_OFFSETS.length;
  }

  private evaluate(): SoiSearchResult {
    const allowed = this.points.filter((p) => p.allowed);
    const base = { rpm: this.rpm0, mg: this.mg0, map: this.map0, points: this.points };
    if (allowed.length === 0)
      return { ok: false, message: this.petrol ? 'Kein Versatz ohne Klopfen und innerhalb der Grenzen (Spitzendruck/EGT).' : 'Kein Versatz innerhalb der Grenzen (Spitzendruck/Nageln/EGT).', offset: 0, ...base };
    const best = Math.max(...allowed.map((p) => p.torque));
    // latest SOI within 0.5 % of the best torque: same power, softer combustion
    const pick = allowed.filter((p) => p.torque >= best * 0.995).sort((a, b) => a.offset - b.offset)[0];
    const what = this.petrol ? 'Beste Zündung' : 'Bester Spritzbeginn';
    return { ok: true, message: `${what}: ${pick.offset >= 0 ? '+' : ''}${pick.offset}° (${pick.torque.toFixed(0)} Nm)`, offset: pick.offset, ...base };
  }
}
