// ============================================================================
// Timber material properties — EN 338 characteristic values for softwood.
// Design values per EN 1995-1-1 + DK NA.
// ============================================================================

import type { LoadDuration, ServiceClass, StrengthClass } from "./types";

export interface TimberProps {
  fmk: number; // bending strength [MPa = N/mm²]
  fvk: number; // shear strength [MPa]
  fc90k: number; // compression perpendicular to grain [MPa]
  fc0k: number; // compression parallel to grain [MPa]
  ft0k: number; // tension parallel to grain [MPa]
  E0mean: number; // mean modulus of elasticity parallel [MPa]
  E0_05: number; // 5th-percentile E parallel [MPa]
  rho_k: number; // characteristic density [kg/m³]
  rho_mean: number; // mean density [kg/m³]
}

// EN 338 (softwood) characteristic values.
export const STRENGTH_CLASSES: Record<StrengthClass, TimberProps> = {
  C18: {
    fmk: 18, fvk: 3.4, fc90k: 2.2, fc0k: 18, ft0k: 10,
    E0mean: 9000, E0_05: 6000, rho_k: 320, rho_mean: 380,
  },
  C24: {
    fmk: 24, fvk: 4.0, fc90k: 2.5, fc0k: 21, ft0k: 14.5,
    E0mean: 11000, E0_05: 7400, rho_k: 350, rho_mean: 420,
  },
  C30: {
    fmk: 30, fvk: 4.0, fc90k: 2.7, fc0k: 23, ft0k: 19,
    E0mean: 12000, E0_05: 8000, rho_k: 380, rho_mean: 460,
  },
};

// Partial factor for material properties, γM. DK NA for solid timber = 1.3.
export const GAMMA_M = 1.3;

// ---------------------------------------------------------------------------
// kmod — modification factor for load duration & service class.
// EN 1995-1-1 Table 3.1 (solid timber).
// ---------------------------------------------------------------------------
const KMOD: Record<ServiceClass, Record<LoadDuration, number>> = {
  1: { permanent: 0.6, long: 0.7, medium: 0.8, short: 0.9, instant: 1.1 },
  2: { permanent: 0.6, long: 0.7, medium: 0.8, short: 0.9, instant: 1.1 },
  3: { permanent: 0.5, long: 0.55, medium: 0.65, short: 0.7, instant: 0.9 },
};

export function kmod(sc: ServiceClass, dur: LoadDuration): number {
  return KMOD[sc][dur];
}

// ---------------------------------------------------------------------------
// kdef — deformation factor for creep (final deflection). EN 1995-1-1 Tbl 3.2.
// ---------------------------------------------------------------------------
const KDEF: Record<ServiceClass, number> = { 1: 0.6, 2: 0.8, 3: 2.0 };
export function kdef(sc: ServiceClass): number {
  return KDEF[sc];
}

/** Self-weight of a rectangular timber section, kN per metre length. */
export function selfWeightPerMetre(
  b_mm: number,
  h_mm: number,
  rho_mean: number,
): number {
  const area_m2 = (b_mm / 1000) * (h_mm / 1000);
  const g = 9.81; // m/s²
  const weight_N_per_m = area_m2 * rho_mean * g; // N/m
  return weight_N_per_m / 1000; // kN/m
}

// ---------------------------------------------------------------------------
// kh — depth factor for bending (EN 1995-1-1 §3.2(3)). For h < 150 mm the
// bending strength may be increased. kh = min((150/h)^0.2, 1.3).
// ---------------------------------------------------------------------------
export function khBending(h_mm: number): number {
  if (h_mm >= 150) return 1.0;
  return Math.min(Math.pow(150 / h_mm, 0.2), 1.3);
}

/**
 * Buckling reduction kc (EN 1995-1-1 §6.3.2) for a pinned strut of the given
 * length, buckling about the axis where the section is `thickness_mm` deep.
 */
export function bucklingFactor(
  length_mm: number,
  thickness_mm: number,
  p: TimberProps,
): number {
  const lambda = length_mm / (thickness_mm / Math.sqrt(12));
  const lambdaRel = (lambda / Math.PI) * Math.sqrt(p.fc0k / p.E0_05);
  if (lambdaRel <= 0.3) return 1;
  const betaC = 0.2; // solid timber
  const k = 0.5 * (1 + betaC * (lambdaRel - 0.3) + lambdaRel * lambdaRel);
  return 1 / (k + Math.sqrt(k * k - lambdaRel * lambdaRel));
}

/** Standard commercially available timber section heights [mm]. */
export const STD_HEIGHTS = [73, 95, 120, 145, 170, 195, 220, 245, 270, 295];
/** Standard commercially available timber section widths [mm]. */
export const STD_WIDTHS = [45, 70, 95, 120, 145];
/** Standard batten sections (b×h) [mm]. */
export const BATTEN_SECTIONS: Array<[number, number]> = [
  [38, 56],
  [45, 45],
  [45, 70],
  [45, 95],
];
