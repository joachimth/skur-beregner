// ============================================================================
// The three skeleton simulations: snow on the roof, tie beams taken away, and
// bracing taken away. Each returns the frame model with its displacements, so
// the 3D view can draw the shape, and the figures the panel shows.
// ============================================================================

import type { LoadCase, Solution } from "./frame3d";
import {
  addRoofLoad,
  combine,
  deadLoad,
  elementUse,
  windLoad,
  type ShedModel,
} from "./shedframe";

const GAMMA_G = 1.2;
const GAMMA_Q = 1.5;

export interface FrameState {
  model: ShedModel;
  load: LoadCase;
  solution: Solution;
}

export interface SnowResult extends FrameState {
  /** Share of strength used, with safety factors. */
  rafterUse: number;
  /** Hip rafters (0 when there are none). */
  hipUse: number;
  plateUse: number;
  tieUse: number;
  /** Sag from own weight and snow [m], and the limit span/300 [m]. */
  rafterSag: number;
  rafterLimit: number;
  plateSag: number;
  plateLimit: number;
  /** Strength use of every element, for colouring. */
  use: Float64Array;
  /** Highest of all the uses above, sag included (≤ 1 passes). */
  worst: number;
}

/** Sag of a wall plate between its posts and of the rafters between eave and ridge. */
function sags(model: ShedModel, s: Solution, load: LoadCase) {
  const { frame, shape, stations, plate } = model;
  let plateSag = 0;
  for (const side of [0, 1]) {
    const y = plate[side].map((n) => s.u[6 * n + 1]);
    shape.postXs.slice(1).forEach((z1, a) => {
      const i0 = stations.indexOf(shape.postXs[a]);
      const i1 = stations.indexOf(z1);
      const z0 = shape.postXs[a];
      for (let i = i0 + 1; i < i1; i++) {
        const t = (stations[i] - z0) / (z1 - z0);
        plateSag = Math.max(plateSag, y[i0] * (1 - t) + y[i1] * t - y[i]);
      }
    });
  }
  let rafterSag = 0;
  let rafterLimit = Infinity;
  for (const pair of model.rafters)
    for (const els of pair) {
      // Gable rafters rest on the gable posts and carry half the load.
      if (els.length !== 2) continue;
      const [lower, upper] = els;
      const a = frame.displacement(s, load, lower, 0);
      const b = frame.displacement(s, load, upper, 1);
      const up = frame.elements[lower].R[2];
      const limit = (frame.elements[lower].L + frame.elements[upper].L) / 300;
      let sag = 0;
      const along = (d: number[]) => d[0] * up[0] + d[1] * up[1] + d[2] * up[2];
      for (const [el, from] of [
        [lower, 0],
        [upper, 0.5],
      ])
        for (const t of [0.25, 0.5, 0.75, 1]) {
          const at = from + t / 2;
          const chord = along(a) * (1 - at) + along(b) * at;
          sag = Math.max(
            sag,
            Math.abs(chord - along(frame.displacement(s, load, el, t))),
          );
        }
      if (sag / limit > rafterSag / rafterLimit) {
        rafterSag = sag;
        rafterLimit = limit;
      }
    }
  if (!Number.isFinite(rafterLimit)) rafterLimit = model.shape.rafterLength / 300;
  return { plateSag, rafterSag, rafterLimit };
}

/** Snow of `load` [kN/m²] on the right slope and `leftShare` of it on the left. */
export function snowTest(model: ShedModel, snow: number, leftShare = 1): SnowResult {
  const dead = deadLoad(model);
  const roof = model.frame.emptyLoad();
  addRoofLoad(model, roof, snow, 1);
  if (model.ridge.length) addRoofLoad(model, roof, snow * leftShare, 0);
  const load = combine(model, [
    [dead, 1],
    [roof, 1],
  ]);
  const solution = model.frame.solve(load);
  const design = combine(model, [
    [dead, GAMMA_G],
    [roof, GAMMA_Q],
  ]);
  const ds = model.frame.solve(design);
  const use = new Float64Array(model.frame.elements.length);
  const best: Record<string, number> = { spaer: 0, gratspaer: 0, rem: 0, bindbjaelke: 0 };
  model.frame.elements.forEach((e, a) => {
    if (!(e.group in best)) return;
    use[a] = elementUse(model, ds, design, a, "short");
    best[e.group] = Math.max(best[e.group], use[a]);
  });
  const { plateSag, rafterSag, rafterLimit } = sags(model, solution, load);
  const spans = model.shape.postXs.slice(1).map((z, a) => z - model.shape.postXs[a]);
  const plateLimit = Math.max(...spans) / 300;
  return {
    model,
    load,
    solution,
    rafterUse: best.spaer,
    hipUse: best.gratspaer,
    plateUse: best.rem,
    tieUse: best.bindbjaelke,
    rafterSag,
    rafterLimit,
    plateSag,
    plateLimit,
    use,
    worst: Math.max(
      best.spaer,
      best.gratspaer,
      best.rem,
      best.bindbjaelke,
      rafterSag / rafterLimit,
      plateSag / plateLimit,
    ),
  };
}

