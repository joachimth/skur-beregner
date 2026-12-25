import { describe, it, expect } from "vitest";
import { computeLoads } from "../loads";
import {
  dimensionFoundation,
  SOIL_BEARING,
  MIN_FROST_DEPTH,
} from "../foundation";
import type { CalcInput } from "../types";

function makeInput(overrides: Partial<CalcInput["geometry"]> = {}): CalcInput {
  return {
    geometry: {
      roofType: "saddle",
      width: 3.0,
      length: 4.0,
      wallHeight: 2.2,
      roofPitch: 20,
      rafterSpacing: 0.9,
      postSpacing: 2.0,
      ...overrides,
    },
    site: { terrain: "II", basicWindVelocity: 24, groundSnowLoad: 1.0, serviceClass: 2 },
    material: { roofing: "tagpap", strengthClass: "C24" },
  };
}

describe("foundation — post reaction", () => {
  it("computes characteristic reaction from tributary + wall self weight", () => {
    const input = makeInput();
    const loads = computeLoads(input);
    const fnd = dimensionFoundation(input, loads, { soil: "firm_sand" });
    // Each long wall carries half the roof: 2.0 m × 3.0/2 m = 3.0 m² per post.
    // Hand check: dead 0.15/cos20 ×3.0 + snow 0.80×3.0 + wall 0.3×2×2.2
    //           = 0.479 + 2.40 + 1.32 = 4.20 kN
    expect(fnd.postReactionChar).toBeCloseTo(4.2, 1);
  });

  it("design reaction applies γG=1.2 and γQ=1.5 to the right parts", () => {
    const input = makeInput();
    const loads = computeLoads(input);
    const fnd = dimensionFoundation(input, loads, { soil: "firm_sand" });
    // 1.2×(0.479+1.32) + 1.5×2.40 = 2.159 + 3.60 = 5.76 kN
    expect(fnd.postReactionDesign).toBeCloseTo(5.76, 1);
  });

  it("larger post spacing increases the reaction (more tributary area)", () => {
    const loads = computeLoads(makeInput());
    const small = dimensionFoundation(makeInput({ postSpacing: 1.5 }), computeLoads(makeInput({ postSpacing: 1.5 })), { soil: "firm_sand" });
    const large = dimensionFoundation(makeInput({ postSpacing: 3.0 }), computeLoads(makeInput({ postSpacing: 3.0 })), { soil: "firm_sand" });
    expect(large.postReactionChar).toBeGreaterThan(small.postReactionChar);
    void loads;
  });
});

describe("foundation — footing sizing", () => {
  it("keeps bearing pressure below the soil allowable", () => {
    const input = makeInput();
    const loads = computeLoads(input);
    const fnd = dimensionFoundation(input, loads, { soil: "firm_sand" });
    expect(fnd.bearingPressure).toBeLessThanOrEqual(fnd.allowableBearing);
    expect(fnd.ok).toBe(true);
  });

  it("weaker soil needs an equal or larger footing", () => {
    const input = makeInput();
    const loads = computeLoads(input);
    const firm = dimensionFoundation(input, loads, { soil: "gravel" }); // 300
    const soft = dimensionFoundation(input, loads, { soil: "clay_soft" }); // 75
    expect(soft.footingSide).toBeGreaterThanOrEqual(firm.footingSide);
    expect(soft.allowableBearing).toBeLessThan(firm.allowableBearing);
  });

  it("uses the correct allowable pressure per soil type", () => {
    const input = makeInput();
    const loads = computeLoads(input);
    const g = dimensionFoundation(input, loads, { soil: "gravel" });
    expect(g.allowableBearing).toBe(SOIL_BEARING.gravel);
  });
});

describe("foundation — frost depth", () => {
  it("never goes shallower than the Danish minimum frost depth", () => {
    const input = makeInput();
    const loads = computeLoads(input);
    const shallow = dimensionFoundation(input, loads, { soil: "firm_sand", footingDepth: 0.4 });
    expect(shallow.footingDepth).toBe(MIN_FROST_DEPTH);
    expect(MIN_FROST_DEPTH).toBeCloseTo(0.9, 5);
  });

  it("respects a deeper requested footing depth", () => {
    const input = makeInput();
    const loads = computeLoads(input);
    const deep = dimensionFoundation(input, loads, { soil: "firm_sand", footingDepth: 1.2 });
    expect(deep.footingDepth).toBe(1.2);
  });
});

