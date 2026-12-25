// ============================================================================
// Rain gutter along one eave. Two checks side by side:
//  · EN 12056-3 capacity of a level half-round eaves gutter,
//    Q = 0.9 · FL · 2.78e-5 · A^1.25, and of the downpipe (Wyly-Eaton, f = 0.33).
//  · The water surface along the gutter, solved from the outlet upwards with the
//    momentum equation for steady flow that grows along the way (Manning
//    friction). This is what leaves in the outlet and a slope change.
// The formulas are taken from HR Wallingford report SR 620, the guide to
// EN 12056-3. DS 432 sets which rain to size for and is not included here.
// ============================================================================

const G = 9.81;
const MANNING = 0.011;

export interface GutterSize {
  label: string;
  /** Inside radius [m]. */
  radius: number;
  /** Inside diameter of outlet and downpipe [m]. */
  pipe: number;
}

export const GUTTERS: Record<"small" | "medium" | "large", GutterSize> = {
  small: { label: "110 mm, rør 75", radius: 0.053, pipe: 0.072 },
  medium: { label: "125 mm, rør 90", radius: 0.0605, pipe: 0.087 },
  large: { label: "150 mm, rør 110", radius: 0.073, pipe: 0.107 },
};

/** Area, wetted perimeter, surface width and first moment of a half-round section. */
function section(h: number, R: number) {
  const d = Math.min(Math.max(h, 1e-5), R);
  const a = 2 * Math.acos(1 - d / R);
  const A = ((R * R) / 2) * (a - Math.sin(a));
  return {
    A,
    P: R * a,
    B: 2 * Math.sqrt(Math.max(2 * R * d - d * d, 0)),
    F: (2 * R ** 3 * Math.sin(a / 2) ** 3) / 3 - (R - d) * A,
  };
}

/** Depth at which a flow [m³/s] is critical [m]. */
function criticalDepth(Q: number, R: number): number {
  let a = 1e-4;
  let b = R;
  for (let k = 0; k < 40; k++) {
    const m = (a + b) / 2;
    const { A, B } = section(m, R);
    if ((Q * Q * B) / (G * A ** 3) > 1) a = m;
    else b = m;
  }
  return b;
}

/** Head over an outlet of effective diameter D [m] for a flow [m³/s] (EN 12056-3 table 7). */
export function outletHead(Q: number, D: number): number {
  const q = Q * 1000;
  const d = D * 1000;
  const weir = ((q * 7500) / d) ** (2 / 3);
  return (weir > d / 2 ? ((q * 15000) / d ** 2) ** 2 : weir) / 1000;
}

export interface GutterSetup {
  size: GutterSize;
  /** Gutter length to the outlet [m]. */
  length: number;
  /** Fall towards the outlet [mm/m]. */
  slope: number;
  /** Share of the outlet blocked by leaves (0–1). */
  leaves: number;
}

/**
 * Water depth from the outlet to the far end [m], for a flow [m³/s] at the
 * outlet. Null when the gutter runs over.
 */
export function waterSurface(Q: number, s: GutterSetup, steps = 120): number[] | null {
  const R = s.size.radius;
  const open = s.size.pipe * Math.sqrt(1 - s.leaves);
  if (Q < 1e-9) return new Array(steps + 1).fill(0);
  let h = Math.max(criticalDepth(Q, R), outletHead(Q, open));
  if (h >= R) return null;
  const out = [h];
  const dx = s.length / steps;
  const fall = s.slope / 1000;
  let q1 = Q;
  for (let i = 0; i < steps; i++) {
    const q2 = Q * (1 - (i + 1) / steps);
    const one = section(h, R);
    const push = (q1 * q1) / (G * one.A) + one.F;
    const drag1 = ((MANNING * q1) / one.A) ** 2 * (one.P / one.A) ** (4 / 3);
    const f = (y: number) => {
      const two = section(y, R);
      const drag2 = ((MANNING * q2) / two.A) ** 2 * (two.P / two.A) ** (4 / 3);
      const mean = (one.A + two.A) / 2;
      return (
        (q2 * q2) / (G * two.A) +
        two.F -
        (push - mean * fall * dx + ((drag1 + drag2) / 2) * mean * dx)
      );
    };
    let a = q2 > 1e-9 ? criticalDepth(q2, R) : 1e-5;
    let b = R;
    if (f(b) < 0) return null;
    if (f(a) > 0) h = a;
    else {
      for (let k = 0; k < 36; k++) {
        const m = (a + b) / 2;
        if (f(m) < 0) a = m;
        else b = m;
      }
      h = b;
    }
    out.push(h);
    q1 = q2;
  }
  return out;
}

