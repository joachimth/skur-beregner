// ============================================================================
// Punktfundamenter (point footings) — sizes a square concrete footing per post
// against the allowable soil bearing pressure, with Danish frost-depth rules.
//
// Load path: roof vertical load (dead + snow) → eave line load → post reaction.
// A post carries the tributary = postSpacing × horizRun/2 (one wall side) of
// roof plan area, plus its own + wall self-weight. We take the ULS reaction for
// the footing plan size and the characteristic reaction for the bearing check
// (allowable-stress style, which is how small footings are sized in practice).
// ============================================================================

import type { CalcInput, LoadResult } from "./types";
import { isDuopitch } from "./types";

const deg2rad = (d: number) => (d * Math.PI) / 180;

/** Presumed allowable bearing pressures [kN/m²] by soil type (conservative). */
export type SoilType = "loose_sand" | "firm_sand" | "gravel" | "clay_soft" | "clay_firm";

export const SOIL_BEARING: Record<SoilType, number> = {
  clay_soft: 75, // blødt ler
  loose_sand: 100, // løst sand
  clay_firm: 150, // fast ler
  firm_sand: 200, // fast sand
  gravel: 300, // grus / friktionsmateriale
};

export const SOIL_LABEL: Record<SoilType, string> = {
  clay_soft: "Blødt ler",
  loose_sand: "Løst sand",
  clay_firm: "Fast ler",
  firm_sand: "Fast sand",
  gravel: "Grus / bæredygtig bund",
};

// Danish minimum frost depth for foundations under heated/unheated buildings.
export const MIN_FROST_DEPTH = 0.9; // m below terrain (DK practice)
const CONCRETE_DENSITY = 24; // kN/m³ (reinforced-ish plain concrete)
const STD_FOOTING_SIZES = [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0, 1.2]; // m square

export interface FoundationInput {
  soil: SoilType;
  /** Chosen footing depth (thickness of the concrete block), m. Defaults to frost depth. */
  footingDepth?: number;
}

export interface FoundationResult {
  /** Characteristic vertical reaction per post [kN]. */
  postReactionChar: number;
  /** Design (ULS) vertical reaction per post [kN]. */
  postReactionDesign: number;
  /** Required footing plan side length [m] (before rounding to a standard size). */
  requiredSide: number;
  /** Chosen standard square footing side [m]. */
  footingSide: number;
  /** Footing depth (below terrain) [m] — at least frost depth. */
  footingDepth: number;
  /** Actual bearing pressure under the chosen footing [kN/m²]. */
  bearingPressure: number;
  /** Allowable bearing pressure for the soil [kN/m²]. */
  allowableBearing: number;
  /** Concrete volume per footing [m³]. */
  concreteVolume: number;
  /** Number of footings (one per post, both walls, plus gable posts). */
  count: number;
  ok: boolean;
  notes: string[];
}

/**
 * Compute the vertical reaction carried by a single post and size its footing.
 * `loads` and geometry come from the main calc so numbers stay consistent.
 */
export function dimensionFoundation(
  input: CalcInput,
  loads: LoadResult,
  fnd: FoundationInput,
): FoundationResult {
  const { geometry } = input;
  const cosP = Math.cos(deg2rad(geometry.roofPitch));
  const horizRun = isDuopitch(geometry.roofType)
    ? geometry.width / 2
    : geometry.width;

  // Roof plan loads (per m² of plan):
  const roofPlan_g = loads.deadRoof / cosP; // dead
  const roofPlan_q = loads.snow; // snow (already on plan)

  // A post on a long wall carries a tributary length = postSpacing and a
  // tributary roof depth = horizRun/2 (its half of the span reaches the eave).
  const tribArea = geometry.postSpacing * (horizRun / 2); // m² of plan per post

  // Wall self-weight tributary (light timber wall ~0.3 kN/m² of wall face).
  const wallSelf = 0.3 * geometry.postSpacing * geometry.wallHeight; // kN

  const Nk = roofPlan_g * tribArea + roofPlan_q * tribArea + wallSelf; // char [kN]
  const Nd = 1.2 * (roofPlan_g * tribArea + wallSelf) + 1.5 * (roofPlan_q * tribArea); // ULS [kN]

  const allowable = SOIL_BEARING[fnd.soil];
  const depth = Math.max(fnd.footingDepth ?? MIN_FROST_DEPTH, MIN_FROST_DEPTH);

  // Iterate: footing self-weight adds to the load, so solve for side including it.
  // N_total = Nk + concrete_weight(side, depth); pressure = N_total / side².
  // Pick the smallest standard side where pressure ≤ allowable.
  let chosen = STD_FOOTING_SIZES[STD_FOOTING_SIZES.length - 1];
  let pressure = Infinity;
  let requiredSide = Math.sqrt(Nk / allowable); // first estimate ignoring self-wt

  for (const side of STD_FOOTING_SIZES) {
    const selfW = side * side * depth * CONCRETE_DENSITY; // kN
    const p = (Nk + selfW) / (side * side);
    if (p <= allowable) {
      chosen = side;
      pressure = p;
      break;
    }
    // keep last (largest) as fallback
    chosen = side;
    pressure = p;
  }
  // refine requiredSide including footing self-weight at the chosen depth
  // solve p = (Nk + s²·d·γc)/s² = allowable → Nk = s²(allowable − d·γc)
  const net = allowable - depth * CONCRETE_DENSITY;
  requiredSide = net > 0 ? Math.sqrt(Nk / net) : Math.sqrt(Nk / allowable);

  const concreteVolume = chosen * chosen * depth; // m³

  // Footing count: posts along both long walls (postCount each) + inner gable
  // posts are shared at corners. Approximate as 2 × postCount.
  const postCount = Math.max(2, Math.round(geometry.length / geometry.postSpacing) + 1);
  const count = 2 * postCount;

  const notes: string[] = [];
  notes.push(
    `Frostfri dybde: fundament føres mindst ${MIN_FROST_DEPTH.toFixed(1)} m under terræn (dansk praksis).`,
  );
  notes.push(
    `Jordbund: ${SOIL_LABEL[fnd.soil]} — tilladeligt jordtryk ${allowable} kN/m² (formodet værdi, bør verificeres med geoteknik).`,
  );
  notes.push(
    `Lodret last pr. stolpe: ${Nk.toFixed(1)} kN (karakteristisk) / ${Nd.toFixed(1)} kN (dimensionerende).`,
  );

  const ok = pressure <= allowable;
  if (!ok) {
    notes.push(
      "⚠️ Selv det største standardfundament overskrider jordens bæreevne — reducér stolpeafstand eller forbedr bunden.",
    );
  }

  return {
    postReactionChar: Nk,
    postReactionDesign: Nd,
    requiredSide,
    footingSide: chosen,
    footingDepth: depth,
    bearingPressure: pressure,
    allowableBearing: allowable,
    concreteVolume,
    count,
    ok,
    notes,
  };
}