describe("foundation — quantities", () => {
  it("counts two footings per post line and returns concrete volume", () => {
    const input = makeInput();
    const loads = computeLoads(input);
    const fnd = dimensionFoundation(input, loads, { soil: "firm_sand" });
    expect(fnd.count).toBeGreaterThanOrEqual(4);
    expect(fnd.count % 2).toBe(0);
    expect(fnd.concreteVolume).toBeCloseTo(fnd.footingSide * fnd.footingSide * fnd.footingDepth, 5);
  });
});

describe("foundation — wind uplift", () => {
  const design = (geo: Partial<CalcInput["geometry"]> = {}, wind = 24) => {
    const input = makeInput({ width: 4, length: 6, wallHeight: 2.4, ...geo });
    input.site.basicWindVelocity = wind;
    return dimensionFoundation(input, computeLoads(input), { soil: "firm_sand" });
  };

  it("matches a hand calculation for the default 4 × 6 m shed", () => {
    const { intermediate, corner } = design();
    // Intermediate: 1.5×0.561×(2×2) = 3.37 kN up; held by 0.9×(0.160×4 + 0.2×2×2.4) = 1.44
    expect(intermediate.uplift).toBeCloseTo(3.37, 1);
    expect(intermediate.anchorForce).toBeCloseTo(1.93, 1);
    // Corner: 1.5×0.561×2 = 1.68, plus overturning of the gable wall:
    // 1.5×1.3×0.599×6×(1.2+0.728)/2 × 2.4/4 = 4.05
    expect(corner.uplift).toBeCloseTo(5.73, 1);
  });

  it("adds overturning to intermediate posts when only some bays are braced", () => {
    const input = makeInput({ width: 4, length: 6, wallHeight: 2.4 });
    const loads = computeLoads(input);
    const at = (bracedBaysLong?: number) =>
      dimensionFoundation(input, loads, { soil: "firm_sand", bracedBaysLong });
    // 2 of 3 bays (4 m): 1.5×1.3×0.599×4×(1.2+0.364)/2 × 2.4/4 = 2.19 kN extra
    expect(at(2).intermediate.uplift - at(3).intermediate.uplift).toBeCloseTo(2.19, 1);
    expect(at(2).intermediate.side).toBe(0.5);
    // one braced bay concentrates the pull
    expect(at(1).intermediate.uplift).toBeGreaterThan(at(2).intermediate.uplift);
    expect(at().intermediate.uplift).toBe(at(3).intermediate.uplift);
  });

  it("picks footings heavy enough to hold the uplift with 0.9 on the weight", () => {
    for (const c of Object.values({ ...design(), notes: null })) {
      if (!c || typeof c !== "object" || !("side" in c)) continue;
      expect(0.9 * c.side ** 2 * 0.9 * 24).toBeGreaterThanOrEqual(c.anchorForce);
      expect(c.ok).toBe(true);
    }
  });

  it("corner footings grow with the wind", () => {
    expect(design({}, 32).corner.side).toBeGreaterThan(design({}, 20).corner.side);
  });

  it("fails with a warning when no standard footing is heavy enough", () => {
    const fnd = design({ width: 1.5, length: 20, wallHeight: 4 }, 32);
    expect(fnd.corner.upliftUtil).toBeGreaterThan(1);
    expect(fnd.ok).toBe(false);
    expect(fnd.notes.some((n) => n.includes("for let"))).toBe(true);
  });

  it("totals count and concrete over both footing sizes", () => {
    const fnd = design();
    expect(fnd.intermediate.count + fnd.corner.count).toBe(fnd.count);
    expect(fnd.totalConcrete).toBeCloseTo(
      0.9 * (4 * fnd.corner.side ** 2 + 4 * fnd.intermediate.side ** 2),
      5,
    );
    // posts only at the corners → no intermediate footings
    expect(design({ length: 2 }).intermediate.count).toBe(0);
  });
});
