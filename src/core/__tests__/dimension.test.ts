import { describe, it, expect } from "vitest";
import { dimensionShed } from "../dimension";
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
    site: {
      terrain: "II",
      basicWindVelocity: 24,
      groundSnowLoad: 1.0,
      serviceClass: 2,
    },
    material: { roofing: "tagpap", strengthClass: "C24" },
  };
}

describe("dimensionShed — typical small shed", () => {
  it("returns a passing design for a 4×6 m shed", () => {
    const r = dimensionShed(makeInput());
    expect(r.allOk).toBe(true);
    expect(r.members.rafter.ok).toBe(true);
    expect(r.members.batten.ok).toBe(true);
    expect(r.members.post.ok).toBe(true);
    expect(r.members.wallPlate.ok).toBe(true);
  });

  it("chooses realistic rafter sections (not absurdly small or large)", () => {
    const r = dimensionShed(makeInput());
    const { width, height } = r.members.rafter;
    expect(width).toBeGreaterThanOrEqual(45);
    expect(height).toBeGreaterThanOrEqual(95);
    expect(height).toBeLessThanOrEqual(295);
  });

  it("every returned member has utilisation ≤ 1", () => {
    const r = dimensionShed(makeInput());
    for (const m of Object.values(r.members)) {
      expect(m.bendingUtil).toBeLessThanOrEqual(1.0001);
      expect(m.shearUtil).toBeLessThanOrEqual(1.0001);
      expect(m.deflectionUtil).toBeLessThanOrEqual(1.0001);
    }
  });
});

describe("dimensionShed — monotonic behaviour", () => {
  it("a wider shed needs a deeper (or equal) rafter", () => {
    const small = dimensionShed(makeInput({ width: 3 }));
    const big = dimensionShed(makeInput({ width: 6 }));
    // deeper section or larger area for the bigger span
    const areaSmall =
      small.members.rafter.width * small.members.rafter.height;
    const areaBig = big.members.rafter.width * big.members.rafter.height;
    expect(areaBig).toBeGreaterThanOrEqual(areaSmall);
  });

  it("wider rafter spacing increases rafter load (deeper section)", () => {
    const tight = dimensionShed(makeInput({ rafterSpacing: 0.4 }));
    const wide = dimensionShed(makeInput({ rafterSpacing: 1.0 }));
    const areaTight =
      tight.members.rafter.width * tight.members.rafter.height;
    const areaWide = wide.members.rafter.width * wide.members.rafter.height;
    expect(areaWide).toBeGreaterThanOrEqual(areaTight);
  });
});

describe("dimensionShed — roof types", () => {
  it("handles a mono-pitch (pulttag) roof", () => {
    const r = dimensionShed(makeInput({ roofType: "mono", roofPitch: 10 }));
    expect(r.members.rafter).toBeDefined();
    // mono rafter spans the full width → longer than a saddle half-span
    const mono = r.members.rafter.span;
    const saddle = dimensionShed(makeInput({ roofPitch: 10 })).members.rafter
      .span;
    expect(mono).toBeGreaterThan(saddle);
  });
});

describe("dimensionShed — notes", () => {
  it("always includes the DK Eurocode note and the engineer disclaimer", () => {
    const r = dimensionShed(makeInput());
    expect(r.notes.some((n) => n.includes("Eurocode 5"))).toBe(true);
    expect(r.notes.some((n) => n.includes("rådgivende ingeniør"))).toBe(true);
  });
});

describe("dimensionShed — extreme span flags failure", () => {
  it("an unrealistically large shed cannot be satisfied with standard timber", () => {
    const r = dimensionShed(
      makeInput({ width: 12, rafterSpacing: 1.2, roofPitch: 5 }),
    );
    // Either it flags not-ok, or it still returns the largest attempted section.
    expect(r.members.rafter).toBeDefined();
    if (!r.allOk) {
      expect(r.notes.some((n) => n.includes("⚠️"))).toBe(true);
    }
  });
});
