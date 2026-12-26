// ============================================================================
// Turns the shed on the form into a 3D frame model: wall plates, posts, rafters,
// tie beams, gable plates, diagonals and the roof's own stiffness, with the
// sections the calculator chose. Used by the snow, tie beam and bracing
// simulations. Axes as in the 3D view: x = width, y = up, z = length [m].
// Cladding is taken to hold the posts, and battens the rafters, sideways.
//
// Joint stiffnesses follow EN 1995-1-1 table 7.1 (Kser). Post shoes are springs
// that yield. Splitting, bolts and nails are not checked here.
// ============================================================================

import type { BracingResult, FaceBracing } from "../bracing";
import { deriveFrame, type ShedFrame } from "../geometry";
import { roofingSelfWeight } from "../loads";
import {
  GAMMA_M,
  STRENGTH_CLASSES,
  khBending,
  kmod,
  selfWeightPerMetre,
  type TimberProps,
} from "../timber";
import type { CalcInput, CalcResult } from "../types";
import { isDuopitch, isMonoplane } from "../types";
import {
  Frame3D,
  type LoadCase,
  type Release,
  type Solution,
  type Vec3,
} from "./frame3d";

/** How stiff the roof surface is in its own plane [kN/m]. */
export type RoofSkin = "battens" | "boards" | "plywood";
export const ROOF_SKIN: Record<RoofSkin, { label: string; stiffness: number }> = {
  battens: { label: "Kun lægter", stiffness: 10 },
  boards: { label: "Brædder på tværs", stiffness: 200 },
  plywood: { label: "Krydsfinerplader", stiffness: 1000 },
};

export interface ShedFrameOptions {
  /** Number of tie beams taken away, from the middle and outwards. */
  removedTies?: number;
  braceLong?: boolean;
  braceGable?: boolean;
  skin?: RoofSkin;
}

export interface ShedModel {
  frame: Frame3D;
  shape: ShedFrame;
  props: TimberProps;
  input: CalcInput;
  result: CalcResult;
  /** Wall plate nodes: [side][station]. Side 0 is x = 0, side 1 is x = width. */
  plate: number[][];
  /** z of each wall plate station. */
  stations: number[];
  /** Ridge nodes (ridged roofs only). */
  ridge: number[];
  /** Nodes along each rafter: [side][frame] = nodes from eave to top. */
  slopes: number[][][];
  /** Hip roofs: the two hip rafters at each end, as nodes from corner to ridge. */
  hips: number[][][];
  /** Hip roofs: plan area [m²] of the end slopes carried by single elements. */
  hipAreas: Array<{ el: number; area: number; side?: number }>;
  /** Tie beam element per rafter pair, or -1 when it is taken away. */
  ties: number[];
  /**
   * Elements of each rafter: [frame][side] = elements from eave to ridge. Two per
   * rafter, but more in the gables, where the gable posts run up to the rafter.
   */
  rafters: number[][][];
  /** Post elements: [side][post]. */
  posts: number[][];
  /** Posts standing in the gables, between the corners: [gable][post]. */
  gablePosts: number[][];
}

const G_ACC = 9.81;
const RHO_AIR = 1.25;

/** Slip stiffness of one bolt or screw between two timbers [kN/m], Kser = ρ^1.5·d/23. */
const kBolt = (rho: number, d: number) => (rho ** 1.5 * d) / 23;
/** Slip stiffness of one nail without predrilling [kN/m], Kser = ρ^1.5·d^0.8/30. */
const kNail = (rho: number, d: number) => (rho ** 1.5 * d ** 0.8) / 30;

/** Post shoe with a hidden flange, two Ø10 dowels and a Ø20 rod. */
const SHOE = { stiffStrong: 12.7, stiffWeak: 3.6, yieldStrong: 0.31, yieldWeak: 0.19 };

/** Which rafter pairs lose their tie beam first: the middle one, then outwards. */
export function tieRemovalOrder(count: number): number[] {
  const mid = (count - 1) / 2;
  return Array.from({ length: count }, (_, a) => a).sort(
    (a, b) => Math.abs(a - mid) - Math.abs(b - mid) || a - b,
  );
}

