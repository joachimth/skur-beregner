// ============================================================================
// Posts (stolper) — EN 1995-1-1 §6.2.3, §6.2.4 and §6.3.2.
//
// A post is bent by wind on the wall and carries the roof at the same time. The
// roof load is largest with snow; in a storm the wind can turn it into a pull.
// On a monopitch roof the posts on the high side are taller than the wall height
// on the form, and all posts get the section that the tallest needs.
//
// Cladding or noggings are taken to hold the posts sideways, in the plane of the
// wall, at least every 1.2 m.
// ============================================================================

import { checkBeam } from "./beam";
import { deriveFrame } from "./geometry";
import {
  GAMMA_M,
  STRENGTH_CLASSES,
  bucklingFactor,
  khBending,
  kmod,
  selfWeightPerMetre,
} from "./timber";
import type { CalcInput, LoadResult, MemberResult } from "./types";
import { isMonoplane } from "./types";

const GAMMA_G = 1.2;
const GAMMA_G_INF = 0.9; // favourable permanent action when wind lifts the roof
const GAMMA_Q = 1.5;
/** Share of the accompanying action, snow or wind (ψ0). */
const PSI0 = 0.3;
/** EN 1995-1-1 §6.1.6: the smaller of two bending stresses counts 70 %. */
const KM = 0.7;
/** Largest distance between the points that hold a post sideways [m]. */
export const SIDE_SUPPORT = 1.2;

/** Height of the tallest post [m]. */
export function tallestPost(input: CalcInput): number {
  const g = input.geometry;
  return isMonoplane(g.roofType) ? deriveFrame(g).ridgeHeight : g.wallHeight;
}

export interface PostForces {
  /** Bending from wind [kNm], characteristic. */
  Mw: number;
  /** Compression from own weight and roofing, and from snow [kN], characteristic. */
  Ng: number;
  Ns: number;
  /** Pull from wind lifting the roof [kN], characteristic. */
  Nw: number;
}

/** Highest use of bending and axial strength together, over all load combinations. */
export function postUse(
  input: CalcInput,
  f: PostForces,
  height: number,
  b: number,
  h: number,
): number {
  const p = STRENGTH_CLASSES[input.material.strengthClass];
  const sc = input.site.serviceClass;
  const A = b * h; // mm²
  const W = (b * h * h) / 6; // mm³
  const kcStrong = bucklingFactor(height * 1000, h, p);
  const kcWeak = bucklingFactor(Math.min(height, SIDE_SUPPORT) * 1000, b, p);

  const use = (M: number, N: number, k: number) => {
    const bend = (M * 1e6) / W / ((k * khBending(h) * p.fmk) / GAMMA_M);
    if (N < 0) return bend + (-N * 1000) / A / ((k * p.ft0k) / GAMMA_M);
    const push = (N * 1000) / A / ((k * p.fc0k) / GAMMA_M);
    return Math.max(push / kcStrong + bend, push / kcWeak + KM * bend);
  };
  const { Mw, Ng, Ns, Nw } = f;
  const short = kmod(sc, "short");
  const instant = kmod(sc, "instant");
  return Math.max(
    use(0, GAMMA_G * Ng + GAMMA_Q * Ns, short),
    use(GAMMA_Q * PSI0 * Mw, GAMMA_G * Ng + GAMMA_Q * Ns, instant),
    use(GAMMA_Q * Mw, GAMMA_G * Ng + GAMMA_Q * PSI0 * Ns, instant),
    use(GAMMA_Q * Mw, GAMMA_G_INF * Ng - GAMMA_Q * Nw, instant),
  );
}

export function dimensionPost(
  input: CalcInput,
  loads: LoadResult,
  wallPlate: MemberResult,
  sections: Array<[number, number]>,
): MemberResult {
  const g = input.geometry;
  const p = STRENGTH_CLASSES[input.material.strengthClass];
  const height = tallestPost(input);
  // The posts are spread evenly, so they can stand further apart than asked for.
  const { postCount } = deriveFrame(g);
  const spacing = Math.max(g.postSpacing, g.length / (postCount - 1));
  // Each long wall carries half of the roof.
  const roof = (g.width / 2) * spacing; // m² on plan
  const cosP = Math.cos((g.roofPitch * Math.PI) / 180);
  const wind = loads.peakVelocityPressure * 0.8 * spacing; // kN/m
  const plate = selfWeightPerMetre(wallPlate.width, wallPlate.height, p.rho_mean) * spacing;

  let best: MemberResult | null = null;
  for (const [b, h] of sections) {
    const forces: PostForces = {
      Mw: (wind * height * height) / 8,
      Ng:
        (loads.deadRoof / cosP) * roof +
        plate +
        selfWeightPerMetre(b, h, p.rho_mean) * height,
      Ns: loads.snow * roof,
      Nw: Math.abs(Math.min(0, loads.windRoofSuction)) * roof,
    };
    // Wind alone, for shear and sway between floor and wall plate.
    const chk = checkBeam(
      { gk: 0, qk: wind, duration: "instant", psi2: 0 },
      { span: height, b, h },
      p,
      input.site.serviceClass,
    );
    const combined = postUse(input, forces, height, b, h);
    const worst = Math.max(combined, chk.shearUtil, chk.deflectionUtil);
    const result: MemberResult = {
      name: "Stolpe",
      width: b,
      height: h,
      span: height,
      bendingUtil: chk.bendingUtil,
      shearUtil: chk.shearUtil,
      deflectionUtil: chk.deflectionUtil,
      combinedUtil: combined,
      NEd: GAMMA_G * forces.Ng + GAMMA_Q * forces.Ns,
      governing:
        worst === combined ? "combined" : worst === chk.shearUtil ? "shear" : "deflection",
      MEd: chk.MEd,
      wEd: chk.wEd,
      ok: worst <= 1,
    };
    if (result.ok) return result;
    if (!best || b * h > best.width * best.height) best = result;
  }
  return best!;
}
