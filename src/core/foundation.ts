// ============================================================================
// Punktfundamenter (point footings) — sizes a square concrete footing per post
// against the allowable soil bearing pressure and against wind uplift, with
// Danish frost-depth rules.
//
// Load path: roof vertical load (dead + snow) → eave line load → post reaction.
// A post carries the tributary = postSpacing × width/2 (one wall side) of
// roof plan area, plus its own + wall self-weight. We take the ULS reaction for
// the footing plan size and the characteristic reaction for the bearing check
// (allowable-stress style, which is how small footings are sized in practice).
// Corner posts carry less roof, but also the overturning of the braced walls,
// so they are checked and sized separately.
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
export const CONCRETE_DENSITY = 24; // kN/m³ (reinforced-ish plain concrete)
const STD_FOOTING_SIZES = [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0, 1.2]; // m square

export interface FoundationInput {
  soil: SoilType;
  /** Chosen footing depth (thickness of the concrete block), m. Defaults to frost depth. */
  footingDepth?: number;
  /** Braced bays per long wall, counted from one end. Defaults to all of them. */
  bracedBaysLong?: number;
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
  /** Concrete volume per intermediate footing [m³]. */
  concreteVolume: number;
  /** Concrete for all footings [m³]. */
  totalConcrete: number;
  /** Number of footings (one per post in both long walls). */
  count: number;
  /** The posts between the corners. The fields above describe these. */
  intermediate: FootingCheck;
  /** The four corner posts. */
  corner: FootingCheck;
  ok: boolean;
  notes: string[];
}

/** One post's footing, checked for both bearing pressure and wind uplift. */
export interface FootingCheck {
  count: number;
  side: number; // m
  /** Characteristic vertical reaction (down) [kN]. */
  reaction: number;
  bearingPressure: number; // kN/m²
  /** Design wind uplift from the roof and from overturning, before any weight [kN]. */
  uplift: number;
  /** Design uplift left at the post base for the anchor + footing to hold [kN]. */
  anchorForce: number;
  /** anchorForce / 0.9 × footing weight (≤ 1 passes). */
  upliftUtil: number;
  ok: boolean;
}

/** Self-weight of a light timber wall [kN/m²]: high for bearing, low for uplift. */
const WALL_SELF_MAX = 0.3;
export const WALL_SELF_MIN = 0.2;
/** Net wall coefficient, windward + leeward (same as in bracing.ts). */
const CP_NET_WALL = 1.3;
const GAMMA_Q = 1.5;
const GAMMA_G = 1.2;
export const GAMMA_G_STB = 0.9; // weight that holds the building down

/**
 * Design uplift where a braced stretch of wall ends, when the braced walls carry
 * the horizontal wind to the ground: that stretch wants to tip about its leeward
 * end. The top half of the wall plus the roof loads the two parallel walls at
 * eave level. The app braces the whole gable, but only the first bays of a long
 * wall — so there the stretch can end at an intermediate post.
 */
export function overturningUplift(
  input: CalcInput,
  qp: number,
  bracedLengthLong: number,
): { gable: number; long: number } {
  const { geometry: g } = input;
  const run = isDuopitch(g.roofType) ? g.width / 2 : g.width;
  const rise = run * Math.tan(deg2rad(g.roofPitch));
  const h = g.wallHeight;
  const q = GAMMA_Q * CP_NET_WALL * qp;
  // Wind on a long side is carried by the gables, wind on a gable by the long walls.
  const onLongSide = q * g.length * (h / 2 + rise);
  const onGable = q * g.width * (h / 2 + rise / 2);
  return {
    gable: ((onLongSide / 2) * h) / g.width,
    long: ((onGable / 2) * h) / bracedLengthLong,
  };
}

/**
 * Size the footings under the intermediate posts and the corner posts.
 * `loads` and geometry come from the main calc so numbers stay consistent.
 */
