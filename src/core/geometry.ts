// ============================================================================
// Pure geometry derivation for a shed. Produces 2D point sets (in metres) for
// the cross-section, gable and side elevations, plus the rafter layout, so the
// drawing layer stays a dumb renderer of these coordinates.
// ============================================================================

import type { ShedGeometry } from "./types";

const deg2rad = (d: number) => (d * Math.PI) / 180;

export interface Pt {
  x: number;
  y: number;
}

export interface ShedFrame {
  /** Ridge height above the eave floor line, m. */
  ridgeHeight: number;
  /** Rise of the roof from eave to ridge, m. */
  rise: number;
  /** Horizontal run of one slope, m. */
  run: number;
  /** Rafter length along the slope, m. */
  rafterLength: number;
  /** Number of rafter pairs / rafters along the length. */
  rafterCount: number;
  /** Number of posts along one long wall. */
  postCount: number;
  /** Cross-section outline (viewed along the ridge), origin bottom-left. */
  crossSection: Pt[];
  /** The two rafter centre-lines in the cross-section. */
  rafterLines: Array<[Pt, Pt]>;
  /** Gable elevation outline (the width face). */
  gable: Pt[];
  /** Side elevation outline (the length face). */
  side: Pt[];
  /** X positions of rafters along the length (side elevation). */
  rafterXs: number[];
  /** X positions of posts along the length. */
  postXs: number[];
}

export function deriveFrame(g: ShedGeometry): ShedFrame {
  const isSaddle = g.roofType === "saddle";
  const run = isSaddle ? g.width / 2 : g.width;
  const rise = run * Math.tan(deg2rad(g.roofPitch));
  const ridgeHeight = g.wallHeight + rise;
  const rafterLength = run / Math.cos(deg2rad(g.roofPitch));

  // ---- Cross-section (looking along the ridge). Origin = bottom-left corner.
  let crossSection: Pt[];
  let rafterLines: Array<[Pt, Pt]>;
  let gable: Pt[];

  if (isSaddle) {
    const apex: Pt = { x: g.width / 2, y: ridgeHeight };
    crossSection = [
      { x: 0, y: 0 },
      { x: 0, y: g.wallHeight },
      apex,
      { x: g.width, y: g.wallHeight },
      { x: g.width, y: 0 },
      { x: 0, y: 0 },
    ];
    rafterLines = [
      [{ x: 0, y: g.wallHeight }, apex],
      [{ x: g.width, y: g.wallHeight }, apex],
    ];
    gable = [
      { x: 0, y: 0 },
      { x: 0, y: g.wallHeight },
      apex,
      { x: g.width, y: g.wallHeight },
      { x: g.width, y: 0 },
      { x: 0, y: 0 },
    ];
  } else {
    // mono-pitch: high side at x=0
    const high: Pt = { x: 0, y: ridgeHeight };
    const lowTop: Pt = { x: g.width, y: g.wallHeight };
    crossSection = [
      { x: 0, y: 0 },
      high,
      lowTop,
      { x: g.width, y: 0 },
      { x: 0, y: 0 },
    ];
    rafterLines = [[high, lowTop]];
    gable = [
      { x: 0, y: 0 },
      high,
      lowTop,
      { x: g.width, y: 0 },
      { x: 0, y: 0 },
    ];
  }

  // ---- Rafter & post layout along the length ----
  const rafterCount = Math.max(2, Math.round(g.length / g.rafterSpacing) + 1);
  const postCount = Math.max(2, Math.round(g.length / g.postSpacing) + 1);
  const rafterXs = spread(g.length, rafterCount);
  const postXs = spread(g.length, postCount);

  // ---- Side elevation (length × height at eave, with roof line above) ----
  // For simplicity the side outline is the eave rectangle plus the ridge line
  // projected as a horizontal top for saddle (ridge runs along length).
  const topY = isSaddle ? ridgeHeight : ridgeHeight;
  const side: Pt[] = isSaddle
    ? [
        { x: 0, y: 0 },
        { x: 0, y: g.wallHeight },
        { x: 0, y: topY }, // gable peak at near end (schematic)
        { x: g.length, y: topY },
        { x: g.length, y: g.wallHeight },
        { x: g.length, y: 0 },
        { x: 0, y: 0 },
      ]
    : [
        { x: 0, y: 0 },
        { x: 0, y: ridgeHeight },
        { x: g.length, y: ridgeHeight },
        { x: g.length, y: 0 },
        { x: 0, y: 0 },
      ];

  return {
    ridgeHeight,
    rise,
    run,
    rafterLength,
    rafterCount,
    postCount,
    crossSection,
    rafterLines,
    gable,
    side,
    rafterXs,
    postXs,
  };
}

/** Evenly spread n points across [0, total] inclusive of both ends. */
function spread(total: number, n: number): number[] {
  if (n <= 1) return [0];
  const step = total / (n - 1);
  return Array.from({ length: n }, (_, i) => +(i * step).toFixed(3));
}