/** Largest flow the water-surface model can carry [m³/s]. */
export function modelCapacity(s: GutterSetup): number {
  let a = 0;
  let b = 0.02;
  for (let k = 0; k < 18; k++) {
    const m = (a + b) / 2;
    if (waterSurface(m, s, 60)) a = m;
    else b = m;
  }
  return a;
}

/** Design capacity of the gutter by EN 12056-3 with a free outlet [m³/s]. */
export function standardCapacity(s: GutterSetup): number {
  const W = s.size.radius * 1000;
  const area = (Math.PI * W * W) / 2;
  const ratio = (s.length * 1000) / W;
  let FL = 1;
  if (ratio > 50) {
    const over = Math.min(ratio, 200) - 50;
    // Eqs. 6.8–6.11. Between "level" (≤ 3 mm/m) and 4 mm/m the slope is interpolated.
    const level = 1 - (0.2 * over) / 150 - (0.2 * Math.min(Math.max(ratio - 200, 0), 300)) / 300;
    const sloped = 1 + ((0.1 + 0.075 * (Math.max(s.slope, 4) - 4)) * over) / 150;
    const t = Math.min(Math.max(s.slope - 3, 0), 1);
    FL = level + (sloped - level) * t;
  }
  return (0.9 * FL * 2.78e-5 * area ** 1.25) / 1000;
}

/** Capacity of the downpipe, filled to a third [m³/s]. */
export const pipeCapacity = (size: GutterSize) =>
  (2.5e-4 * 0.25 ** -0.167 * (size.pipe * 1000) ** 2.667 * 0.33 ** 1.667) / 1000;

export interface GutterResult {
  /** Flow that reaches the gutter [l/s]. */
  flow: number;
  /** What gutter, outlet and downpipe can take [l/s]. */
  capacity: number;
  limitedBy: "gutter" | "outlet" | "pipe";
  /** Flow that runs over the edge [l/s]. */
  over: number;
  /** Water depth from the outlet to the far end [m]. */
  depths: number[];
  /** Rain at which it starts to run over [mm/h]. */
  rainLimit: number;
}

/** `rain` in mm/h on `area` m² of roof, measured on plan. */
export function gutterTest(rain: number, area: number, s: GutterSetup): GutterResult {
  const flow = (rain / 3600) * area; // mm·m²/s = l/s
  const standard = standardCapacity(s) * 1000;
  const model = modelCapacity(s) * 1000;
  const pipe = pipeCapacity(s.size) * 1000 * (1 - s.leaves);
  const capacity = Math.min(standard, model, pipe);
  const held = Math.min(flow, capacity * 0.999);
  const depths =
    waterSurface(held / 1000, s) ?? new Array(121).fill(s.size.radius);
  return {
    flow,
    capacity,
    limitedBy: capacity === standard ? "gutter" : capacity === pipe ? "pipe" : "outlet",
    over: Math.max(0, flow - capacity),
    depths: flow > capacity ? depths.map((d) => Math.max(d, s.size.radius * 0.96)) : depths,
    rainLimit: (capacity * 3600) / area,
  };
}
