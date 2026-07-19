// ============================================================================
// Vindafstivning (wind bracing) — a timber shed frame without diagonals is a
// mechanism that racks under horizontal wind. This module computes the total
// horizontal wind force on each face and sizes the diagonal brace (or wind
// cross / trækbånd) needed to carry it back to the foundations.
//
// Model: wind pressure on the windward wall (+ suction on leeward, combined via
// net cp) acts over the wall area of a face. Half of it is shed to the roof
// diaphragm / top, half to the ground. The bracing bay resists the shear as an
// axial force in the diagonal: F_diag = H / cos(α), where α is the diagonal's
// angle from horizontal. We check the diagonal in tension (a steel wind cross)
// and, if timber, in compression with buckling.
// ============================================================================

import { STRENGTH_CLASSES } from "./timber";
import type { CalcInput, LoadResult } from "./types";
import { isDuopitch } from "./types";

const deg2rad = (d: number) => (d * Math.PI) / 180;

export type BraceType = "timber_diagonal" | "steel_cross";

export interface BracingInput {
  braceType: BraceType;
  /** Number of braced bays per long wall (each takes a share of the shear). */
  bracedBaysLong: number;
  /** Number of braced bays per gable wall. */
  bracedBaysGable: number;
}

export interface FaceBracing {
  face: "long" | "gable";
  /** Total characteristic horizontal wind force on the face [kN]. */
  windForce: number;
  /** Design (ULS) horizontal shear the bracing must carry [kN]. */
  shearDesign: number;
  /** Diagonal angle from horizontal [deg]. */
  diagonalAngle: number;
  /** Axial force in one diagonal [kN]. */
  diagonalForce: number;
  /** Recommendation string (section or rod). */
  recommendation: string;
  ok: boolean;
}

export interface BracingResult {
  long: FaceBracing;
  gable: FaceBracing;
  notes: string[];
  ok: boolean;
}

// External pressure coefficients for walls (EN 1991-1-4): windward +0.8,
// leeward -0.5 → net horizontal cp on the building ≈ 1.3 (D+E zones).
const CP_NET_WALL = 1.3;
const GAMMA_Q_WIND = 1.5;

// Steel rod tension capacity (S235, γM0=1.0): fy=235 MPa.
const STEEL_FY = 235; // N/mm²
const STD_ROD_DIAMETERS = [8, 10, 12, 16, 20]; // mm
// Timber diagonal candidate sections for compression braces.
const BRACE_SECTIONS: Array<[number, number]> = [
  [45, 95],
  [45, 120],
  [45, 145],
  [70, 145],
];

function sizeSteelRod(force_kN: number): { d: number; ok: boolean } {
  for (const d of STD_ROD_DIAMETERS) {
    const area = (Math.PI * d * d) / 4; // mm²
    const cap = (STEEL_FY * area) / 1000; // kN
    if (cap >= force_kN) return { d, ok: true };
  }
  return { d: STD_ROD_DIAMETERS[STD_ROD_DIAMETERS.length - 1], ok: false };
}

function sizeTimberBrace(
  force_kN: number,
  length_m: number,
  strengthClass: CalcInput["material"]["strengthClass"],
): { b: number; h: number; ok: boolean } {
  const p = STRENGTH_CLASSES[strengthClass];
  const kmod = 1.1; // instantaneous (wind)
  const gammaM = 1.3;
  const fc0d = (kmod * p.fc0k) / gammaM; // N/mm²
  for (const [b, h] of BRACE_SECTIONS) {
    const A = b * h; // mm²
    // Euler buckling about weak axis, pinned-pinned.
    const i = b / Math.sqrt(12); // radius of gyration (weak) mm
    const lambda = (length_m * 1000) / i;
    const lambda_rel = (lambda / Math.PI) * Math.sqrt(p.fc0k / p.E0_05);
    // EN 1995-1-1 buckling reduction kc
    const beta_c = 0.2; // solid timber
    const k = 0.5 * (1 + beta_c * (lambda_rel - 0.3) + lambda_rel * lambda_rel);
    const kc = 1 / (k + Math.sqrt(k * k - lambda_rel * lambda_rel));
    const cap = (kc * fc0d * A) / 1000; // kN
    if (cap >= force_kN) return { b, h, ok: true };
  }
  const last = BRACE_SECTIONS[BRACE_SECTIONS.length - 1];
  return { b: last[0], h: last[1], ok: false };
}

