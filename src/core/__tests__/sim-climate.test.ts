import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { dimensionFoundation } from "../foundation";
import { computeLoads } from "../loads";
import { Airflow } from "../sim/airflow";
import { condensationTest, decodeWeather } from "../sim/condensation";
import {
  GUTTERS,
  gutterTest,
  modelCapacity,
  outletHead,
  pipeCapacity,
  standardCapacity,
} from "../sim/gutter";
import { soilTest } from "../sim/soil";
import {
  daylight,
  daylightFactor,
  polygonArea,
  sunPatch,
  sunPosition,
} from "../sim/solar";
import { liftOffWind, windLift, type Doors, type WindDirection } from "../sim/windlift";
import type { CalcInput } from "../types";

const input: CalcInput = {
  geometry: {
    roofType: "saddle",
    width: 4,
    length: 6,
    wallHeight: 2.4,
    roofPitch: 20,
    rafterSpacing: 0.6,
    postSpacing: 2,
  },
  site: { terrain: "II", basicWindVelocity: 24, groundSnowLoad: 1, serviceClass: 2 },
  material: { roofing: "tagpap", strengthClass: "C24" },
};
const foundation = dimensionFoundation(input, computeLoads(input), {
  soil: "firm_sand",
  bracedBaysLong: 2,
});
const data = (name: string) => readFileSync(new URL(`../../data/${name}`, import.meta.url));

describe("wind lift", () => {
  const lift = (dir: WindDirection, doors: Doors = "shut", wind = 24) =>
    windLift(input, foundation, 2, wind, "II", dir, doors);

  it("the worst direction gives the uplift the footings were sized for", () => {
    const worst = (k: "corner" | "middle") =>
      Math.max(lift("long")[k]!.uplift, lift("gable")[k]!.uplift);
    expect(worst("corner")).toBeCloseTo(foundation.corner.uplift, 6);
    expect(worst("middle")).toBeCloseTo(foundation.intermediate.uplift, 6);
  });

  it("doors open to the wind lift more, doors open in the lee less", () => {
    expect(lift("gable", "windward").worst).toBeGreaterThan(lift("gable").worst);
    expect(lift("gable", "leeward").worst).toBeLessThan(lift("gable").worst);
  });

  it("finds the wind at which a post lifts", () => {
    const v = liftOffWind((w) => lift("long", "shut", w));
    expect(lift("long", "shut", v).worst).toBeCloseTo(1, 6);
  });
});

describe("soil", () => {
  it("gives the bearing pressure of the main calculation and sinks more in soft soil", () => {
    const side = foundation.intermediate.side;
    const sand = soilTest(input, foundation, "firm_sand", side, 1);
    expect(sand.middle!.pressure).toBeCloseTo(foundation.intermediate.bearingPressure, 6);
    const clay = soilTest(input, foundation, "clay_soft", side, 1);
    expect(clay.middle!.settlement).toBeGreaterThan(5 * sand.middle!.settlement);
  });
});

describe("sun", () => {
  it("stands where it should at midsummer, midwinter and equinox", () => {
    // Highest point = 90° − 56° ± 23.45°.
    const noon = (d: number) =>
      Math.max(...Array.from({ length: 80 }, (_, k) => sunPosition(d, 11 + k / 20).altitude));
    expect(noon(172)).toBeCloseTo(57.4, 0);
    expect(noon(355)).toBeCloseTo(10.6, 0);
    expect(noon(81)).toBeCloseTo(34, 0);
    const mid = daylight(172);
    expect(mid.rise).toBeGreaterThan(4.3);
    expect(mid.rise).toBeLessThan(4.7);
    expect(mid.set).toBeGreaterThan(21.9);
    expect(mid.set).toBeLessThan(22.3);
  });

  const w = { width: 1, height: 0.6, sill: 1.5, roomDepth: 4, roomLength: 6 };
  it("throws a patch as large as the window's height over tan(altitude)", () => {
    // Sun straight ahead of the window, 45° up: the patch is 1 × 0.6 m.
    const s = Math.SQRT1_2;
    const patch = sunPatch({ east: 0, north: -s, up: s, altitude: 45, azimuth: 180 }, 180, w);
    expect(polygonArea(patch)).toBeCloseTo(0.6, 6);
    expect(Math.min(...patch.map((p) => p.x))).toBeCloseTo(1.5, 6);
  });
  it("morning sun in a south window falls towards the west", () => {
    // Looking out to the south, left is east, so west is negative.
    const patch = sunPatch(sunPosition(172, 11), 180, w);
    expect(patch.length).toBeGreaterThan(2);
    expect(Math.max(...patch.map((p) => p.y))).toBeLessThan(0.5);
    expect(sunPatch(sunPosition(172, 11), 0, w)).toEqual([]);
  });
  it("gives less daylight further from the window", () => {
    expect(daylightFactor(w, 1, 0)).toBeGreaterThan(2 * daylightFactor(w, 3, 0));
  });
});

