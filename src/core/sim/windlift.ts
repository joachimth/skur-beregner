// ============================================================================
// Wind uplift, one wind direction at a time and with doors open or shut. Same
// formulas as foundation.ts, which sizes the footings for the worst direction
// with the doors shut; here the footings are given and the wind changes.
// ============================================================================

import {
  CONCRETE_DENSITY,
  GAMMA_G_STB,
  WALL_SELF_MIN,
  overturningUplift,
  type FoundationResult,
} from "../foundation";
import { deriveFrame } from "../geometry";
import { peakVelocityPressure, roofPressureCoefficients, roofingSelfWeight } from "../loads";
import type { CalcInput, TerrainCategory } from "../types";

export type WindDirection = "long" | "gable";
export type Doors = "shut" | "windward" | "leeward";

/**
 * Inside pressure coefficient. Shut: +0.3 as in the main calculation. Open doors
 * that dominate the wall they sit in carry most of the pressure on that wall
 * inside (EN 1991-1-4 §7.2.9): 0.9 × +0.8 facing the wind, 0.9 × −0.5 in the lee.
 */
export const INSIDE_PRESSURE: Record<Doors, number> = {
  shut: 0.3,
  windward: 0.72,
  leeward: -0.45,
};

export interface PostLift {
  /** Design uplift from suction on the roof and from overturning [kN]. */
  uplift: number;
  /** 0.9 × weight of roof, wall and footing [kN]. */
  hold: number;
  /** uplift / hold: above 1 the post lifts. */
  util: number;
}

export interface WindLiftResult {
  /** Gust speed that gives the peak pressure at ridge height [m/s]. */
  gust: number;
  /** Peak velocity pressure [kN/m²]. */
  pressure: number;
  /** Characteristic lift on the whole roof [kN]. */
  roofLift: number;
  corner: PostLift;
  /** Null when there are only corner posts. */
  middle: PostLift | null;
  worst: number;
}

export function windLift(
  input: CalcInput,
  foundation: FoundationResult,
  bracedBaysLong: number,
  wind: number,
  terrain: TerrainCategory,
  direction: WindDirection,
  doors: Doors,
): WindLiftResult {
  const g = input.geometry;
  const shape = deriveFrame(g);
  const qp = peakVelocityPressure(wind, terrain, shape.ridgeHeight);
  const cpe = roofPressureCoefficients(g.roofPitch).cpeSuction;
  const suction = Math.max(0, qp * (INSIDE_PRESSURE[doors] - cpe));
  const cosP = Math.cos((g.roofPitch * Math.PI) / 180);
  const roofWeight = roofingSelfWeight(input.material.roofing) / cosP;

  const bays = shape.postCount - 1;
  const braced = Math.min(Math.max(1, bracedBaysLong), bays);
  const tip = overturningUplift(input, qp, (braced / bays) * g.length);
  const post = (
    roofLength: number,
    wallLength: number,
    side: number,
    tipping: number,
  ): PostLift => {
    const roofArea = (roofLength * g.width) / 2;
    const uplift = 1.5 * suction * roofArea + tipping;
    const hold =
      GAMMA_G_STB *
      (roofWeight * roofArea +
        WALL_SELF_MIN * wallLength * g.wallHeight +
        side * side * foundation.footingDepth * CONCRETE_DENSITY);
    return { uplift, hold, util: uplift / hold };
  };
  const sp = shape.postSpacing;
  const corner = post(
    sp / 2,
    sp / 2 + g.width / 4,
    foundation.corner.side,
    direction === "long" ? tip.gable : tip.long,
  );
  const middle =
    foundation.intermediate.count > 0
      ? post(
          sp,
          sp,
          foundation.intermediate.side,
          direction === "gable" && braced < bays ? tip.long : 0,
        )
      : null;
  return {
    gust: Math.sqrt((2 * qp * 1000) / 1.25),
    pressure: qp,
    roofLift: suction * g.width * g.length,
    corner,
    middle,
    worst: Math.max(corner.util, middle?.util ?? 0),
  };
}

/** Basic wind velocity at which the first post lifts [m/s] (uplift grows with v²). */
export function liftOffWind(at: (wind: number) => WindLiftResult): number {
  const worst = at(20).worst;
  return worst > 0 ? 20 / Math.sqrt(worst) : Infinity;
}
