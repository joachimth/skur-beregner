import { describe, it, expect } from "vitest";
import { dimensionShed } from "../dimension";
import { buildBillOfMaterials } from "../billofmaterials";
import { drawCrossSection } from "../drawings";
import { MAX_NAILS_PER_JOINT } from "../rafterthrust";
import type { CalcInput } from "../types";

function makeInput(overrides: Partial<CalcInput["geometry"]> = {}): CalcInput {
  return {
    geometry: {
      roofType: "saddle",
      width: 4,
      length: 6,
      wallHeight: 2.4,
      roofPitch: 20,
      rafterSpacing: 0.6,
      postSpacing: 2.0,
      ...overrides,
    },
    site: { terrain: "II", basicWindVelocity: 24, groundSnowLoad: 1.0, serviceClass: 2 },
    material: { roofing: "tagpap", strengthClass: "C24" },
  };
}

describe("rafter thrust — tie beam", () => {
  it("matches a hand calculation of the three-hinged arch", () => {
    const t = dimensionShed(makeInput()).thrust!;
    // dead = (0.15 + 0.0176/0.6)/cos20 = 0.191; design = 1.2×0.191 + 1.5×0.8 = 1.429 kN/m²
    // H = 1.429 × 4²/(8×0.728) × 0.6 = 2.36 kN
    expect(t.thrustDesign).toBeCloseTo(2.36, 1);
    expect(t.length).toBe(4);
    expect(t.ok).toBe(true);
  });

  it("lower pitch gives more thrust", () => {
    const steep = dimensionShed(makeInput({ roofPitch: 40 })).thrust!;
    const low = dimensionShed(makeInput({ roofPitch: 15 })).thrust!;
    expect(low.thrustDesign).toBeGreaterThan(steep.thrustDesign);
  });

  it("applies to ridged roofs only", () => {
    expect(dimensionShed(makeInput({ roofType: "hip" })).thrust).not.toBeNull();
    expect(dimensionShed(makeInput({ roofType: "mono" })).thrust).toBeNull();
    expect(dimensionShed(makeInput({ roofType: "flat", roofPitch: 3 })).thrust).toBeNull();
  });

  it("fails the whole shed when the thrust is too large to nail", () => {
    const r = dimensionShed(makeInput({ roofPitch: 5 }));
    expect(r.thrust!.nailsPerJoint).toBeGreaterThan(MAX_NAILS_PER_JOINT);
    expect(r.thrust!.ok).toBe(false);
    expect(r.allOk).toBe(false);
  });

  it("puts one tie per rafter pair on the bill of materials, with its volume", () => {
    const input = makeInput();
    const result = dimensionShed(input);
    const bom = buildBillOfMaterials(input, result);
    const tie = bom.lines.find((l) => l.item.startsWith("Bindbjælke"))!;
    expect(tie.qty).toBe(11);
    expect(tie.pieceLength).toBe(4);
    const without = buildBillOfMaterials(input, { ...result, thrust: null });
    expect(bom.timberVolume - without.timberVolume).toBeCloseTo(11 * 4 * 0.045 * 0.095 * 1.1, 2);
  });

  it("is drawn in the cross-section", () => {
    const input = makeInput();
    expect(drawCrossSection(input.geometry, dimensionShed(input))).toContain("Bindbjælke");
  });
});

describe("wall plate — full roof load", () => {
  it("each long wall carries half of the whole roof, not a quarter", () => {
    const w = dimensionShed(makeInput()).members.wallPlate;
    // eave line: (0.15/cos20 + …) ×2 dead, 0.8×2 snow → 1.2×0.32 + 1.5×1.6 ≈ 2.8 kN/m
    expect(w.wEd).toBeGreaterThan(2.7);
    expect(w.wEd).toBeLessThan(2.9);
  });
});
