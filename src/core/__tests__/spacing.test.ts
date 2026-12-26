import { describe, expect, it } from "vitest";
import { dimensionShed } from "../dimension";
import { drawCrossSection } from "../drawings";
import { dimensionFoundation } from "../foundation";
import { deriveFrame } from "../geometry";
import type { CalcInput } from "../types";

const make = (g: Partial<CalcInput["geometry"]> = {}): CalcInput => ({
  geometry: {
    roofType: "saddle",
    width: 4,
    length: 6,
    wallHeight: 2.4,
    roofPitch: 20,
    rafterSpacing: 0.6,
    postSpacing: 2,
    ...g,
  },
  site: { terrain: "II", basicWindVelocity: 24, groundSnowLoad: 1, serviceClass: 2 },
  material: { roofing: "tagpap", strengthClass: "C24" },
});
const moved = (i: CalcInput) =>
  dimensionShed(i).notes.filter((n) => n.includes("fordeles jævnt på længden"));

describe("real spacing of posts and rafters", () => {
  it("is the length divided into the whole bays that are drawn", () => {
    const f = deriveFrame(make({ length: 4.9 }).geometry);
    expect(f.postCount).toBe(3);
    expect(f.postSpacing).toBeCloseTo(2.45, 6);
    expect(f.postSpacing).toBeCloseTo(f.postXs[1] - f.postXs[0], 2);
    expect(f.rafterSpacing).toBeCloseTo(4.9 / 8, 6);
  });

  it("sizes the wall plate and the posts for it, exactly as if it had been typed in", () => {
    const uneven = dimensionShed(make({ length: 4.9 }));
    const typed = dimensionShed(make({ length: 4.9, postSpacing: 2.45, rafterSpacing: 4.9 / 8 }));
    expect(uneven.members).toEqual(typed.members);
    expect(uneven.thrust).toEqual(typed.thrust);
    expect(uneven.members.wallPlate.span).toBeCloseTo(2.45, 6);
    expect(uneven.members.wallPlate.height).toBeGreaterThan(
      dimensionShed(make()).members.wallPlate.height,
    );
  });

  it("loads the footings with the real distance between the posts", () => {
    const footing = (i: CalcInput) =>
      dimensionFoundation(i, dimensionShed(i).loads, { soil: "firm_sand" });
    expect(footing(make({ length: 4.9 }))).toEqual(
      footing(make({ length: 4.9, postSpacing: 2.45 })),
    );
  });

  it("carries more per rafter when they end up further apart", () => {
    // 4 m with 1.2 m asked for gives 3 bays of 1.33 m.
    const wide = dimensionShed(make({ roofType: "mono", width: 3, length: 4, rafterSpacing: 1.2 }));
    const even = dimensionShed(make({ roofType: "mono", width: 3, length: 4.8, rafterSpacing: 1.2 }));
    expect(wide.members.batten.span).toBeCloseTo(4 / 3, 6);
    expect(wide.members.rafter.wEd).toBeGreaterThan(1.09 * even.members.rafter.wEd);
  });

  it("tells the user only when it differs from what they typed", () => {
    expect(moved(make())).toEqual([]);
    const notes = moved(make({ length: 4.9 }));
    expect(notes).toHaveLength(2);
    expect(notes[1]).toContain("2.45 m mellem sig, ikke 2.00 m");
  });

  it("shows the real rafter spacing on the drawing", () => {
    const i = make({ length: 4.9 });
    expect(drawCrossSection(i.geometry, dimensionShed(i))).toContain("c/c 613 mm");
  });
});
