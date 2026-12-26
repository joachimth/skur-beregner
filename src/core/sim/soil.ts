// ============================================================================
// How hard the footings press on the ground and how far they sink. Elastic
// settlement of a square, rigid footing: s = 0.8 · q · B · (1 − ν²) / E.
// Soil stiffness is a typical value for each soil type, not a measured one, so
// the settlement shows the order of size and compares footings and soils.
// ============================================================================

import {
  CONCRETE_DENSITY,
  SOIL_BEARING,
  dimensionFoundation,
  type FoundationResult,
  type SoilType,
} from "../foundation";
import { deriveFrame } from "../geometry";
import { computeLoads } from "../loads";
import type { CalcInput } from "../types";

/** Typical stiffness for slow loading [kN/m²]. */
export const SOIL_STIFFNESS: Record<SoilType, number> = {
  clay_soft: 3000,
  loose_sand: 12000,
  clay_firm: 15000,
  firm_sand: 35000,
  gravel: 80000,
};
const SOIL_WEIGHT = 18; // kN/m³
const POISSON = 0.3;

export interface FootingSettlement {
  /** Vertical load from the post [kN]. */
  load: number;
  /** Pressure under the footing [kN/m²]. */
  pressure: number;
  /** Pressure / allowable pressure. */
  util: number;
  /** How far the footing sinks [m]. */
  settlement: number;
}

export interface SoilResult {
  side: number;
  allowable: number;
  corner: FootingSettlement;
  middle: FootingSettlement | null;
  /** Slope between a corner and its neighbour, as 1:x (Infinity when level). */
  tilt: number;
}

export function soilTest(
  input: CalcInput,
  foundation: FoundationResult,
  soil: SoilType,
  side: number,
  groundSnow: number,
): SoilResult {
  const snowy: CalcInput = {
    ...input,
    site: { ...input.site, groundSnowLoad: groundSnow },
  };
  const loads = dimensionFoundation(snowy, computeLoads(snowy), { soil });
  const depth = foundation.footingDepth;
  const allowable = SOIL_BEARING[soil];
  const footing = (load: number): FootingSettlement => {
    const pressure = load / side ** 2 + depth * CONCRETE_DENSITY;
    // The ground already carried the soil that was dug out.
    const extra = Math.max(0, pressure - SOIL_WEIGHT * depth);
    return {
      load,
      pressure,
      util: pressure / allowable,
      settlement: (0.8 * extra * side * (1 - POISSON ** 2)) / SOIL_STIFFNESS[soil],
    };
  };
  const corner = footing(loads.corner.reaction);
  const middle = loads.intermediate.count > 0 ? footing(loads.intermediate.reaction) : null;
  const diff = middle ? Math.abs(middle.settlement - corner.settlement) : 0;
  return {
    side,
    allowable,
    corner,
    middle,
    tilt: diff > 0 ? deriveFrame(input.geometry).postSpacing / diff : Infinity,
  };
}
