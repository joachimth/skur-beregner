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
    // Hand check: dead 0.15/cos20 ×1.5 + snow 0.80×1.5 + wall 0.3×2×2.2
    //           = 0.239 + 1.20 + 1.32 = 2.76 kN
    expect(fnd.postReactionChar).toBeCloseTo(2.76, 1);
  });

  it("design reaction applies γG=1.2 and γQ=1.5 to the right parts", () => {
    const input = makeInput();
    const loads = computeLoads(input);
    const fnd = dimensionFoundation(input, loads, { soil: "firm_sand" });
    // 1.2×(0.239+1.32) + 1.5×1.20 = 1.871 + 1.80 = 3.67 kN
    expect(fnd.postReactionDesign).toBeCloseTo(3.67, 1);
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
