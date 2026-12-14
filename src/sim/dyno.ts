export type DynoMode = 'free' | 'hold' | 'pull';

/**
 * Eddy-current dyno: can only absorb torque. Free = rotor drag only,
 * Hold = PI speed control, Pull = ramped speed target at wide-open throttle.
 */
export class Dyno {
  mode: DynoMode = 'free';
  targetRpm = 2000;
  brakeTorque = 0;
  readonly inertia = 0.12;
  /** absorber limit (Nm); EngineSim sizes it to the engine (≥ 1.6 × rated torque) */
  maxTorque = 800;
  /** pull state */
  pullActive = false;
  pullRpm = 0;
  pullStart = 1400;
  pullEnd = 4400;
  readonly pullRate = 300; // rpm/s
  /** set true for one snapshot when a pull finishes */
  pullFinished = false;
  /** stabilisation at the start speed before the ramp (like a real dyno operator) */
  readonly pullSettle = 1.5;
  private settle = 0;
  /** true while the ramp is running (measurement phase) */
  pullRamping = false;
  private i = 0;

  setMode(mode: DynoMode, rpm: number, pullEnd: number): void {
    this.mode = mode;
    this.i = 0;
    this.pullActive = mode === 'pull';
    if (mode === 'pull') {
      this.pullEnd = pullEnd;
      this.pullRpm = Math.max(this.pullStart, Math.min(rpm, pullEnd - 500));
      this.settle = 0;
    }
    this.pullRamping = false;
  }

  step(dt: number, rpm: number, running: boolean): void {
    const omega = (rpm * Math.PI) / 30;
    const drag = 0.004 * omega + (rpm > 1 ? 0.4 : 0);
    if (this.mode === 'free' || !running) {
      this.brakeTorque = drag;
      this.i = 0;
      if (this.mode === 'pull' && !running) {
        this.pullActive = false;
        this.pullRamping = false;
        this.mode = 'free';
      }
      return;
    }
    let target = this.targetRpm;
    if (this.mode === 'pull') {
      // hold at the start speed until the engine is there and settled (boost built), then ramp
      if (rpm >= this.pullRpm - 150) {
        if (this.settle < this.pullSettle) this.settle += dt;
        else {
          this.pullRpm += this.pullRate * dt;
          this.pullRamping = true;
        }
      }
      target = this.pullRpm;
      if (this.pullRpm >= this.pullEnd) {
        this.pullActive = false;
        this.pullFinished = true;
        this.pullRamping = false;
        this.mode = 'free';
      }
    }
    const err = rpm - target; // positive: too fast → brake more
    this.i += 8 * err * dt;
    if (this.i < 0) this.i = 0;
    if (this.i > this.maxTorque) this.i = this.maxTorque;
    let t = 1.2 * err + this.i;
    if (t < 0) t = 0;
    if (t > this.maxTorque) t = this.maxTorque;
    this.brakeTorque = t + drag;
  }
}
