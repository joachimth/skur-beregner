import { describe, it, expect } from "vitest";
import { deriveFrame } from "../geometry";
import { drawAll, drawCrossSection } from "../drawings";
import { dimensionShed } from "../dimension";
import type { CalcInput, ShedGeometry } from "../types";

const geom: ShedGeometry = {
  roofType: "saddle",
  width: 4,
  length: 6,
  wallHeight: 2.4,
  roofPitch: 30,
  rafterSpacing: 0.6,
  postSpacing: 2.0,
};

const input: CalcInput = {
  geometry: geom,
  site: { terrain: "II", basicWindVelocity: 24, groundSnowLoad: 1.0, serviceClass: 2 },
  material: { roofing: "tegl", strengthClass: "C24" },
};

describe("deriveFrame — saddle geometry", () => {
  it("computes ridge height from pitch (30° on 4m → rise 2m/2*tan30)", () => {
    const f = deriveFrame(geom);
    // run = 2, rise = 2*tan(30°) = 2*0.5774 = 1.1547
    expect(f.rise).toBeCloseTo(1.1547, 3);
    expect(f.ridgeHeight).toBeCloseTo(2.4 + 1.1547, 3);
  });
  it("rafter length = run / cos(pitch)", () => {
    const f = deriveFrame(geom);
    // 2 / cos(30°) = 2 / 0.8660 = 2.3094
    expect(f.rafterLength).toBeCloseTo(2.3094, 3);
  });
  it("apex sits at mid-width", () => {
    const f = deriveFrame(geom);
    const apex = f.crossSection.find((p) => p.y === f.ridgeHeight)!;
    expect(apex.x).toBeCloseTo(2, 5);
  });
  it("produces 2 rafter lines for a saddle roof", () => {
    expect(deriveFrame(geom).rafterLines.length).toBe(2);
  });
  it("counts rafters and posts sensibly", () => {
    const f = deriveFrame(geom);
    // 6m / 0.6 spacing → ~11 rafters
    expect(f.rafterCount).toBe(11);
    // 6m / 2.0 spacing → 4 posts
    expect(f.postCount).toBe(4);
  });
});

describe("deriveFrame — mono geometry", () => {
  it("spans the full width and has one rafter line", () => {
    const f = deriveFrame({ ...geom, roofType: "mono", roofPitch: 10 });
    expect(f.run).toBeCloseTo(4, 5);
    expect(f.rafterLines.length).toBe(1);
  });
});

describe("SVG drawings", () => {
  it("drawAll returns four non-empty valid SVG strings", () => {
    const result = dimensionShed(input);
    const d = drawAll(geom, result);
    for (const svg of [d.crossSection, d.gable, d.side, d.roofPlan]) {
      expect(svg.startsWith("<svg")).toBe(true);
      expect(svg.trimEnd().endsWith("</svg>")).toBe(true);
      expect(svg.length).toBeGreaterThan(200);
    }
  });
  it("cross-section embeds the width dimension in mm", () => {
    const result = dimensionShed(input);
    const svg = drawCrossSection(geom, result);
    expect(svg).toContain("4000 mm"); // 4 m width
    expect(svg).toContain("°"); // pitch label
  });
  it("cross-section names the rafter section", () => {
    const result = dimensionShed(input);
    const svg = drawCrossSection(geom, result);
    const r = result.members.rafter;
    expect(svg).toContain(`${r.width}×${r.height}`);
  });
});
