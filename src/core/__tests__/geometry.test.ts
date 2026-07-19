import { describe, it, expect } from "vitest";
import { deriveFrame } from "../geometry";
import { drawAll, drawCrossSection, drawFoundationBracing } from "../drawings";
import { dimensionShed } from "../dimension";
import { dimensionFoundation } from "../foundation";
import { dimensionBracing } from "../bracing";
import { computeLoads } from "../loads";
import type { CalcInput, ShedGeometry } from "../types";

/** Build the extras object drawAll needs (foundation + bracing). */
function drawExtrasFor(inp: CalcInput) {
  const loads = computeLoads(inp);
  const fnd = dimensionFoundation(inp, loads, { soil: "firm_sand" });
  const brc = dimensionBracing(inp, loads, {
    braceType: "timber_diagonal",
    bracedBaysLong: 2,
    bracedBaysGable: 2,
  });
  return { fnd, brc, bracedBaysLong: 2, braceType: "timber_diagonal" as const };
}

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
  it("drawAll returns five non-empty valid SVG strings", () => {
    const result = dimensionShed(input);
    const d = drawAll(geom, result, drawExtrasFor(input));
    for (const svg of [
      d.crossSection,
      d.gable,
      d.side,
      d.roofPlan,
      d.foundationBracing,
    ]) {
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

describe("isDuopitch / isMonoplane helpers", () => {
  it("classifies roof types correctly", async () => {
    const { isDuopitch, isMonoplane } = await import("../types");
    expect(isDuopitch("saddle")).toBe(true);
    expect(isDuopitch("hip")).toBe(true);
    expect(isDuopitch("mono")).toBe(false);
    expect(isDuopitch("flat")).toBe(false);
    expect(isMonoplane("mono")).toBe(true);
    expect(isMonoplane("flat")).toBe(true);
    expect(isMonoplane("saddle")).toBe(false);
    expect(isMonoplane("hip")).toBe(false);
  });
});

describe("deriveFrame — hip (valmtag) geometry", () => {
  const hip = { ...geom, roofType: "hip" as const };
  it("shares the saddle cross-section (same run, rise, 2 rafter lines)", () => {
    const s = deriveFrame(geom);
    const h = deriveFrame(hip);
    expect(h.run).toBeCloseTo(s.run, 5);
    expect(h.rise).toBeCloseTo(s.rise, 5);
    expect(h.rafterLines.length).toBe(2);
  });
  it("shortens the ridge and adds four hip rafters", () => {
    const h = deriveFrame(hip);
    expect(h.hipRafterCount).toBe(4);
    expect(h.ridgeLength).toBeLessThan(hip.length);
    expect(h.ridgeLength).toBeGreaterThan(0);
    // hip rafter is the longest member (diagonal in 3D)
    expect(h.hipRafterLength).toBeGreaterThan(h.rafterLength);
  });
  it("saddle and mono report no hip rafters", () => {
    expect(deriveFrame(geom).hipRafterCount).toBe(0);
    expect(deriveFrame({ ...geom, roofType: "mono" }).hipRafterCount).toBe(0);
  });
});

describe("deriveFrame — flat (fladt tag) geometry", () => {
  it("behaves like a monoplane: full-width run, one rafter line", () => {
    const f = deriveFrame({ ...geom, roofType: "flat", roofPitch: 2 });
    expect(f.run).toBeCloseTo(geom.width, 5);
    expect(f.rafterLines.length).toBe(1);
    expect(f.hipRafterCount).toBe(0);
    expect(f.ridgeLength).toBeCloseTo(geom.length, 5);
  });
});

describe("hip roof — bill of materials", () => {
  it("adds a Gratspær line for hip roofs only", async () => {
    const { buildBillOfMaterials } = await import("../billofmaterials");
    const hipInput: CalcInput = { ...input, geometry: { ...geom, roofType: "hip" } };
    const bom = buildBillOfMaterials(hipInput, dimensionShed(hipInput));
    expect(bom.lines.some((l) => l.item.startsWith("Gratspær"))).toBe(true);

    const saddleBom = buildBillOfMaterials(input, dimensionShed(input));
    expect(saddleBom.lines.some((l) => l.item.startsWith("Gratspær"))).toBe(false);
  });
});

describe("foundation + bracing drawing", () => {
  it("embeds footing size, depth and a bracing callout", () => {
    const ex = drawExtrasFor(input);
    const svg = drawFoundationBracing(geom, ex.fnd, ex.brc, 2, "timber_diagonal");
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain("Punktfundament");
    expect(svg).toContain("frostfri");
    // footing depth is at least the DK frost depth 0.9 m → 900 mm shown
    expect(svg).toMatch(/\d{3,4} mm/);
  });
  it("renders a steel wind-cross when requested", () => {
    const loads = computeLoads(input);
    const fnd = dimensionFoundation(input, loads, { soil: "firm_sand" });
    const brc = dimensionBracing(input, loads, {
      braceType: "steel_cross",
      bracedBaysLong: 1,
      bracedBaysGable: 1,
    });
    const svg = drawFoundationBracing(geom, fnd, brc, 1, "steel_cross");
    expect(svg).toContain("Vindkryds");
  });
});

describe("CSV export of the bill of materials", () => {
  it("uses semicolons, comma decimals and a header row", async () => {
    const { buildBillOfMaterials, bomToCsv } = await import("../billofmaterials");
    const bom = buildBillOfMaterials(input, dimensionShed(input));
    const csv = bomToCsv(bom);
    const rows = csv.split("\r\n");
    expect(rows[0]).toContain("Element;");
    expect(rows[0]).toContain("Antal (stk)");
    // there is at least one data row with a comma decimal (e.g. length x,yz)
    expect(csv).toMatch(/;\d+,\d+/);
    // summary rows present
    expect(csv).toContain("Tømmer i alt");
    expect(csv).toContain("Tagareal");
  });
  it("quotes fields containing separators", async () => {
    const { bomToCsv } = await import("../billofmaterials");
    const fake = {
      lines: [
        {
          item: 'Test "note"; x',
          section: "45×195 mm",
          qty: 1,
          pieceLength: 2.4,
          stockLength: 2.4,
          totalMetres: 2.4,
          unit: "lbm" as const,
          note: "a; b",
        },
      ],
      timberVolume: 0.1,
      roofingArea: 5,
      notes: [],
    };
    const csv = bomToCsv(fake as never);
    expect(csv).toContain('"Test ""note""; x"');
    expect(csv).toContain('"a; b"');
  });
});