export function buildShedFrame(
  input: CalcInput,
  result: CalcResult,
  brc: BracingResult,
  opt: ShedFrameOptions = {},
): ShedModel {
  const g = input.geometry;
  const shape = deriveFrame(g);
  const props = STRENGTH_CLASSES[input.material.strengthClass];
  const E = props.E0mean * 1000; // kN/m²
  const rho = props.rho_mean;
  const f = new Frame3D();
  const mono = isMonoplane(g.roofType);
  const m = result.members;
  const mm = (v: number) => v / 1000;
  const wallTop = (side: number) =>
    mono && side === 0 ? shape.ridgeHeight : g.wallHeight;
  const X = [0, g.width];

  // ---- Wall plates, with a node at every rafter and post ----
  const stations = [...new Set([...shape.rafterXs, ...shape.postXs])].sort(
    (a, b) => a - b,
  );
  const plate = X.map((x, side) =>
    stations.map((z) => f.node([x, wallTop(side), z])),
  );
  for (const side of [0, 1])
    for (let a = 1; a < stations.length; a++)
      f.beam(
        plate[side][a - 1],
        plate[side][a],
        mm(m.wallPlate.width),
        mm(m.wallPlate.height),
        E,
        "rem",
        { up: [0, 1, 0], pDelta: "none" },
      );
  const plateAt = (side: number, z: number) => plate[side][stations.indexOf(z)];

  // ---- Posts on yielding shoes, hinged to the wall plate ----
  const hinge: Release[] = ["ry", "rz"];
  const post = (
    foot: Vec3,
    top: number,
    up: Vec3,
    group: string,
    releaseEnd: Release[] = hinge,
  ) => {
    const base = f.node(foot);
    const strongIsX = up[0] === 1;
    f.ground.push({
      node: base,
      k: [
        3e4, 3e4, 3e4,
        strongIsX ? SHOE.stiffWeak : SHOE.stiffStrong,
        10,
        strongIsX ? SHOE.stiffStrong : SHOE.stiffWeak,
      ],
      yieldX: strongIsX ? SHOE.yieldWeak : SHOE.yieldStrong,
      yieldZ: strongIsX ? SHOE.yieldStrong : SHOE.yieldWeak,
    });
    const el = f.beam(base, top, mm(m.post.width), mm(m.post.height), E, group, {
      up,
      releaseEnd,
      pDelta: "held",
    });
    return { base, el };
  };
  const feet = X.map((x, side) =>
    shape.postXs.map((z) => post([x, 0, z], plateAt(side, z), [1, 0, 0], "stolpe")),
  );
  const posts = feet.map((row) => row.map((p) => p.el));

  // ---- Rafters ----
  const duo = isDuopitch(g.roofType);
  const hip = g.roofType === "hip";
  const cx = g.width / 2;
  const ridgeZ0 = hip ? (g.length - shape.ridgeLength) / 2 : 0;
  const ridgeZ1 = hip ? ridgeZ0 + shape.ridgeLength : g.length;
  const ridge: number[] = [];
  const mids: number[][] = [];
  const rafters: number[][][] = [];
  const rafterBeam = (a: number, b: number, start: Release[], end: Release[]) =>
    f.beam(a, b, mm(m.rafter.width), mm(m.rafter.height), E, "spaer", {
      up: [0, 1, 0],
      releaseStart: start,
      releaseEnd: end,
      pDelta: "strong",
    });
  // Where the gable posts meet the gable rafters.
  const bays = brc.gable.bays;
  const innerXs = Array.from({ length: bays - 1 }, (_, a) => (g.width * (a + 1)) / bays);
  const onRafter = new Map<string, number>();
  const key = (x: number, z: number) => `${x.toFixed(3)}/${z.toFixed(3)}`;
  /** One rafter from `a` to `b`, with nodes at mid-length and at any gable posts. */
  const rafter = (a: number, b: number, z: number, start: Release[], end: Release[]) => {
    const p = f.nodes[a];
    const q = f.nodes[b];
    const cuts = [0.5];
    if (!hip && (z === 0 || z === g.length))
      for (const x of innerXs) {
        const t = (x - p[0]) / (q[0] - p[0]);
        if (t < 0.001 || t > 1.001) continue;
        if (t > 0.999) onRafter.set(key(x, z), b);
        else if (!cuts.some((c) => Math.abs(c - t) < 0.001)) cuts.push(t);
      }
    const els: number[] = [];
    const nodes = [a];
    let last = a;
    let mid = a;
    for (const t of [...cuts.sort((c, d) => c - d), 1]) {
      const at: Vec3 = [0, 1, 2].map((d) => p[d] + (q[d] - p[d]) * t) as Vec3;
      const next = t === 1 ? b : f.node(at);
      if (t < 1) onRafter.set(key(at[0], z), next);
      if (t === 0.5) mid = next;
      els.push(rafterBeam(last, next, last === a ? start : [], t === 1 ? end : []));
      nodes.push(next);
      last = next;
    }
    return { els, mid, nodes };
  };
  const slopes: number[][][] = duo ? [[], []] : [[]];
  const hips: number[][][] = [];
  const hipAreas: ShedModel["hipAreas"] = [];

  // Hip rafters from the corners to the ends of the ridge, with a node wherever a
  // shorter rafter from the long wall or the gable meets them.
  const hipNode = new Map<string, number>();
  const hipKey = (end: number, side: number, t: number) => `${end}/${side}/${t.toFixed(4)}`;
  const grat = m.hipRafter ?? m.rafter;
  if (hip) {
    const ridgeEnds = [ridgeZ0, ridgeZ1].map((z) => f.node([cx, shape.ridgeHeight, z]));
    const share = (z: number, end: number) => (end ? g.length - z : z) / ridgeZ0;
    [0, 1].forEach((end) => {
      const lines = [0, 1].map((side) => {
        const ts = [
          ...shape.rafterXs.map((z) => share(z, end)),
          ...innerXs.map((x) => (side ? g.width - x : x) / cx),
        ]
          .filter((t) => t > 0.001 && t < 0.999)
          .sort((a, b) => a - b)
          .filter((t, a, all) => a === 0 || t - all[a - 1] > 1e-4);
        // Without shorter rafters the roof surface still needs a node to hold on to.
        if (!ts.length) ts.push(0.5);
        const nodes = [plateAt(side, end ? g.length : 0)];
        hipNode.set(hipKey(end, side, 1), ridgeEnds[end]);
        for (const t of ts) {
          const x = side ? g.width - t * cx : t * cx;
          const z = end ? g.length - t * ridgeZ0 : t * ridgeZ0;
          const n = f.node([x, g.wallHeight + t * shape.rise, z]);
          hipNode.set(hipKey(end, side, t), n);
          nodes.push(n);
        }
        nodes.push(ridgeEnds[end]);
        for (let a = 1; a < nodes.length; a++) {
          const el = f.beam(
            nodes[a - 1],
            nodes[a],
            mm(grat.width),
            mm(grat.height),
            E,
            "gratspaer",
            {
              up: [0, 1, 0],
              releaseStart: a === 1 ? ["ry"] : [],
              releaseEnd: a === nodes.length - 1 ? ["ry"] : [],
              pDelta: "strong",
            },
          );
          // The end slope rests half on its two hip rafters, half on the gable plate.
          const part = Math.abs(f.nodes[nodes[a]][0] - f.nodes[nodes[a - 1]][0]) / cx;
          hipAreas.push({ el, side, area: ((g.width * ridgeZ0) / 2 / 4) * part });
        }
        return nodes;
      });
      hips.push(lines);
    });
    const on = shape.rafterXs.filter((z) => z > ridgeZ0 + 0.001 && z < ridgeZ1 - 0.001);
    ridge.push(
      ridgeEnds[0],
      ...on.map((z) => f.node([cx, shape.ridgeHeight, z])),
      ridgeEnds[1],
    );
    for (let a = 1; a < ridge.length; a++) {
      const L = f.nodes[ridge[a]][2] - f.nodes[ridge[a - 1]][2];
      f.bar(
        ridge[a - 1],
        ridge[a],
        (E * mm(m.rafter.width) * mm(m.rafter.height)) / L,
        "kip",
        mm(m.rafter.width),
        mm(m.rafter.height),
      );
    }
  }
  /** Top node of the rafter at `z` on one side of a hip roof. */
  const hipTop = (z: number, side: number): number => {
    const end = z < ridgeZ0 + 0.001 ? 0 : z > ridgeZ1 - 0.001 ? 1 : -1;
    if (end >= 0) {
      const t = Math.min(1, (end ? g.length - z : z) / ridgeZ0);
      if (t < 0.001) return plateAt(side, z);
      const n = hipNode.get(hipKey(end, side, t > 0.999 ? 1 : t));
      if (n !== undefined) return n;
    }
    return ridge.reduce((a, b) =>
      Math.abs(f.nodes[b][2] - z) < Math.abs(f.nodes[a][2] - z) ? b : a,
    );
  };

  for (const z of shape.rafterXs) {
    if (duo) {
      if (!hip) ridge.push(f.node([cx, shape.ridgeHeight, z]));
      const tops = [0, 1].map((side) => (hip ? hipTop(z, side) : ridge[ridge.length - 1]));
      const pair: number[][] = [];
      const pairMid: number[] = [];
      for (const side of [0, 1]) {
        const eave = plateAt(side, z);
        if (tops[side] === eave) {
          // The corner of a hip roof: the hip rafter stands here instead.
          pairMid.push(eave);
          pair.push([]);
          slopes[side].push([eave, eave]);
          continue;
        }
        const one = rafter(eave, tops[side], z, ["ry"], ["ry"]);
        pairMid.push(one.mid);
        pair.push(one.els);
        slopes[side].push(one.nodes);
      }
      mids.push(pairMid);
      rafters.push(pair);
    } else {
      const one = rafter(plateAt(0, z), plateAt(1, z), z, ["ry"], ["ry"]);
      mids.push([one.mid]);
      rafters.push([one.els]);
      slopes[0].push(one.nodes);
    }
  }

  // The strips by the corners have no rafter of their own: their load goes to the
  // hip rafters, so that the whole roof is carried.
  if (hip) {
    const trib = rafterTributary(shape);
    const onRafters = rafters.reduce(
      (sum, pair, a) =>
        sum +
        pair.flat().reduce((p, el) => {
          const e = f.elements[el];
          return p + trib[a] * Math.abs(f.nodes[e.i][0] - f.nodes[e.j][0]);
        }, 0),
      0,
    );
    const missing = g.width * g.length - g.width * ridgeZ0 - onRafters;
    const total = hipAreas.reduce((sum, h) => sum + h.area, 0);
    if (missing > 0) for (const h of hipAreas) h.area += (missing * h.area) / total;
  }

  // ---- Tie beams ----
  const ties: number[] = shape.rafterXs.map(() => -1);
  if (result.thrust) {
    const t = result.thrust;
    const gone = new Set(
      tieRemovalOrder(ties.length).slice(0, Math.max(0, opt.removedTies ?? 0)),
    );
    const kJoint = (t.nailsPerJoint * kNail(rho, 3.1)) / 2; // both ends in series
    shape.rafterXs.forEach((z, a) => {
      if (gone.has(a)) return;
      ties[a] = f.beam(
        plateAt(0, z),
        plateAt(1, z),
        mm(t.width),
        mm(t.height),
        E,
        "bindbjaelke",
        {
          up: [0, 1, 0],
          releaseStart: hinge,
          releaseEnd: hinge,
          pDelta: "none",
          jointStiffness: kJoint,
        },
      );
    });
  }

  // ---- Gables: a plate at wall height, posts between the braced bays ----
  const gablePosts: number[][] = [];
  const diagonal = (a: number, b: number, face: FaceBracing) => {
    const s = face.section;
    const L = Math.hypot(...[0, 1, 2].map((d) => f.nodes[a][d] - f.nodes[b][d]));
    const area = "d" in s ? (Math.PI * s.d ** 2) / 4 / 1e6 : (s.b * s.h) / 1e6;
    const EA = area * ("d" in s ? 210e6 : E);
    const joint = 2 * kBolt(rho, 12); // two M12 at each end
    const k = 1 / (L / EA + 2 / joint);
    f.bar(a, b, k, "stiver", "d" in s ? mm(s.d) : mm(s.b), "d" in s ? mm(s.d) : mm(s.h));
  };
  [0, g.length].forEach((z) => {
    const line: number[] = [];
    const foot: number[] = [];
    const inner: number[] = [];
    for (let a = 0; a <= bays; a++) {
      const x = (g.width * a) / bays;
      if (a === 0 || a === bays) {
        const side = a === 0 ? 0 : 1;
        foot.push(feet[side][z === 0 ? 0 : shape.postXs.length - 1].base);
        // The high side of a mono roof carries the gable plate part-way up.
        line.push(
          mono && side === 0
            ? f.node([x, g.wallHeight, z])
            : plateAt(side, z),
        );
      } else {
        const top = f.node([x, g.wallHeight, z]);
        // The post runs on past the gable plate to the rafter above it, which is
        // what holds its top against wind on the gable.
        const p = post([x, 0, z], top, [0, 0, 1], "gavlstolpe", []);
        const t = Math.min(x, g.width - x) / cx;
        const above = hip
          ? hipNode.get(hipKey(z === 0 ? 0 : 1, x > cx + 0.001 ? 1 : 0, t > 0.999 ? 1 : t))
          : onRafter.get(key(x, z));
        if (above !== undefined)
          f.beam(
            top,
            above,
            mm(hip ? m.rafter.width : m.post.width),
            mm(hip ? m.rafter.height : m.post.height),
            E,
            hip ? "spaer" : "gavlstolpe",
            {
              up: hip ? [0, 1, 0] : [0, 0, 1],
              releaseStart: hip ? ["ry"] : [],
              releaseEnd: hinge,
              pDelta: hip ? "strong" : "held",
            },
          );
        line.push(top);
        foot.push(p.base);
        inner.push(p.el);
      }
    }
    if (mono) {
      // Tie that extra node to the high corner post: foot below, wall plate above.
      for (const [a, b] of [
        [foot[0], line[0]],
        [line[0], plateAt(0, z)],
      ])
        f.beam(a, b, mm(m.post.width), mm(m.post.height), E, "stolpe", {
          up: [1, 0, 0],
          releaseEnd: b === line[0] ? [] : hinge,
          pDelta: "held",
        });
    }
    for (let a = 1; a <= bays; a++) {
      const el = f.beam(
        line[a - 1],
        line[a],
        mm(m.wallPlate.width),
        mm(m.wallPlate.height),
        E,
        "gavlrem",
        {
          up: [0, 1, 0],
          releaseStart: hinge,
          releaseEnd: hinge,
          pDelta: "none",
        },
      );
      if (hip) hipAreas.push({ el, area: (g.width * ridgeZ0) / 2 / 2 / bays });
    }
    if (opt.braceGable ?? true)
      for (let a = 1; a <= bays; a++) {
        const mirror = a > bays / 2;
        diagonal(
          foot[mirror ? a : a - 1],
          line[mirror ? a - 1 : a],
          brc.gable,
        );
      }
    gablePosts.push(inner);
  });

  // ---- Long walls: diagonals in the first bays, as the drawing shows ----
  if (opt.braceLong ?? true)
    for (const side of [0, 1])
      for (let a = 0; a < brc.long.bays; a++)
        diagonal(
          feet[side][a].base,
          plateAt(side, shape.postXs[a + 1]),
          brc.long,
        );

  // ---- Battens along the roof and the roof surface as a stiff skin ----
  const skin = ROOF_SKIN[opt.skin ?? "plywood"].stiffness;
  const battenEA = E * mm(m.batten.width) * mm(m.batten.height);
  const link = (a: number, b: number, k: (L: number) => number, group: string) => {
    if (a === b) return;
    const L = Math.hypot(...[0, 1, 2].map((d) => f.nodes[a][d] - f.nodes[b][d]));
    if (L > 0.05) f.bar(a, b, k(L), group);
  };
  for (let a = 1; a < shape.rafterXs.length; a++) {
    const z0 = shape.rafterXs[a - 1];
    const z1 = shape.rafterXs[a];
    // On a short hip roof there may be no rafter between the hip rafters: there the
    // battens and the roof surface run from one hip rafter to the other.
    const hipToHip = hip && shape.rafterXs.length === 2;
    const lines = duo
      ? [0, 1].map((side) =>
          hipToHip
            ? hips.map((end) => {
                const line = end[side];
                return [line[0], line[Math.floor(line.length / 2)], last(line)];
              })
            : [
                [plateAt(side, z0), mids[a - 1][side], last(slopes[side][a - 1])],
                [plateAt(side, z1), mids[a][side], last(slopes[side][a])],
              ],
        )
      : [
          [
            [plateAt(0, z0), mids[a - 1][0], plateAt(1, z0)],
            [plateAt(0, z1), mids[a][0], plateAt(1, z1)],
          ],
        ];
    for (const [p, q] of lines) {
      link(p[1], q[1], (L) => (2 * battenEA) / L, "laegte");
      if (duo) link(p[2], q[2], (L) => (2 * battenEA) / L, "laegte");
      for (let c = 0; c < 2; c++) {
        const wide = z1 - z0;
        const tall = Math.hypot(
          ...[0, 1, 2].map((d) => f.nodes[p[c]][d] - f.nodes[p[c + 1]][d]),
        );
        if (tall < 0.05) continue;
        const k = (skin * (wide ** 2 + tall ** 2)) / (2 * wide * tall);
        link(p[c], q[c + 1], () => k, "skive");
        link(q[c], p[c + 1], () => k, "skive");
      }
    }
  }

  return {
    frame: f,
    shape,
    props,
    input,
    result,
    plate,
    stations,
    ridge,
    slopes,
    hips,
    hipAreas,
    ties,
    rafters,
    posts,
    gablePosts,
  };
}

