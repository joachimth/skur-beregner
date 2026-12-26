// ============================================================================
// Hip rafters (gratspær) — EN 1995-1-1 §6.2.4, §6.3.2 and §7.2.
//
// A hip rafter runs from the corner of the shed to the end of the ridge. The
// shorter rafters of the long side and of the end lean on it, and they get longer
// towards the ridge, so its load grows from nothing at the corner to the most at
// the ridge. Half of what those rafters carry goes to the hip rafter, half to the
// wall. Per hip rafter that is a quarter of the plan area W × a, where a is how far
// the ridge is pulled in from the gable:
//
//   P = w · W · a / 4                 (triangular along the hip rafter)
//   M = 2 · P · L / (9·√3)            L = its length on plan
//   V = 2 · P / 3                     (at the ridge)
//
// Nothing holds the ridge up from below, so the corner carries all of P, and the
// hip rafter pushes outwards there like a rafter in a three-hinged arch:
//
//   H = 2 · P · L / (3 · rise)
//
// The two wall plates that meet in the corner have to hold that push.
// ============================================================================

import { deriveFrame } from "./geometry";
import {
  GAMMA_M,
  STRENGTH_CLASSES,
  bucklingFactor,
  kdef,
  khBending,
  kmod,
  selfWeightPerMetre,
} from "./timber";
import type { CalcInput, LoadResult, MemberResult } from "./types";

const GAMMA_G = 1.2;
const GAMMA_Q = 1.5;
const KCR = 0.67;

export interface HipRafterResult {
  member: MemberResult;
  /** Pull in the wall plate of the long side and of the gable, design [kN]. */
  pullLong: number;
  pullGable: number;
  notes: string[];
}

export function dimensionHipRafter(
  input: CalcInput,
  loads: LoadResult,
  rafter: MemberResult,
  sections: Array<[number, number]>,
): HipRafterResult | null {
  const g = input.geometry;
  if (g.roofType !== "hip") return null;
  const p = STRENGTH_CLASSES[input.material.strengthClass];
  const sc = input.site.serviceClass;
  const shape = deriveFrame(g);
  const cosP = Math.cos((g.roofPitch * Math.PI) / 180);

  const inset = (g.length - shape.ridgeLength) / 2; // m
  const run = g.width / 2;
  const plan = Math.hypot(run, inset); // m on plan
  const span = shape.hipRafterLength; // m along the hip rafter
  const cosHip = plan / span;
  const area = (g.width * inset) / 4; // m² on plan

  const common =
    selfWeightPerMetre(rafter.width, rafter.height, p.rho_mean) / shape.rafterSpacing;
  const Pg0 = ((loads.deadRoof + common) / cosP) * area; // kN
  const Pq = loads.snow * area; // kN
  const k = kmod(sc, "short");

  let best: MemberResult | null = null;
  let push = 0;
  for (const [b, h] of sections) {
    // The other rafters are cut against its side, so it has to be as deep as they are.
    if (h < rafter.height || b < rafter.width) continue;
    const self = selfWeightPerMetre(b, h, p.rho_mean) * span; // kN, spread evenly
    const P = GAMMA_G * Pg0 + GAMMA_Q * Pq;
    const S = GAMMA_G * self;
    const M = (2 * P * plan) / (9 * Math.sqrt(3)) + (S * plan) / 8; // kNm
    const V = ((2 * P) / 3 + S / 2) * cosHip; // kN
    const H = (2 * P * plan) / (3 * shape.rise) + (S * plan) / (2 * shape.rise); // kN
    const N = H * cosHip + ((P + S) * shape.rise) / span; // kN

    const A = b * h;
    const W = (b * h * h) / 6;
    const bending = (M * 1e6) / W / ((k * khBending(h) * p.fmk) / GAMMA_M);
    const shear = (1.5 * V * 1000) / (KCR * A) / ((k * p.fvk) / GAMMA_M);
    // The shorter rafters hold it sideways, so it can only buckle up or down.
    const kc = bucklingFactor(span * 1000, h, p);
    const combined = bending + (N * 1000) / A / ((kc * k * p.fc0k) / GAMMA_M);
    // A triangular load bends a beam as much as the same load spread evenly.
    const EI = (p.E0mean * b * h ** 3) / 12; // Nmm²
    const sag = (load: number) =>
      (5 * load * 1000 * cosHip * (span * 1000) ** 3) / (384 * EI); // mm
    const wg = sag(Pg0 + self);
    const wq = sag(Pq);
    const deflection = Math.max(
      (wg + wq) / ((span * 1000) / 300),
      (wg * (1 + kdef(sc)) + wq) / ((span * 1000) / 200),
    );

    const worst = Math.max(shear, combined, deflection);
    const result: MemberResult = {
      name: "Gratspær",
      width: b,
      height: h,
      span,
      bendingUtil: bending,
      shearUtil: shear,
      deflectionUtil: deflection,
      combinedUtil: combined,
      NEd: N,
      governing: worst === combined ? "combined" : worst === shear ? "shear" : "deflection",
      MEd: M,
      wEd: (P + S) / span,
      ok: worst <= 1,
    };
    if (result.ok || !best || b * h > best.width * best.height) {
      best = result;
      push = H;
    }
    if (result.ok) break;
  }

  const pullLong = (push * inset) / plan;
  const pullGable = (push * run) / plan;
  return {
    member: best!,
    pullLong,
    pullGable,
    notes: [
      `Valmtag: gratspærene skubber hjørnerne udad. Remmen i langsiden skal kunne holde cirka ${pullLong.toFixed(1)} kN træk og remmen i gavlen cirka ${pullGable.toFixed(1)} kN (dimensionerende), også i samlingen i hjørnet. Samlingen er ikke regnet efter.`,
    ],
  };
}