/** Snow load at which the first limit is reached [kN/m²]. The frame is linear here. */
export function snowCapacity(model: ShedModel, leftShare = 1): number {
  let lo = 0;
  let hi = 1;
  while (hi < 32 && snowTest(model, hi, leftShare).worst < 1) {
    lo = hi;
    hi *= 2;
  }
  if (lo === 0 && snowTest(model, 0, leftShare).worst >= 1) return 0;
  for (let a = 0; a < 9; a++) {
    const mid = (lo + hi) / 2;
    if (snowTest(model, mid, leftShare).worst < 1) lo = mid;
    else hi = mid;
  }
  return lo;
}

export interface TieResult extends FrameState {
  /** Furthest a wall plate is pushed out [m]. */
  push: number;
  /** Limit: wall height / 300 [m]. */
  limit: number;
  /** Largest pull in a remaining tie beam [kN]. */
  tieForce: number;
  /** Ridge sag [m]. */
  ridgeSag: number;
}

export function tieTest(model: ShedModel, snow: number): TieResult {
  const roof = model.frame.emptyLoad();
  addRoofLoad(model, roof, snow);
  const load = combine(model, [
    [deadLoad(model), 1],
    [roof, 1],
  ]);
  const solution = model.frame.solve(load, { secondOrder: true, plastic: true });
  let push = 0;
  model.plate[0].forEach((n, a) => {
    push = Math.max(
      push,
      -solution.u[6 * n],
      solution.u[6 * model.plate[1][a]],
    );
  });
  return {
    model,
    load,
    solution,
    push,
    limit: model.input.geometry.wallHeight / 300,
    tieForce: Math.max(0, ...model.ties.map((t) => (t < 0 ? 0 : solution.N[t] ?? 0))),
    ridgeSag: Math.max(0, ...model.ridge.map((n) => -solution.u[6 * n + 1])),
  };
}

export interface LeanResult extends FrameState {
  /** Furthest the top of a wall moves with the wind [m]. */
  lean: number;
  /** The same at the corners [m]. */
  cornerLean: number;
  /** Limit: wall height / 300 [m]. */
  limit: number;
  /** Largest force in a diagonal [kN]. */
  braceForce: number;
  /** Total horizontal wind force [kN]. */
  windForce: number;
  /** False when it gives way under its own weight, before any wind. */
  standsAlone: boolean;
}

export function leanTest(model: ShedModel, gust: number, dir: "x" | "z"): LeanResult {
  const wind = windLoad(model, gust, dir);
  const dead = deadLoad(model);
  const load = combine(model, [
    [dead, 1],
    [wind, 1],
  ]);
  const solution = model.frame.solve(load, { secondOrder: true, plastic: true });
  const rest = model.frame.solve(dead);
  const axis = dir === "x" ? 0 : 2;
  let lean = 0;
  let cornerLean = 0;
  for (const side of model.plate)
    side.forEach((n, a) => {
      const d = Math.abs(solution.u[6 * n + axis] - rest.u[6 * n + axis]);
      lean = Math.max(lean, d);
      if (a === 0 || a === side.length - 1) cornerLean = Math.max(cornerLean, d);
    });
  let braceForce = 0;
  model.frame.elements.forEach((e, a) => {
    if (e.group === "stiver") braceForce = Math.max(braceForce, Math.abs(solution.N[a]));
  });
  return {
    model,
    load,
    solution,
    lean,
    cornerLean,
    limit: model.input.geometry.wallHeight / 300,
    braceForce,
    standsAlone:
      solution.stable ||
      model.frame.solve(dead, { secondOrder: true, plastic: true }).stable,
    windForce: Math.abs(model.frame.totalLoad(wind)[axis]),
  };
}