const last = (a: number[]) => a[a.length - 1];

/** Roof length each rafter pair carries [m]. */
function rafterTributary(shape: ShedFrame): number[] {
  const z = shape.rafterXs;
  return z.map(
    (_, a) =>
      ((z[a + 1] ?? z[a]) - (z[a - 1] ?? z[a])) / 2,
  );
}

/** A vertical load on plan [kN/m²] on one roof slope (0, 1), or on both. */
export function addRoofLoad(
  model: ShedModel,
  load: LoadCase,
  perPlan: number,
  side?: number,
): void {
  const trib = rafterTributary(model.shape);
  model.rafters.forEach((pair, a) =>
    pair.forEach((els, s) => {
      if (side !== undefined && pair.length > 1 && s !== side) return;
      for (const el of els) {
        const e = model.frame.elements[el];
        const plan = Math.abs(model.frame.nodes[e.i][0] - model.frame.nodes[e.j][0]);
        load.line[el][1] -= (perPlan * trib[a] * plan) / e.L;
      }
    }),
  );
  for (const h of model.hipAreas) {
    const share = side === undefined ? 1 : h.side === undefined ? 0.5 : h.side === side ? 1 : 0;
    load.line[h.el][1] -= (share * perPlan * h.area) / model.frame.elements[h.el].L;
  }
}

