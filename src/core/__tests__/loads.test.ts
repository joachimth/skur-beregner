import { describe, it, expect } from "vitest";
import {
  snowShapeCoefficient,
  snowLoadOnPlan,
  peakVelocityPressure,
  roofingSelfWeight,
  roofPressureCoefficients,
  computeLoads,
} from "../loads";
import type { CalcInput } from "../types";

describe("snow shape coefficient (EN 1991-1-3)", () => {
  it("is 0.8 for shallow roofs up to 30°", () => {
    expect(snowShapeCoefficient(0)).toBe(0.8);
    expect(snowShapeCoefficient(15)).toBe(0.8);
    expect(snowShapeCoefficient(30)).toBe(0.8);
  });
  it("decreases linearly to 0 between 30° and 60°", () => {
    expect(snowShapeCoefficient(45)).toBeCloseTo(0.4, 5);
    expect(snowShapeCoefficient(60)).toBe(0);
  });
  it("is 0 above 60°", () => {
    expect(snowShapeCoefficient(75)).toBe(0);
  });
});

describe("snow load on plan (DK NA sk=1.0)", () => {
  it("gives 0.8 kN/m² on a shallow roof with sk=1.0", () => {
    // μ=0.8, Ce=Ct=1 → s = 0.8
    expect(snowLoadOnPlan(1.0, 20)).toBeCloseTo(0.8, 5);
  });
  it("scales with ground snow load", () => {
    expect(snowLoadOnPlan(1.5, 10)).toBeCloseTo(1.2, 5);
  });
});

describe("peak velocity pressure (EN 1991-1-4)", () => {
  // Hand check terrain II, vb=24 m/s, z=10 m:
  // kr = 0.19*(0.05/0.05)^0.07 = 0.19
  // cr = 0.19*ln(10/0.05) = 0.19*ln(200) = 0.19*5.298 = 1.0067
  // vm = 1.0067*24 = 24.16 m/s
  // Iv = 1/ln(200) = 0.1888
  // qp = (1+7*0.1888)*0.5*1.25*24.16² = 2.3215*0.5*1.25*583.7 = ~847 Pa = 0.847 kN/m²
  it("matches hand calculation for terrain II at 10 m, vb=24", () => {
    const qp = peakVelocityPressure(24, "II", 10);
    expect(qp).toBeGreaterThan(0.80);
    expect(qp).toBeLessThan(0.90);
    expect(qp).toBeCloseTo(0.847, 2);
  });
  it("is higher in open terrain (category 0) than in city (IV)", () => {
    const open = peakVelocityPressure(24, "0", 6);
    const city = peakVelocityPressure(24, "IV", 6);
    expect(open).toBeGreaterThan(city);
  });
  it("increases with height", () => {
    const low = peakVelocityPressure(24, "II", 3);
    const high = peakVelocityPressure(24, "II", 8);
    expect(high).toBeGreaterThan(low);
  });
  it("respects zmin (does not go below the minimum height pressure)", () => {
    // Below zmin for cat III (zmin=5), pressure clamps to z=5 value
    const at2 = peakVelocityPressure(24, "III", 2);
    const at5 = peakVelocityPressure(24, "III", 5);
    expect(at2).toBeCloseTo(at5, 5);
  });
});

describe("roofing self-weight", () => {
  it("tiles are heavier than steel", () => {
    expect(roofingSelfWeight("tegl")).toBeGreaterThan(
      roofingSelfWeight("staaltag"),
    );
  });
});

describe("roof pressure coefficients", () => {
  it("always returns net suction (uplift) as negative", () => {
    expect(roofPressureCoefficients(5).cpeSuction).toBeLessThan(0);
    expect(roofPressureCoefficients(45).cpeSuction).toBeLessThan(0);
  });
  it("downward pressure grows with pitch", () => {
    expect(roofPressureCoefficients(45).cpePressure).toBeGreaterThan(
      roofPressureCoefficients(20).cpePressure,
    );
  });
});

describe("computeLoads integration", () => {
  const base: CalcInput = {
    geometry: {
      roofType: "saddle",
      width: 4,
      length: 6,
      wallHeight: 2.4,
      roofPitch: 20,
      rafterSpacing: 0.6,
      postSpacing: 2.0,
    },
    site: {
      terrain: "II",
      basicWindVelocity: 24,
      groundSnowLoad: 1.0,
      serviceClass: 2,
    },
    material: { roofing: "tagpap", strengthClass: "C24" },
  };

  it("produces sensible magnitudes", () => {
    const L = computeLoads(base);
    expect(L.snow).toBeCloseTo(0.8, 5); // 20° → μ=0.8
    expect(L.deadRoof).toBeCloseTo(0.15, 5);
    expect(L.peakVelocityPressure).toBeGreaterThan(0.5);
    expect(L.windRoofSuction).toBeLessThan(0); // uplift
  });
});
