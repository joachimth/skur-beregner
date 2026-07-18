// ============================================================================
// Beam checks — EN 1995-1-1. Simply-supported single-span member under a
// uniformly distributed load. This is the workhorse for rafters, battens,
// wall plates, and axially-light posts (bending governs shed members).
// ============================================================================

import type { LoadDuration, ServiceClass } from "./types";
import {
  GAMMA_M,
  kdef,
  khBending,
  kmod,
  type TimberProps,
} from "./timber";

export interface BeamLoads {
  /** Permanent characteristic line load gk [kN/m]. */
  gk: number;
  /** Variable characteristic line load qk [kN/m] (governing variable action). */
  qk: number;
  /** Load-duration class of the governing variable action. */
  duration: LoadDuration;
  /** ψ2 factor for the variable action (quasi-permanent, for creep). */
  psi2: number;
}

export interface BeamGeometry {
  /** Span L [m]. */
  span: number;
  /** Section width b [mm]. */
  b: number;
  /** Section height h [mm]. */
  h: number;
}

export interface BeamCheck {
  bendingUtil: number;
  shearUtil: number;
  deflectionUtil: number;
  governing: "bending" | "shear" | "deflection";
  MEd: number; // kNm
  VEd: number; // kN
  wEd: number; // kN/m (ULS design line load)
  winst: number; // instantaneous deflection [mm]
  wfin: number; // final deflection incl. creep [mm]
  wlimit: number; // deflection limit [mm]
  ok: boolean;
}

// DK NA partial factors for permanent/variable actions (STR, eq. 6.10).
const GAMMA_G = 1.0; // permanent (KFI=1.0, consequence class CC2) — DK uses 1.0·1.0 base
const GAMMA_G_UNFAV = 1.2; // unfavourable permanent, DK NA
const GAMMA_Q = 1.5; // variable, unfavourable

// Deflection limits (EN 1995-1-1 §7.2 + DK NA typical): net final w_net,fin.
// For roof members: L/200 instantaneous, L/150 final is common; we apply the
// stricter serviceability set used in DK practice: winst ≤ L/300, wfin ≤ L/200.
const DEFL_INST_DENOM = 300;
const DEFL_FIN_DENOM = 200;

/** Second moment of area I [mm⁴] for rectangular section. */
export function inertia(b: number, h: number): number {
  return (b * Math.pow(h, 3)) / 12;
}

/** Section modulus W [mm³]. */
export function sectionModulus(b: number, h: number): number {
  return (b * Math.pow(h, 2)) / 6;
}

/**
 * Full EN 1995-1-1 check of a simply-supported UDL beam.
 * Returns utilisations (0..1) for bending, shear and deflection.
 */
export function checkBeam(
  loads: BeamLoads,
  geom: BeamGeometry,
  props: TimberProps,
  sc: ServiceClass,
): BeamCheck {
  const { gk, qk, duration, psi2 } = loads;
  const { span, b, h } = geom;
  const L = span * 1000; // mm

  // --- ULS design line load (eq. 6.10) ---
  const wEd = GAMMA_G_UNFAV * gk + GAMMA_Q * qk; // kN/m
  const MEd = (wEd * span * span) / 8; // kNm
  const VEd = (wEd * span) / 2; // kN

  // --- Bending resistance ---
  const kmodVal = kmod(sc, duration);
  const kh = khBending(h);
  const fmd = (kmodVal * kh * props.fmk) / GAMMA_M; // N/mm²
  const W = sectionModulus(b, h); // mm³
  const sigma_md = (MEd * 1e6) / W; // N/mm² (kNm→Nmm: ×1e6)
  const bendingUtil = sigma_md / fmd;

  // --- Shear resistance (with kcr for cracking, DK NA kcr≈0.67) ---
  const kcr = 0.67;
  const fvd = (kmodVal * props.fvk) / GAMMA_M;
  const A_eff = kcr * b * h; // mm²
  const tau_d = (1.5 * VEd * 1000) / A_eff; // N/mm² (kN→N ×1000)
  const shearUtil = tau_d / fvd;

  // --- Deflection (SLS) ---
  // characteristic combination for instantaneous, quasi-perm for creep part
  const I = inertia(b, h); // mm⁴
  const E = props.E0mean; // N/mm²
  // Unit note: gk [kN/m] == [N/mm] exactly (1000 N / 1000 mm), so no conversion.
  const gk_Nmm = gk; // kN/m == N/mm
  const qk_Nmm = qk;
  const w_g = (5 * gk_Nmm * Math.pow(L, 4)) / (384 * E * I); // mm
  const w_q = (5 * qk_Nmm * Math.pow(L, 4)) / (384 * E * I); // mm
  const winst = w_g + w_q; // mm
  const kdefVal = kdef(sc);
  // final: winst + creep(perm + ψ2·var)
  const wfin =
    w_g * (1 + kdefVal) + w_q * (1 + psi2 * kdefVal); // mm

  const wlimInst = L / DEFL_INST_DENOM;
  const wlimFin = L / DEFL_FIN_DENOM;
  const deflectionUtil = Math.max(winst / wlimInst, wfin / wlimFin);
  const wlimit = Math.min(wlimInst, wlimFin);

  const utils = { bending: bendingUtil, shear: shearUtil, deflection: deflectionUtil };
  const governing = (Object.keys(utils) as Array<keyof typeof utils>).reduce(
    (a, k) => (utils[k] > utils[a] ? k : a),
    "bending" as keyof typeof utils,
  );

  return {
    bendingUtil,
    shearUtil,
    deflectionUtil,
    governing,
    MEd,
    VEd,
    wEd,
    winst,
    wfin,
    wlimit,
    ok: bendingUtil <= 1 && shearUtil <= 1 && deflectionUtil <= 1,
  };
}

export { GAMMA_G, GAMMA_G_UNFAV, GAMMA_Q };