/** Weight of the timber and the roofing. */
export function deadLoad(model: ShedModel): LoadCase {
  const { frame, props, input } = model;
  const load = frame.emptyLoad();
  const cosP = Math.cos((input.geometry.roofPitch * Math.PI) / 180);
  addRoofLoad(model, load, roofingSelfWeight(input.material.roofing) / cosP);
  frame.elements.forEach((e, a) => {
    if (e.b > 0.02 && e.h > 0.02)
      load.line[a][1] -= selfWeightPerMetre(e.b * 1000, e.h * 1000, props.rho_mean);
  });
  return load;
}

/** Wind with gust speed `v` [m/s] on a long side ("x") or on a gable ("z"). */
export function windLoad(model: ShedModel, v: number, dir: "x" | "z"): LoadCase {
  const { frame, shape, input } = model;
  const g = input.geometry;
  const q = (0.5 * RHO_AIR * v * v) / 1000; // kN/m²
  const load = frame.emptyLoad();
  if (dir === "x") {
    [0.8, 0.5].forEach((cp, side) => {
      shape.postXs.forEach((z, a) => {
        const next = shape.postXs[a + 1] ?? z;
        const prev = shape.postXs[a - 1] ?? z;
        load.line[model.posts[side][a]][0] += (q * cp * (next - prev)) / 2;
      });
    });
    // The roof slopes push sideways too: suction on both, stronger to leeward.
    if (model.ridge.length) {
      const trib = rafterTributary(shape);
      model.rafters.forEach((pair, a) =>
        pair.forEach((els, side) => {
          const cp = side === 0 ? 0.3 : 0.4;
          for (const el of els) {
            const e = frame.elements[el];
            const rise = Math.abs(frame.nodes[e.i][1] - frame.nodes[e.j][1]);
            const plan = Math.abs(frame.nodes[e.i][0] - frame.nodes[e.j][0]);
            load.line[el][0] += (q * cp * trib[a] * rise) / e.L;
            load.line[el][1] += ((side === 0 ? -1 : 1) * q * cp * trib[a] * plan) / e.L;
          }
        }),
      );
    }
  } else {
    [0.8, 0.5].forEach((cp, gable) => {
      const inner = model.gablePosts[gable];
      const bay = g.width / (inner.length + 1);
      const corner = gable === 0 ? 0 : shape.postXs.length - 1;
      for (const el of [model.posts[0][corner], model.posts[1][corner]])
        load.line[el][2] += (q * cp * bay) / 2;
      for (const el of inner) load.line[el][2] += q * cp * bay;
      // The triangle above the wall sits on the first and last rafters.
      if (g.roofType !== "hip") {
        const area = (g.width * shape.rise) / 2;
        const els = model.rafters[gable === 0 ? 0 : model.rafters.length - 1].flat();
        const total = els.reduce((sum, el) => sum + frame.elements[el].L, 0);
        for (const el of els) load.line[el][2] += (q * cp * area) / total;
      }
    });
  }
  return load;
}

