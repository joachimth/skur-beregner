import { describe, it, expect } from "vitest";
import { computeLoads } from "../loads";
import { dimensionBracing } from "../bracing";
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

describe("bracing — wind force", () => {
  it("computes horizontal wind force = cp_net × qp × face area", () => {
    const input = makeInput();
    const loads = computeLoads(input);
    const brc = dimensionBracing(input, loads, {
      braceType: "timber_diagonal",
      bracedBaysLong: 1,
      bracedBaysGable: 1,
    });
    // cp_net 1.3 × qp × (length 4 × height 2.2). qp ≈ 0.573 → 6.55 kN
    const qp = loads.peakVelocityPressure;
    expect(brc.long.windForce).toBeCloseTo(1.3 * qp * 4.0 * 2.2, 2);
  });

  it("applies γQ=1.5 to get the design shear", () => {
    const input = makeInput();
    const loads = computeLoads(input);
    const brc = dimensionBracing(input, loads, {
      braceType: "timber_diagonal",
      bracedBaysLong: 1,
      bracedBaysGable: 1,
    });
    expect(brc.long.shearDesign).toBeCloseTo(1.5 * brc.long.windForce, 3);
  });

  it("diagonal force exceeds the horizontal shear (resolved along the diagonal)", () => {
    const input = makeInput();
    const loads = computeLoads(input);
    const brc = dimensionBracing(input, loads, {
      braceType: "timber_diagonal",
      bracedBaysLong: 1,
      bracedBaysGable: 1,
    });
    expect(brc.long.diagonalForce).toBeGreaterThan(brc.long.shearDesign);
    // F_diag = shear / cos(angle)
    const cosA = Math.cos((brc.long.diagonalAngle * Math.PI) / 180);
    expect(brc.long.diagonalForce).toBeCloseTo(brc.long.shearDesign / cosA, 2);
  });
});

describe("bracing — brace sizing", () => {
  it("steel cross recommends a tension rod diameter", () => {
    const input = makeInput();
    const loads = computeLoads(input);
    const brc = dimensionBracing(input, loads, {
      braceType: "steel_cross",
      bracedBaysLong: 1,
      bracedBaysGable: 1,
    });
    expect(brc.long.recommendation).toMatch(/Vindkryds.*Ø\d+\s?mm/);
    expect(brc.long.ok).toBe(true);
  });

  it("timber diagonal recommends a section and passes for a small shed", () => {
    const input = makeInput();
    const loads = computeLoads(input);
    const brc = dimensionBracing(input, loads, {
      braceType: "timber_diagonal",
      bracedBaysLong: 1,
      bracedBaysGable: 1,
    });
    expect(brc.long.recommendation).toMatch(/Trædiagonal \d+×\d+ mm/);
    expect(brc.long.ok).toBe(true);
  });

  it("more braced bays reduces the force per diagonal", () => {
    const input = makeInput();
    const loads = computeLoads(input);
    const one = dimensionBracing(input, loads, { braceType: "steel_cross", bracedBaysLong: 1, bracedBaysGable: 1 });
    const two = dimensionBracing(input, loads, { braceType: "steel_cross", bracedBaysLong: 2, bracedBaysGable: 2 });
    expect(two.long.diagonalForce).toBeLessThan(one.long.diagonalForce);
  });
});

describe("bracing — sensitivity", () => {
  it("higher wind (rougher/taller) gives larger forces", () => {
    const low = makeInput();
    const high = makeInput({ wallHeight: 3.5 });
    const brcLow = dimensionBracing(low, computeLoads(low), { braceType: "steel_cross", bracedBaysLong: 1, bracedBaysGable: 1 });
    const brcHigh = dimensionBracing(high, computeLoads(high), { braceType: "steel_cross", bracedBaysLong: 1, bracedBaysGable: 1 });
    expect(brcHigh.long.windForce).toBeGreaterThan(brcLow.long.windForce);
  });

  it("returns bracing for both faces and an overall ok flag", () => {
    const input = makeInput();
    const loads = computeLoads(input);
    const brc = dimensionBracing(input, loads, { braceType: "steel_cross", bracedBaysLong: 1, bracedBaysGable: 1 });
    expect(brc.long.face).toBe("long");
    expect(brc.gable.face).toBe("gable");
    expect(brc.ok).toBe(brc.long.ok && brc.gable.ok);
    expect(brc.notes.length).toBeGreaterThan(0);
  });
});
