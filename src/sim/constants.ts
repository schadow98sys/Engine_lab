export const R_AIR = 287; // J/(kg K)
export const CP_AIR = 1005; // J/(kg K)
export const CP_EXH = 1150; // J/(kg K)
export const LHV_DIESEL = 42.8e6; // J/kg
export const AFR_STOICH_DIESEL = 14.5;
export const LHV_PETROL = 43.0e6; // J/kg (Super)
export const AFR_STOICH_PETROL = 14.7;
export const P_AMB = 101325; // Pa
export const T_AMB = 293.15; // K
export const DEG = Math.PI / 180;
export const RPM_TO_RADS = (2 * Math.PI) / 60;
export const PS_PER_W = 1 / 735.5;

/**
 * Ambient conditions of the test cell (mutable, set from Settings).
 * Physics reads these instead of the standard P_AMB/T_AMB reference values.
 */
export const AMB = { p: P_AMB, t: T_AMB };
