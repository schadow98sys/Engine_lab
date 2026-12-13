/**
 * Power correction to standard conditions (dyno sheets).
 * p in mbar (total pressure; we have no humidity model → dry = total), t in °C.
 */
export type CorrectionNorm = 'none' | 'din' | 'ewg' | 'sae';

export const NORM_SHORT: Record<CorrectionNorm, string> = { none: 'roh', din: 'DIN', ewg: 'EWG', sae: 'SAE' };

export const NORM_LABEL: Record<CorrectionNorm, string> = {
  none: 'unkorrigiert',
  din: 'DIN 70020',
  ewg: 'EWG 80/1269',
  sae: 'SAE J1349',
};

/**
 * @param qPerR EWG/ISO 1585 diesel: fuel delivery q (mg per cycle and litre displacement)
 *              divided by the boost pressure ratio r. Only used for 'ewg'.
 */
export function correctionFactor(norm: CorrectionNorm, pMbar: number, tC: number, qPerR = 50): number {
  const T = tC + 273.15;
  switch (norm) {
    case 'none':
      return 1;
    case 'din':
      // DIN 70020: 1013 mbar, 20 °C
      return (1013 / pMbar) * Math.sqrt(T / 293.15);
    case 'sae':
      // SAE J1349: 99 kPa dry, 25 °C, mechanical efficiency 0.85 assumed
      return 1.18 * (990 / pMbar) * Math.sqrt(T / 298.15) - 0.18;
    case 'ewg': {
      // 80/1269/EWG resp. ISO 1585 for turbo diesels: fa = (99/ps)^0.7 · (T/298)^1.5 (turbo),
      // engine factor fm = 0.036·q/r − 1.14, limited to 0.2 … 1.2 (q/r 37.2 … 65); correction = fa^fm
      const fa = Math.pow(990 / pMbar, 0.7) * Math.pow(T / 298.15, 1.5);
      const fm = Math.min(1.2, Math.max(0.2, 0.036 * qPerR - 1.14));
      return Math.pow(fa, fm);
    }
  }
}