/** Add `b × factor` to `a`. */
export function combine(
  model: ShedModel,
  parts: Array<[LoadCase, number]>,
): LoadCase {
  const out = model.frame.emptyLoad();
  for (const [part, k] of parts) {
    for (let a = 0; a < out.nodal.length; a++) out.nodal[a] += k * part.nodal[a];
    part.line.forEach((q, a) => {
      for (let d = 0; d < 3; d++) out.line[a][d] += k * q[d];
    });
  }
  return out;
}

/** Highest share of its bending + axial strength an element uses (ULS). */
export function elementUse(
  model: ShedModel,
  s: Solution,
  load: LoadCase,
  a: number,
  duration: "short" | "instant",
): number {
  const e = model.frame.elements[a];
  const p = model.props;
  const k = kmod(model.input.site.serviceClass, duration) / GAMMA_M;
  const b = e.b * 1000;
  const h = e.h * 1000;
  let bend = 0;
  for (const t of [0, 0.25, 0.5, 0.75, 1]) {
    const [my, mz] = model.frame.moment(s, load, a, t);
    const strong = (Math.abs(my) * 1e6) / ((b * h * h) / 6) / (khBending(h) * p.fmk * k);
    const weak = (Math.abs(mz) * 1e6) / ((h * b * b) / 6) / (khBending(b) * p.fmk * k);
    // EN 1995-1-1 (6.11)/(6.12): the smaller of the two counts 70 %.
    bend = Math.max(bend, Math.max(strong + 0.7 * weak, 0.7 * strong + weak));
  }
  const N = s.N[a];
  const axial = (Math.abs(N) * 1000) / (b * h) / ((N < 0 ? p.fc0k : p.ft0k) * k);
  return bend + axial;
}

/** Weight of snow [kN/m³] at different ages. */
export const SNOW_KINDS = {
  fresh: { label: "Nysne", weight: 100 * G_ACC / 1000 },
  settled: { label: "Sammensunken sne", weight: 200 * G_ACC / 1000 },
  wet: { label: "Våd sne", weight: 400 * G_ACC / 1000 },
} as const;
export type SnowKind = keyof typeof SNOW_KINDS;