function braceFace(
  face: "long" | "gable",
  faceWidth: number,
  height: number,
  bays: number,
  qp: number,
  input: CalcInput,
  braceType: BraceType,
): FaceBracing {
  // Total wind force on the face (characteristic): net pressure × area.
  const area = faceWidth * height; // m²
  const windForce = CP_NET_WALL * qp * area; // kN characteristic
  // Design shear the bracing carries: half the force goes to the top/roof
  // diaphragm and is returned to ground through the wall bracing.
  const shearDesign = GAMMA_Q_WIND * windForce; // kN (conservative: full to bracing)
  const perBay = shearDesign / Math.max(1, bays);

  // Diagonal geometry across one bay: bay width ≈ faceWidth/bays, rise = height.
  const bayWidth = faceWidth / Math.max(1, bays);
  const angle = Math.atan2(height, bayWidth); // rad
  const diagLen = Math.hypot(bayWidth, height); // m
  const diagForce = perBay / Math.cos(angle); // axial in diagonal [kN]

  let recommendation: string;
  let ok: boolean;
  if (braceType === "steel_cross") {
    // A wind cross has two diagonals; each tension rod takes the full shear in
    // one wind direction. Size for the tension diagonal.
    const rod = sizeSteelRod(diagForce);
    recommendation = `Vindkryds: 2× stålstang Ø${rod.d} mm (S235) pr. felt`;
    ok = rod.ok;
  } else {
    const sec = sizeTimberBrace(diagForce, diagLen, input.material.strengthClass);
    recommendation = `Trædiagonal ${sec.b}×${sec.h} mm pr. felt (tryk/træk)`;
    ok = sec.ok;
  }

  return {
    face,
    windForce,
    shearDesign,
    diagonalAngle: (angle * 180) / Math.PI,
    diagonalForce: diagForce,
    recommendation,
    ok,
  };
}

export function dimensionBracing(
  input: CalcInput,
  loads: LoadResult,
  brc: BracingInput,
): BracingResult {
  const { geometry } = input;
  const qp = loads.peakVelocityPressure;

  // Reference wall height for wind area: eave height (walls); the gable also
  // sees the triangle up to the ridge, approximated by adding half the rise.
  const rise =
    (isDuopitch(geometry.roofType) ? geometry.width / 2 : geometry.width) *
    Math.tan(deg2rad(geometry.roofPitch));
  // Hip roofs cut the gable triangle off (lower wind area); flat roofs have
  // essentially no gable triangle. Saddle/mono see the full half-rise addition.
  const gableRiseFactor =
    geometry.roofType === "hip" ? 0.25 : geometry.roofType === "flat" ? 0.0 : 0.5;
  const gableHeight = geometry.wallHeight + rise * gableRiseFactor;

  // Long wall face: length × eave height. Wind on gable pushes along length →
  // resisted by bracing in the LONG walls. Gable face: width × gableHeight,
  // wind on long side → resisted by bracing in the GABLE walls.
  const long = braceFace(
    "long",
    geometry.length,
    geometry.wallHeight,
    brc.bracedBaysLong,
    qp,
    input,
    brc.braceType,
  );
  const gable = braceFace(
    "gable",
    geometry.width,
    gableHeight,
    brc.bracedBaysGable,
    qp,
    input,
    brc.braceType,
  );

  const notes: string[] = [];
  notes.push(
    "Vindafstivning optager den vandrette vindlast, så konstruktionen ikke 'folder' (racking). Uden diagonaler/vindkryds er et stolpe-skur ustabilt.",
  );
  notes.push(
    `Netto vandret vindkoefficient cp = ${CP_NET_WALL} (vindside +0,8 / læside −0,5), spidshastighedstryk qp = ${qp.toFixed(2)} kN/m².`,
  );
  notes.push(
    brc.braceType === "steel_cross"
      ? "Vindkryds med stålstænger virker kun i træk — der skal være ét kryds pr. afstivet felt, så begge vindretninger dækkes."
      : "Trædiagonaler dimensioneres for tryk (med søjlevirkning) — placér symmetrisk, gerne som modstillede par.",
  );
  notes.push(
    "Både tag (vindgitter/undertag som skive) og vægge skal afstives, og lasten skal føres ubrudt ned til fundament.",
  );

  return { long, gable, notes, ok: long.ok && gable.ok };
}
