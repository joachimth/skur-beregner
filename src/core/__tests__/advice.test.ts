import { describe, expect, it } from "vitest";
import { adviceText, adviseShed, shedHolds, type AdviceExtra } from "../advice";
import { dimensionBracing } from "../bracing";
import { dimensionShed } from "../dimension";
import { buildShedFrame } from "../sim/shedframe";
import { leanTest } from "../sim/skeleton";
import type { CalcInput } from "../types";

const make = (
  g: Partial<CalcInput["geometry"]> = {},
  roofing: CalcInput["material"]["roofing"] = "tegl",
): CalcInput => ({
  geometry: {
    roofType: "hip",
    width: 4,
    length: 6,
    wallHeight: 2.4,
    roofPitch: 20,
    rafterSpacing: 0.6,
    postSpacing: 2,
    ...g,
  },
  site: { terrain: "II", basicWindVelocity: 24, groundSnowLoad: 1, serviceClass: 2 },
  material: { roofing, strengthClass: "C24" },
});
const extra: AdviceExtra = {
  soil: "firm_sand",
  braceType: "timber_diagonal",
  bracedBaysLong: 2,
  bracedBaysGable: 2,
};
const short = { rafterSpacing: 1.2, postSpacing: 4, wallHeight: 4 };
const tiny = { ...short, width: 1.5, length: 1.5 };
const wide = { ...short, width: 12, length: 1.5 };
const large = { width: 12, length: 20 };

const lean = (input: CalcInput, gust = 15) => {
  const r = dimensionShed(input);
  const brc = dimensionBracing(input, r.loads, {
    braceType: "steel_cross",
    bracedBaysLong: 1,
    bracedBaysGable: 1,
  });
  return leanTest(buildShedFrame(input, r, brc), gust, "x");
};

describe("hip roofs with no rafter between the hip rafters", () => {
  it("stand in the 3D model, because the roof surface holds the hip rafters", () => {
    for (const g of [tiny, wide])
      for (const roofPitch of [3, 11, 25]) {
        const r = lean(make({ ...g, roofPitch }));
        expect(r.solution.stable).toBe(true);
        expect(r.standsAlone).toBe(true);
        expect(r.lean).toBeGreaterThan(0);
      }
  });

  it("still tell a roof that is too flat for its own weight from one that wind topples", () => {
    const flat = lean(make({ ...large, roofPitch: 3 }));
    expect(flat.solution.stable).toBe(false);
    expect(flat.standsAlone).toBe(false);
    expect(lean(make({ ...large, roofPitch: 25 })).standsAlone).toBe(true);
  });
});

describe("advice when a shed doesn't hold", () => {
  const follow = (i: CalcInput) => {
    const a = adviseShed(i, extra)!;
    const { pitch = i.geometry.roofPitch, width = i.geometry.width, ...brace } = a;
    const changed = { ...i, geometry: { ...i.geometry, width, roofPitch: pitch } };
    return { a, holds: shedHolds(changed, { ...extra, ...brace }) };
  };

  it("holds for the three extreme hip sheds when it is followed", () => {
    for (const g of [tiny, wide, large]) {
      const input = make({ ...g, roofPitch: 3 });
      expect(shedHolds(input, extra)).toBe(false);
      expect(follow(input).holds).toBe(true);
    }
  });

  it("changes only the pitch when that is enough, by as little as possible", () => {
    const input = make({ width: 6, length: 8, roofPitch: 3 }, "tagpap");
    const { a } = follow(input);
    expect(Object.keys(a)).toEqual(["pitch"]);
    const less = make({ width: 6, length: 8, roofPitch: a.pitch! - 1 }, "tagpap");
    expect(shedHolds(less, extra)).toBe(false);
  });

  it("never suggests a pitch below what the roofing needs", () => {
    expect(follow(make({ width: 6, length: 8, roofPitch: 3 })).a.pitch).toBe(25);
  });

  it("is null when nothing it tries is enough", () => {
    expect(adviseShed(make({ width: 1.5, length: 20 }), extra)).toBeNull();
  });

  it("reads as a sentence", () => {
    expect(adviceText({ width: 9.5, pitch: 25, braceType: "steel_cross" })).toBe(
      "I beregningen holder det med 9.5 m bredde, 25° taghældning og vindkryds i stål.",
    );
    expect(adviceText({ pitch: 12 })).toBe("I beregningen holder det med 12° taghældning.");
  });
});
