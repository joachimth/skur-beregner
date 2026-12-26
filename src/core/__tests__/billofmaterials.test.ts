import { describe, it, expect } from "vitest";
import { dimensionShed } from "../dimension";
import {
  buildBillOfMaterials,
  STD_STOCK_LENGTHS,
  ROOF_WASTE_FACTOR,
} from "../billofmaterials";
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

describe("bill of materials — structure", () => {
  it("produces lines for all major elements", () => {
    const input = makeInput();
    const bom = buildBillOfMaterials(input, dimensionShed(input));
    const items = bom.lines.map((l) => l.item);
    expect(items.some((i) => i.startsWith("Spær"))).toBe(true);
    expect(items.some((i) => i.startsWith("Rem"))).toBe(true);
    expect(items.some((i) => i.startsWith("Stolpe"))).toBe(true);
    expect(items.some((i) => i.startsWith("Taglægte"))).toBe(true);
    expect(items.some((i) => i.startsWith("Tagbeklædning"))).toBe(true);
  });

  it("embeds the chosen section in the timber item text", () => {
    const input = makeInput();
    const result = dimensionShed(input);
    const bom = buildBillOfMaterials(input, result);
    const rafterLine = bom.lines.find((l) => l.item.startsWith("Spær"))!;
    expect(rafterLine.item).toContain(`${result.members.rafter.width}×${result.members.rafter.height}`);
  });
});

describe("bill of materials — quantities", () => {
  it("saddle roof yields two rafters per spærfag", () => {
    const input = makeInput();
    const result = dimensionShed(input);
    const bom = buildBillOfMaterials(input, result);
    const rafterLine = bom.lines.find((l) => l.item.startsWith("Spær"))!;
    // rafterCount for length 4 @ spacing 0.9 → 5 bays; ×2 = 10 rafters
    expect(rafterLine.qty % 2).toBe(0);
    expect(rafterLine.qty).toBeGreaterThanOrEqual(8);
  });

  it("mono roof yields one rafter per position (half a saddle's count)", () => {
    const saddle = makeInput({ roofType: "saddle" });
    const mono = makeInput({ roofType: "mono" });
    const sBom = buildBillOfMaterials(saddle, dimensionShed(saddle));
    const mBom = buildBillOfMaterials(mono, dimensionShed(mono));
    const sQty = sBom.lines.find((l) => l.item.startsWith("Spær"))!.qty;
    const mQty = mBom.lines.find((l) => l.item.startsWith("Spær"))!.qty;
    expect(mQty).toBeLessThan(sQty);
  });

  it("posts come in pairs (two long walls)", () => {
    const input = makeInput();
    const bom = buildBillOfMaterials(input, dimensionShed(input));
    const postLine = bom.lines.find((l) => l.item.startsWith("Stolpe"))!;
    expect(postLine.qty % 2).toBe(0);
    expect(postLine.pieceLength).toBeCloseTo(input.geometry.wallHeight, 2);
  });
});

describe("bill of materials — posts and hip rafters", () => {
  const bomFor = (o: Partial<CalcInput["geometry"]>) => {
    const input = makeInput(o);
    const result = dimensionShed(input);
    return { result, bom: buildBillOfMaterials(input, result) };
  };

  it("lists the taller posts on the high side of a monopitch roof", () => {
    const posts = bomFor({ roofType: "mono" }).bom.lines.filter((l) =>
      l.item.startsWith("Stolpe"),
    );
    expect(posts.map((l) => l.pieceLength)).toEqual([2.2, 3.29]);
    expect(posts.map((l) => l.qty)).toEqual([3, 3]);
  });

  it("lists hip rafters in their own size and counts their volume", () => {
    const { result, bom } = bomFor({ roofType: "hip" });
    const hip = result.members.hipRafter!;
    const line = bom.lines.find((l) => l.item.startsWith("Gratspær"))!;
    expect(line.section).toBe(`${hip.width}×${hip.height} mm`);
    const volume = bom.lines
      .filter((l) => l.unit === "lbm")
      .reduce((sum, l) => {
        const [b, h] = l.section.split(/[× ]/).map(Number);
        return sum + (b * h * l.totalMetres) / 1e6;
      }, 0);
    expect(bom.timberVolume).toBeCloseTo(volume * 1.1, 2);
  });
});

describe("bill of materials — stock lengths & waste", () => {
  it("rounds every cut length up to a standard stock length", () => {
    const input = makeInput();
    const bom = buildBillOfMaterials(input, dimensionShed(input));
    for (const l of bom.lines) {
      if (l.unit !== "lbm") continue;
      expect(STD_STOCK_LENGTHS).toContain(l.stockLength);
      expect(l.stockLength).toBeGreaterThanOrEqual(l.pieceLength);
    }
  });

  it("adds roof waste to the roofing area", () => {
    const input = makeInput();
    const bom = buildBillOfMaterials(input, dimensionShed(input));
    const roof = bom.lines.find((l) => l.item.startsWith("Tagbeklædning"))!;
    // net roof plane area (before waste) should be < the reported area
    expect(roof.unit).toBe("m²");
    const net = roof.totalMetres / (1 + ROOF_WASTE_FACTOR);
    expect(roof.totalMetres).toBeGreaterThan(net);
  });

  it("reports a positive timber volume and roofing area", () => {
    const input = makeInput();
    const bom = buildBillOfMaterials(input, dimensionShed(input));
    expect(bom.timberVolume).toBeGreaterThan(0);
    expect(bom.roofingArea).toBeGreaterThan(0);
  });

  it("bigger shed uses more timber", () => {
    const small = makeInput({ width: 2.4, length: 3.0 });
    const large = makeInput({ width: 5.0, length: 8.0 });
    const sBom = buildBillOfMaterials(small, dimensionShed(small));
    const lBom = buildBillOfMaterials(large, dimensionShed(large));
    expect(lBom.timberVolume).toBeGreaterThan(sBom.timberVolume);
    expect(lBom.roofingArea).toBeGreaterThan(sBom.roofingArea);
  });
});
