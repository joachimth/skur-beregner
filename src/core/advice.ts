// ============================================================================
// What to change when a shed doesn't hold: roof pitch, bracing or width. Found by
// trying, with the same checks as the result itself, the smallest change first.
// ============================================================================

import { dimensionBracing, type BracingInput } from "./bracing";
import { dimensionShed } from "./dimension";
import { dimensionFoundation, type FoundationInput } from "./foundation";
import { deriveFrame } from "./geometry";
import { MIN_PITCH } from "./loads";
import type { CalcInput } from "./types";

export type AdviceExtra = BracingInput & FoundationInput;

/** Only the things that have to change; everything else stays as it is. */
export interface Advice {
  pitch?: number;
  width?: number;
  braceType?: "steel_cross";
  bracedBaysLong?: number;
  bracedBaysGable?: number;
}

const MIN_WIDTH = 1.5;
/** The most bays that can be typed in. */
const MAX_BAYS_LONG = 6;
const MAX_BAYS_GABLE = 4;

/** The verdict that the result shows: timber, foundation and bracing all pass. */
export function shedHolds(input: CalcInput, extra: AdviceExtra): boolean {
  const r = dimensionShed(input);
  return (
    r.allOk &&
    dimensionFoundation(input, r.loads, extra).ok &&
    dimensionBracing(input, r.loads, extra).ok
  );
}

/** What to change to make the shed hold, or null when nothing tried is enough. */
export function adviseShed(input: CalcInput, extra: AdviceExtra): Advice | null {
  const g = input.geometry;
  const holds = (a: Advice) => {
    const { pitch = g.roofPitch, width = g.width, ...brace } = a;
    return shedHolds(
      { ...input, geometry: { ...g, width, roofPitch: pitch } },
      { ...extra, ...brace },
    );
  };
  // Never suggest a pitch that is too low for the roofing to stay tight.
  const low = Math.max(Math.floor(g.roofPitch) + 1, MIN_PITCH[input.material.roofing]);
  // Steeper than this is no longer a flat roof.
  const high = g.roofType === "flat" ? 10 : 50;
  const pitches = (step: number) => {
    const out: number[] = [];
    for (let p = Math.ceil(low / step) * step; p <= high; p += step) out.push(p);
    return out;
  };

  const postBays = deriveFrame(g).postCount - 1;
  const maxLong = Math.max(extra.bracedBaysLong, Math.min(MAX_BAYS_LONG, postBays));
  const maxGable = Math.max(extra.bracedBaysGable, MAX_BAYS_GABLE);
  const braces: Advice[] = [{}];
  if (maxLong > extra.bracedBaysLong || maxGable > extra.bracedBaysGable)
    braces.push({ bracedBaysLong: maxLong, bracedBaysGable: maxGable });
  if (extra.braceType !== "steel_cross") braces.push({ braceType: "steel_cross" });

  /** Take back the extra bays that turn out not to be needed. */
  const trim = (a: Advice): Advice => {
    const out = { ...a };
    for (const key of ["bracedBaysLong", "bracedBaysGable"] as const) {
      while (out[key] !== undefined && out[key]! > extra[key]) {
        const less = { ...out, [key]: out[key]! - 1 };
        if (!holds(less)) break;
        out[key]!--;
      }
      if (out[key] === extra[key]) delete out[key];
    }
    return out;
  };

  for (const brace of braces.slice(1)) if (holds(brace)) return trim(brace);
  for (const brace of braces)
    for (const pitch of pitches(1))
      if (holds({ ...brace, pitch })) return trim({ ...brace, pitch });
  for (let w = Math.ceil(g.width * 2 - 1.001) / 2; w >= MIN_WIDTH; w -= 0.5)
    for (const brace of braces) {
      if (holds({ ...brace, width: w })) return trim({ ...brace, width: w });
      for (const pitch of pitches(5))
        if (holds({ ...brace, width: w, pitch })) return trim({ ...brace, width: w, pitch });
    }
  return null;
}

/** The advice as a Danish sentence. */
export function adviceText(a: Advice): string {
  const parts: string[] = [];
  if (a.width !== undefined) parts.push(`${a.width.toFixed(1)} m bredde`);
  if (a.pitch !== undefined) parts.push(`${a.pitch}° taghældning`);
  if (a.braceType) parts.push("vindkryds i stål");
  if (a.bracedBaysLong !== undefined)
    parts.push(`${a.bracedBaysLong} afstivede felter i langsiden`);
  if (a.bracedBaysGable !== undefined)
    parts.push(`${a.bracedBaysGable} afstivede felter i gavlen`);
  const list =
    parts.length > 1
      ? `${parts.slice(0, -1).join(", ")} og ${parts[parts.length - 1]}`
      : parts[0];
  return `I beregningen holder det med ${list}.`;
}