describe("gutter", () => {
  it("matches the worked example in HR Wallingford SR 620 (150 mm, 12.5 m: 1.81 l/s)", () => {
    const size = { label: "", radius: 0.075, pipe: 0.1 };
    expect(standardCapacity({ size, length: 12.5, slope: 0, leaves: 0 }) * 1000).toBeCloseTo(
      1.81,
      2,
    );
  });
  it("uses the outlet and pipe formulas of EN 12056-3", () => {
    // Weir flow: Q = D·h^1.5/7500 with D = 100 mm and h = 25 mm gives 1.667 l/s.
    expect(outletHead((100 * 25 ** 1.5) / 7500 / 1000, 0.1)).toBeCloseTo(0.025, 6);
    // Simplified form for f = 0.33: 5.0e-5 · d^2.667.
    const size = { label: "", radius: 0.05, pipe: 0.075 };
    expect(pipeCapacity(size) * 1000).toBeCloseTo(5e-5 * 75 ** 2.667, 1);
  });
  const s = { size: GUTTERS.small, length: 6, slope: 2, leaves: 0 };
  it("leaves in the outlet make it run over sooner, more slope later", () => {
    expect(modelCapacity({ ...s, leaves: 0.85 })).toBeLessThan(0.6 * modelCapacity(s));
    expect(modelCapacity({ ...s, slope: 8 })).toBeGreaterThan(modelCapacity(s));
  });
  it("runs over exactly from the rain it says", () => {
    const { rainLimit } = gutterTest(50, 12, s);
    expect(gutterTest(rainLimit * 0.99, 12, s).over).toBe(0);
    expect(gutterTest(rainLimit * 1.05, 12, s).over).toBeGreaterThan(0);
  });
});

describe("condensation", () => {
  const weather = decodeWeather(new Uint8Array(data("vejr-2019.bin")));
  const run = (o = {}, i = input) =>
    condensationTest(i, weather, { airChange: 4, insulation: 0, moisture: 1, ...o });
  it("has a plausible Danish year of weather", () => {
    const mean = weather.temperature.reduce((a, b) => a + b, 0) / weather.temperature.length;
    expect(mean).toBeGreaterThan(8);
    expect(mean).toBeLessThan(11);
  });
  it("agrees with the finer reference model for the standard shed (1550 h, index 1.84)", () => {
    const r = run();
    expect(Math.abs(r.roofHours - 1550)).toBeLessThan(80);
    expect(Math.abs(r.steelHours - 731)).toBeLessThan(60);
    expect(r.mould).toBeCloseTo(1.84, 1);
  });
  it("insulation dries the roof, more moisture wets it", () => {
    expect(run({ insulation: 50 }).roofHours).toBeLessThan(run().roofHours);
    expect(run({ moisture: 5 }).mould).toBeGreaterThan(run().mould);
  });
  it("stays stable for thin steel roofs and high air change", () => {
    const steel = { ...input, material: { ...input.material, roofing: "staaltag" as const } };
    for (const airChange of [0.5, 20]) {
      const r = run({ airChange }, steel);
      expect(Number.isFinite(r.mould)).toBe(true);
      expect(r.humidity).toBeGreaterThan(50);
      expect(r.humidity).toBeLessThan(100);
    }
  });
});

describe("airflow", () => {
  const air = new Airflow(new Uint8Array(data("luftstroem.bin")).buffer as ArrayBuffer);
  const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
  it("blows in from the windward side and stands still inside the shed", () => {
    expect(air.velocity("long", 7, 3, 0)[0]).toBeLessThan(-0.8);
    expect(air.velocity("gable", 0, 3, -7)[2]).toBeGreaterThan(0.8);
    expect(Math.abs(air.velocity("long", 0, 1, 0)[0])).toBeLessThan(0.05);
  });
  it("presses on the windward wall and sucks on the roof and in the lee", () => {
    expect(mean(air.pressure("long", 2))).toBeGreaterThan(0.4);
    expect(mean(air.pressure("long", 3))).toBeLessThan(-0.2);
    expect(mean([...air.pressure("long", 0), ...air.pressure("long", 1)])).toBeLessThan(-0.3);
    expect(mean(air.pressure("gable", 4))).toBeGreaterThan(0.4);
  });
});