export function dimensionFoundation(
  input: CalcInput,
  loads: LoadResult,
  fnd: FoundationInput,
): FoundationResult {
  const { geometry } = input;
  const cosP = Math.cos(deg2rad(geometry.roofPitch));

  // Roof plan loads (per m² of plan):
  const roofPlan_g = loads.deadRoof / cosP; // dead
  const roofPlan_q = loads.snow; // snow (already on plan)
  // Suction acts square to the roof plane; its vertical part per m² of plan
  // equals the pressure itself.
  const roofUplift = Math.abs(Math.min(0, loads.windRoofSuction));

  const allowable = SOIL_BEARING[fnd.soil];
  const depth = Math.max(fnd.footingDepth ?? MIN_FROST_DEPTH, MIN_FROST_DEPTH);

  const checkPost = (
    count: number,
    roofLength: number, // length of roof carried [m]
    wallLength: number, // length of wall carried [m]
    overturning: number, // design uplift from bracing [kN]
  ) => {
    // The two long walls carry the whole roof between them: half the width each.
    const roofArea = roofLength * (geometry.width / 2);
    const wallArea = wallLength * geometry.wallHeight;
    const dead = roofPlan_g * roofArea + WALL_SELF_MAX * wallArea;
    const snow = roofPlan_q * roofArea;
    const Nk = dead + snow;
    const Nd = GAMMA_G * dead + GAMMA_Q * snow;

    const uplift = GAMMA_Q * roofUplift * roofArea + overturning;
    const anchorForce = Math.max(
      0,
      uplift -
        GAMMA_G_STB * (roofPlan_g * roofArea + WALL_SELF_MIN * wallArea),
    );

    // Pick the smallest standard side that passes both checks; the footing's
    // own weight adds to the bearing pressure but holds against uplift.
    let check!: FootingCheck;
    for (const side of STD_FOOTING_SIZES) {
      const selfW = side * side * depth * CONCRETE_DENSITY; // kN
      const bearingPressure = (Nk + selfW) / (side * side);
      const upliftUtil = anchorForce / (GAMMA_G_STB * selfW);
      check = {
        count,
        side,
        reaction: Nk,
        bearingPressure,
        uplift,
        anchorForce,
        upliftUtil,
        ok: bearingPressure <= allowable && upliftUtil <= 1,
      };
      if (check.ok) break;
    }

    // Exact side before rounding up to a standard size.
    const net = allowable - depth * CONCRETE_DENSITY;
    const requiredSide = Math.max(
      Math.sqrt(Nk / (net > 0 ? net : allowable)),
      Math.sqrt(anchorForce / (GAMMA_G_STB * depth * CONCRETE_DENSITY)),
    );
    return { check, Nd, requiredSide };
  };

  const postCount = Math.max(2, Math.round(geometry.length / geometry.postSpacing) + 1);
  const sp = geometry.postSpacing;
  const bayCount = postCount - 1;
  const bracedBays = Math.min(Math.max(1, fnd.bracedBaysLong ?? bayCount), bayCount);
  const tipping = overturningUplift(
    input,
    loads.peakVelocityPressure,
    (bracedBays / bayCount) * geometry.length,
  );
  const mid = checkPost(
    2 * (postCount - 2),
    sp,
    sp,
    bracedBays < bayCount ? tipping.long : 0,
  );
  const cornerPost = checkPost(
    4,
    sp / 2,
    sp / 2 + geometry.width / 4,
    Math.max(tipping.gable, tipping.long),
  );
  const intermediate = mid.check;
  const corner = cornerPost.check;

  const concreteVolume = intermediate.side * intermediate.side * depth; // m³
  const cornerVolume = corner.side * corner.side * depth;
  const count = intermediate.count + corner.count;

  const notes: string[] = [];
  notes.push(
    `Frostfri dybde: fundament føres mindst ${MIN_FROST_DEPTH.toFixed(1)} m under terræn (dansk praksis).`,
  );
  notes.push(
    `Jordbund: ${SOIL_LABEL[fnd.soil]} — tilladeligt jordtryk ${allowable} kN/m² (formodet værdi, bør verificeres med geoteknik).`,
  );
  notes.push(
    `Lodret last pr. mellemstolpe: ${intermediate.reaction.toFixed(1)} kN (karakteristisk) / ${mid.Nd.toFixed(1)} kN (dimensionerende).`,
  );
  notes.push(
    `Vindens løft: stolperne trækkes op af suget på taget og, hvor en afstivet strækning slutter, også af at skuret vil vælte. Fundamentets vægt skal holde imod (γ = 0,9 på egenvægt, 1,5 på vind).`,
  );
  notes.push(
    "Gavlene er regnet afstivet i hele bredden. En dør eller port i gavlen giver smallere afstivede felter og større løft, end der står her.",
  );
  notes.push(
    `Stolpesko, bolte og samlingen mellem rem og stolpe skal kunne trækkes op med ${corner.anchorForce.toFixed(1)} kN i hjørnerne${intermediate.count > 0 ? ` og ${intermediate.anchorForce.toFixed(1)} kN ved mellemstolperne` : ""} (dimensionerende).`,
  );

  const used = intermediate.count > 0 ? [intermediate, corner] : [corner];
  if (used.some((c) => c.bearingPressure > allowable))
    notes.push(
      "⚠️ Selv det største standardfundament overskrider jordens bæreevne — reducér stolpeafstand eller forbedr bunden.",
    );
  if (used.some((c) => c.upliftUtil > 1))
    notes.push(
      "⚠️ Selv det største standardfundament er for let til at holde imod vindens løft — gør fundamentet dybere, eller vælg et lavere eller bredere skur.",
    );

  return {
    postReactionChar: intermediate.reaction,
    postReactionDesign: mid.Nd,
    requiredSide: mid.requiredSide,
    footingSide: intermediate.side,
    footingDepth: depth,
    bearingPressure: intermediate.bearingPressure,
    allowableBearing: allowable,
    concreteVolume,
    totalConcrete: concreteVolume * intermediate.count + cornerVolume * corner.count,
    count,
    intermediate,
    corner,
    ok: used.every((c) => c.ok),
    notes,
  };
}
