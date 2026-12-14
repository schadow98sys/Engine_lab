/**
 * Wiebe heat release and diesel ignition delay.
 */

const WIEBE_A = 6.9; // 99.9 % burnt at end of duration

/** cumulative burnt fraction 0..1 of a Wiebe function */
export function wiebe(theta: number, start: number, duration: number, m: number): number {
  if (theta <= start) return 0;
  const t = (theta - start) / duration;
  if (t >= 1.6) return 1;
  return 1 - Math.exp(-WIEBE_A * Math.pow(t, m + 1));
}

/**
 * Ignition delay after Watson (1980): tau [ms] = 3.45 · p[bar]^-1.02 · exp(2100 / T[K]).
 * Valid for DI diesel, warm-ish conditions; we use it everywhere and let the
 * misfire threshold handle very cold cases.
 */
export function ignitionDelayMs(pBar: number, tK: number): number {
  const p = Math.max(5, pBar);
  return 3.45 * Math.pow(p, -1.02) * Math.exp(2100 / Math.max(400, tK));
}

/** Parameters of the heat release for one cycle of one cylinder (all angles in ψ = deg after IVC). */
export class CombustionPlan {
  active = false;
  /** total heat of main injection (J) and pilot (J) */
  qMain = 0;
  qPilot = 0;
  /** start of injection ψ (main, pilot) */
  soiMain = 0;
  soiPilot = -1;
  /** start of combustion ψ, set when the injection event happens (-1 = not yet) */
  socMain = -1;
  socPilot = -1;
  premixFraction = 0.3;
  premixDuration = 10;
  diffusionDuration = 40;
  injDurationDeg = 10;
  pilotDuration = 10;
  misfire = false;
  /** petrol: spark ignition (socMain = spark + flame kernel, all fuel burns premixed) */
  spark = false;
  /** petrol: knock (end-gas autoignition) at ψ, -1 = none. The unburnt rest is released at once. */
  knockPsi = -1;

  reset(): void {
    this.active = false;
    this.qMain = 0;
    this.qPilot = 0;
    this.soiMain = 0;
    this.soiPilot = -1;
    this.socMain = -1;
    this.socPilot = -1;
    this.misfire = false;
    this.spark = false;
    this.knockPsi = -1;
  }

  /** burnt fraction of the main charge at ψ (0…1) */
  burnt(psi: number): number {
    if (!this.active || this.misfire || this.qMain <= 0) return 0;
    return this.released(psi) / (this.qMain + this.qPilot);
  }

  /** cumulative heat released (J) at ψ */
  released(psi: number): number {
    if (!this.active || this.misfire) return 0;
    if (this.knockPsi >= 0 && psi >= this.knockPsi) return this.qMain + this.qPilot;
    let q = 0;
    if (this.socPilot >= 0 && this.qPilot > 0) {
      q += this.qPilot * wiebe(psi, this.socPilot, this.pilotDuration, 1.5);
    }
    if (this.socMain >= 0 && this.qMain > 0) {
      const b = this.premixFraction;
      q += this.qMain * (b * wiebe(psi, this.socMain, this.premixDuration, 2.0) +
        (1 - b) * wiebe(psi, this.socMain + 2, this.diffusionDuration, 0.9));
    }
    return q;
  }
}
