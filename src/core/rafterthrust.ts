// ============================================================================
// Spærfodstryk og bindbjælke (rafter thrust + tie beam).
//
// A pair of rafters leaning on each other at the ridge is a three-hinged arch:
// under vertical load the feet push outwards. Without a tie at eave level (or a
// load-bearing ridge beam) that thrust bends the wall plates and posts outwards
// and the ridge sinks. This module sizes the tie beam and its nailed joint.
//
//   H = w·L² / (8·f)   per metre of building length
//     w = vertical load on plan [kN/m²], L = full span [m], f = rise [m]
//
// Net wind uplift reverses the thrust, so the tie is also checked for
// compression with buckling. Monopitch/flat roofs have no thrust.
// ============================================================================

import {
  GAMMA_M,
  STD_HEIGHTS,
  STD_WIDTHS,
  STRENGTH_CLASSES,
  bucklingFactor,
  khBending,
  kmod,
  selfWeightPerMetre,
  type TimberProps,
} from "./timber";
import type { CalcInput, LoadResult, MemberResult, ThrustResult } from "./types";
import { isDuopitch } from "./types";

const GAMMA_G = 1.2;
const GAMMA_G_INF = 0.9; // favourable permanent action when wind lifts the roof
const GAMMA_Q = 1.5;

/** Nail assumed in the rafter/tie joint: 3.1 × 90 mm, timber to timber. */
const NAIL_D = 3.1; // mm
const NAIL_FU = 600; // N/mm²
/** More nails than this do not fit an ordinary rafter/tie overlap. */
export const MAX_NAILS_PER_JOINT = 12;

/**
 * Design shear capacity of one 3.1 mm nail in single shear [kN], EN 1995-1-1
 * §8.2.2 mode (f), which governs for members of 45 mm and up.
 */
export function nailCapacity(props: TimberProps, kmodVal: number): number {
  const fh = 0.082 * props.rho_k * Math.pow(NAIL_D, -0.3); // N/mm²
  const My = 0.3 * NAIL_FU * Math.pow(NAIL_D, 2.6); // Nmm
  const Rk = 1.15 * Math.sqrt(2 * My * fh * NAIL_D); // N
  return (kmodVal * Rk) / GAMMA_M / 1000;
}

/** Tie sections, smallest area first. Below 45×95 is impractical to nail. */
function tieSections(): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const b of STD_WIDTHS)
    for (const h of STD_HEIGHTS) if (h >= 95) out.push([b, h]);
  return out.sort((x, y) => x[0] * x[1] - y[0] * y[1]);
}

export function dimensionRafterThrust(
  input: CalcInput,
  loads: LoadResult,
  rafter: MemberResult,
): ThrustResult | null {
  const g = input.geometry;
  if (!isDuopitch(g.roofType)) return null;

  const props = STRENGTH_CLASSES[input.material.strengthClass];
  const sc = input.site.serviceClass;
  const pitch = (g.roofPitch * Math.PI) / 180;
  const cosP = Math.cos(pitch);
  const L = g.width;
  const rise = (L / 2) * Math.tan(pitch);

  // Vertical load on plan [kN/m²], incl. the rafters themselves.
  const rafterSelf =
    selfWeightPerMetre(rafter.width, rafter.height, props.rho_mean) /
    g.rafterSpacing;
  const dead = (loads.deadRoof + rafterSelf) / cosP;
  const snow = loads.snow;
  const uplift = Math.abs(Math.min(0, loads.windRoofSuction));

  // Thrust in one rafter pair per kN/m² of vertical load.
  const perLoad = ((L * L) / (8 * rise)) * g.rafterSpacing;
  const thrustChar = perLoad * (dead + snow);
  const thrustDesign = perLoad * (GAMMA_G * dead + GAMMA_Q * snow);
  const compressionDesign = Math.max(
    0,
    perLoad * (GAMMA_Q * uplift - GAMMA_G_INF * dead),
  );

  const kSnow = kmod(sc, "short");
  const kWind = kmod(sc, "instant");

  let chosen = { width: 0, height: 0, utilisation: Infinity };
  for (const [b, h] of tieSections()) {
    const A = b * h;
    const W = (b * h * h) / 6;
    const M = (GAMMA_G * selfWeightPerMetre(b, h, props.rho_mean) * L * L) / 8;
    // Bending from self-weight acts together with the axial force.
    const sigmaM = (M * 1e6) / W;
    const bend = (k: number) => sigmaM / ((k * khBending(h) * props.fmk) / GAMMA_M);
    const tension =
      (thrustDesign * 1000) / A / ((kSnow * props.ft0k) / GAMMA_M) + bend(kSnow);
    const kc = bucklingFactor(L * 1000, b, props);
    const compression =
      (compressionDesign * 1000) / A / ((kc * kWind * props.fc0k) / GAMMA_M) +
      bend(kWind);
    chosen = { width: b, height: h, utilisation: Math.max(tension, compression) };
    if (chosen.utilisation <= 1) break;
  }

  const nailsPerJoint = Math.max(
    3,
    Math.ceil(thrustDesign / nailCapacity(props, kSnow)),
    Math.ceil(compressionDesign / nailCapacity(props, kWind)),
  );
  const jointOk = nailsPerJoint <= MAX_NAILS_PER_JOINT;
  const ok = chosen.utilisation <= 1 && jointOk;

  const notes = [
    `Spærene skubber remmene udad med ${thrustChar.toFixed(1)} kN pr. spærfag (karakteristisk) / ${thrustDesign.toFixed(1)} kN (dimensionerende). En bindbjælke i remhøjde for hvert spærfag skal optage det.`,
    `Samling mellem spær og bindbjælke: mindst ${nailsPerJoint} stk. 3,1×90 mm søm i hver ende.`,
    "Bindbjælken er kun regnet for trækket og sin egenvægt — ikke for loftsrum eller oplag.",
  ];
  if (compressionDesign > 0)
    notes.push(
      `Når vinden løfter i taget, vender kraften: bindbjælken er også eftervist for ${compressionDesign.toFixed(1)} kN tryk med søjlevirkning.`,
    );
  if (g.roofType === "hip")
    notes.push(
      "Valmtag: gratspærenes tryk i hjørnerne er ikke regnet med — remmene skal samles trækfast i hjørnerne.",
    );
  if (!ok)
    notes.push(
      jointOk
        ? "⚠️ Ingen standarddimension klarer kraften i bindbjælken — vælg stejlere tag, mindre bredde eller en bærende kipbjælke."
        : `⚠️ Trykket er for stort til en sømmet samling (over ${MAX_NAILS_PER_JOINT} søm) — vælg stejlere tag, mindre spærafstand eller en bærende kipbjælke.`,
    );

  return {
    ...chosen,
    length: L,
    thrustChar,
    thrustDesign,
    compressionDesign,
    nailsPerJoint,
    ok,
    notes,
  };
}
