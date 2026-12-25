import { describe, expect, it } from "vitest";
import { dimensionBracing } from "../bracing";
import { dimensionShed } from "../dimension";
import { computeLoads } from "../loads";
import { Frame3D } from "../sim/frame3d";
import {
  addRoofLoad,
  buildShedFrame,
  deadLoad,
  windLoad,
  type ShedFrameOptions,
} from "../sim/shedframe";
import { leanTest, snowCapacity, snowTest, tieTest } from "../sim/skeleton";
import type { CalcInput, ShedGeometry } from "../types";

const input = (g: Partial<ShedGeometry> = {}): CalcInput => ({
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
const model = (i: CalcInput, o: ShedFrameOptions = {}, bays = 2) =>
  buildShedFrame(
    i,
    dimensionShed(i),
    dimensionBracing(i, computeLoads(i), {
      braceType: "timber_diagonal",
      bracedBaysLong: bays,
      bracedBaysGable: bays,
    }),
    o,
  );
const FIXED = { k: [1e9, 1e9, 1e9, 1e9, 1e9, 1e9], yieldX: 1e9, yieldZ: 1e9 };

describe("frame solver against hand formulas", () => {
  const E = 11e6;
  const b = 0.045;
  const h = 0.145;
  const I = (b * h ** 3) / 12;

  it("simply supported beam: 5qL⁴/384EI and qL²/8", () => {
    const f = new Frame3D();
    const i = f.node([0, 0, 0]);
    const j = f.node([4, 0, 0]);
    f.ground.push({ node: i, ...FIXED }, { node: j, ...FIXED });
    f.beam(i, j, b, h, E, "x", { up: [0, 1, 0], releaseStart: ["ry"], releaseEnd: ["ry"] });
    const load = f.emptyLoad();
    load.line[0] = [0, -1, 0];
    const s = f.solve(load);
    expect(f.displacement(s, load, 0, 0.5)[1]).toBeCloseTo((-5 * 4 ** 4) / (384 * E * I), 6);
    expect(Math.abs(f.moment(s, load, 0, 0.5)[0])).toBeCloseTo((4 * 4) / 8, 4);
  });

  it("cantilever with axial load leans more, close to the 1/(1 − P/Pcr) rule", () => {
    const H = 2.4;
    const P = 2;
    const pcr = (Math.PI ** 2 * E * I) / (2 * H) ** 2;
    const f = new Frame3D();
    const n = [0, 1, 2, 3, 4].map((k) => f.node([0, (H * k) / 4, 0]));
    f.ground.push({ node: n[0], ...FIXED });
    for (let k = 1; k < 5; k++) f.beam(n[k - 1], n[k], b, h, E, "x", { up: [1, 0, 0] });
    const load = f.emptyLoad();
    load.nodal[6 * n[4]] = 0.2;
    load.nodal[6 * n[4] + 1] = -P;
    const first = f.solve(load).u[6 * n[4]];
    const second = f.solve(load, { secondOrder: true }).u[6 * n[4]];
    expect(first).toBeCloseTo((0.2 * H ** 3) / (3 * E * I), 5);
    expect(second / first).toBeCloseTo(1 / (1 - P / pcr), 1);
    load.nodal[6 * n[4] + 1] = -1.2 * pcr;
    expect(f.solve(load, { secondOrder: true }).stable).toBe(false);
  });
});

describe("shed frame", () => {
  const roofs: Array<Partial<ShedGeometry>> = [
    {},
    { roofType: "mono", roofPitch: 10 },
    { roofType: "flat", roofPitch: 3 },
    { roofType: "hip", length: 8 },
    { width: 1.5, length: 1.5, wallHeight: 1.8, postSpacing: 0.6 },
    { width: 7, length: 12, postSpacing: 3, rafterSpacing: 0.9, roofPitch: 45 },
  ];
  for (const g of roofs)
    it(`ground reactions balance the loads: ${JSON.stringify(g)}`, () => {
      for (const bays of [1, 3]) {
        const m = model(input(g), {}, bays);
        const load = deadLoad(m);
        addRoofLoad(m, load, 0.8);
        const wind = windLoad(m, 20, "x");
        wind.line.forEach((q, a) => q.forEach((v, d) => (load.line[a][d] += v)));
        const s = m.frame.solve(load);
        expect(s.stable).toBe(true);
        const sum = m.frame.totalLoad(load);
        const back = m.frame.reaction(s);
        for (const d of [0, 1, 2]) expect(back[d] + sum[d]).toBeCloseTo(0, 2);
      }
    });

  it("snow on the plan area adds up", () => {
    const m = model(input());
    const load = m.frame.emptyLoad();
    addRoofLoad(m, load, 1);
    expect(m.frame.totalLoad(load)[1]).toBeCloseTo(-24, 6);
    // Hip roof: the whole plan area too, also when there are few rafters.
    for (const g of [{ length: 8 }, { width: 1.5, length: 1.5, rafterSpacing: 1.2 }]) {
      const h = model(input({ roofType: "hip", ...g }));
      const snow = h.frame.emptyLoad();
      addRoofLoad(h, snow, 1);
      const area = h.input.geometry.width * h.input.geometry.length;
      expect(-h.frame.totalLoad(snow)[1] / area).toBeCloseTo(1, 1);
    }
  });

  it("hip rafters carry more than the common rafters of the same size", () => {
    const r = snowTest(model(input({ roofType: "hip" }), { skin: "battens" }), 0.8);
    expect(r.hipUse).toBeGreaterThan(1.5 * r.rafterUse);
    expect(snowTest(model(input()), 0.8).hipUse).toBe(0);
  });

  it("the standard shed carries the snow load it is sized for, and more snow uses more", () => {
    const m = model(input(), { skin: "battens" });
    const at = (q: number) => snowTest(m, q);
    expect(at(0.8).worst).toBeLessThan(1);
    expect(at(1.6).rafterUse).toBeGreaterThan(at(0.8).rafterUse);
    const cap = snowCapacity(m);
    expect(at(cap * 0.98).worst).toBeLessThan(1);
    expect(at(cap * 1.03).worst).toBeGreaterThan(1);
  });

  it("walls spread as tie beams are taken away", () => {
    const i = input();
    const push = [0, 3, 5].map(
      (removedTies) => tieTest(model(i, { removedTies, skin: "battens" }), 0.8).push,
    );
    expect(push[0]).toBeLessThan(0.002);
    expect(push[1]).toBeGreaterThan(push[0]);
    expect(push[2]).toBeGreaterThan(push[1]);
    expect(tieTest(model(i, { removedTies: 11, skin: "battens" }), 0.8).solution.stable).toBe(
      false,
    );
  });

  it("the braces across the wind hold the shed up, the others do not", () => {
    const i = input();
    const lean = (o: ShedFrameOptions, dir: "x" | "z") => leanTest(model(i, o), 31, dir);
    expect(lean({}, "x").lean).toBeLessThan(0.008);
    expect(lean({ braceLong: false }, "x").solution.stable).toBe(true);
    expect(lean({ braceGable: false }, "x").solution.stable).toBe(false);
    expect(lean({ braceGable: false }, "z").solution.stable).toBe(true);
    expect(lean({ braceLong: false }, "z").solution.stable).toBe(false);
  });
});
