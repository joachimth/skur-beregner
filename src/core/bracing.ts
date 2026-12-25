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

import { STRENGTH_CLASSES, bucklingFactor } from "./timber";
import { deriveFrame } from "./geometry";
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
  /** Characteristic wind force these walls carry, from the face square to them [kN]. */
  windForce: number;
  /** Design (ULS) horizontal shear the bracing must carry [kN]. */
  shearDesign: number;
  /** Diagonal angle from horizontal [deg]. */
  diagonalAngle: number;
  /** Width of the bay each diagonal spans [m]. */
  bayWidth: number;
  /** Braced bays in one wall that share the shear. */
  bays: number;
  /** Axial force in one diagonal [kN]. */
  diagonalForce: number;
  /** Chosen diagonal: a timber section b × h or a steel rod's diameter [mm]. */
  section: { b: number; h: number } | { d: number };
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
    const kc = bucklingFactor(length_m * 1000, b, p);
    const cap = (kc * fc0d * A) / 1000; // kN
    if (cap >= force_kN) return { b, h, ok: true };
  }
  const last = BRACE_SECTIONS[BRACE_SECTIONS.length - 1];
  return { b: last[0], h: last[1], ok: false };
}

function braceFace(
  face: "long" | "gable",
  /** Width of the bay each diagonal spans [m]. */
  bayWidth: number,
  height: number,
  /** Area of the face the wind hits, square to this wall [m²]. */
  windArea: number,
  bays: number,
  qp: number,
  input: CalcInput,
  braceType: BraceType,
): FaceBracing {
  // Total wind force this wall direction carries (characteristic).
  const windForce = CP_NET_WALL * qp * windArea; // kN
  // Design shear the bracing carries: half the force goes to the top/roof
  // diaphragm and is returned to ground through the wall bracing.
  const shearDesign = GAMMA_Q_WIND * windForce; // kN (conservative: full to bracing)
  const perBay = shearDesign / bays;

  // Diagonal geometry across one bay: rise = height.
  const angle = Math.atan2(height, bayWidth); // rad
  const diagLen = Math.hypot(bayWidth, height); // m
  const diagForce = perBay / Math.cos(angle); // axial in diagonal [kN]

  let recommendation: string;
  let section: FaceBracing["section"];
  let ok: boolean;
  if (braceType === "steel_cross") {
    // A wind cross has two diagonals; each tension rod takes the full shear in
    // one wind direction. Size for the tension diagonal.
    const rod = sizeSteelRod(diagForce);
    recommendation = `Vindkryds: 2× stålstang Ø${rod.d} mm (S235) pr. felt`;
    section = { d: rod.d };
    ok = rod.ok;
  } else {
    const sec = sizeTimberBrace(diagForce, diagLen, input.material.strengthClass);
    recommendation = `Trædiagonal ${sec.b}×${sec.h} mm pr. felt (tryk/træk)`;
    section = { b: sec.b, h: sec.h };
    ok = sec.ok;
  }

  return {
    face,
    windForce,
    shearDesign,
    diagonalAngle: (angle * 180) / Math.PI,
    bayWidth,
    bays,
    diagonalForce: diagForce,
    section,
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

  // Wind on a gable pushes along the length and is carried by the LONG walls;
  // wind on a long side pushes across and is carried by the GABLE walls. So
  // each wall is braced for the wind area of the face square to it.
  // In a long wall the diagonals sit between neighbouring posts, so a bay is one
  // post spacing wide however few of the bays are braced. A gable has no fixed
  // post spacing: there the braced bays share the whole width.
  const postBays = deriveFrame(geometry).postCount - 1;
  const baysLong = Math.min(Math.max(1, brc.bracedBaysLong), postBays);
  const baysGable = Math.max(1, brc.bracedBaysGable);
  const long = braceFace(
    "long",
    geometry.length / postBays,
    geometry.wallHeight,
    geometry.width * gableHeight,
    baysLong,
    qp,
    input,
    brc.braceType,
  );
  const gable = braceFace(
    "gable",
    geometry.width / baysGable,
    geometry.wallHeight,
    geometry.length * geometry.wallHeight,
    baysGable,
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
  if (brc.bracedBaysLong > postBays)
    notes.push(
      `Langvæggen har kun ${postBays} fag mellem stolperne, så der er regnet med ${postBays} afstivede fag.`,
    );
  notes.push(
    "Både tag (vindgitter/undertag som skive) og vægge skal afstives, og lasten skal føres ubrudt ned til fundament.",
  );

  return { long, gable, notes, ok: long.ok && gable.ok };
}
