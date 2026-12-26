import { describe, expect, it } from "vitest";
import { dimensionBracing } from "../bracing";
import { dimensionShed } from "../dimension";
import { computeLoads } from "../loads";
import { postUse, tallestPost } from "../post";
import { addRoofLoad, buildShedFrame, combine, deadLoad } from "../sim/shedframe";
import { snowTest } from "../sim/skeleton";
import type { CalcInput } from "../types";

const make = (
  g: Partial<CalcInput["geometry"]> = {},
  roofing: CalcInput["material"]["roofing"] = "tagpap",
): CalcInput => ({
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
  material: { roofing, strengthClass: "C24" },
});

describe("posts", () => {
  it("adds compression to bending as EN 1995-1-1 (6.23) says", () => {
    // 45 × 120, 2.4 m, M = 1 kNm and N = 2 kN of own weight.
    // Strong axis: λ = 69.3, λrel = 1.175, k = 1.278, kc = 0.561.
    // Wind and weight, kmod 1.1: fcd = 17.77, fmd = 20.31 · 1.0456 = 21.23 N/mm².
    const use = postUse(make(), { Mw: 1, Ng: 2, Ns: 0, Nw: 0 }, 2.4, 45, 120);
    const bend = (1.5e6 / 108000) / 21.23;
    const push = 2400 / 5400 / (0.561 * 17.77);
    expect(use).toBeCloseTo(bend + push, 2);
  });

  it("counts the roof load and the pull when wind lifts the roof", () => {
    const f = { Mw: 0.8, Ng: 1, Ns: 0, Nw: 0 };
    const use = (o: Partial<typeof f>) => postUse(make(), { ...f, ...o }, 2.4, 45, 120);
    expect(use({ Ns: 30 })).toBeGreaterThan(use({}));
    expect(use({ Nw: 20 })).toBeGreaterThan(use({}));
  });

  it("needs a larger post under a heavy, wide roof than the wind alone does", () => {
    const post = dimensionShed(make({ width: 4 })).members.post;
    expect(post.NEd!).toBeGreaterThan(5);
    expect(post.combinedUtil!).toBeGreaterThan(post.bendingUtil);
    const wide = dimensionShed(make({ width: 12, postSpacing: 4 }, "tegl")).members.post;
    expect(wide.NEd!).toBeGreaterThan(5 * post.NEd!);
  });

  it("uses the high side's height on monopitch roofs", () => {
    const mono = make({ roofType: "mono" });
    expect(tallestPost(mono)).toBeCloseTo(2.4 + 4 * Math.tan(Math.PI / 9), 3);
    const post = dimensionShed(mono).members.post;
    const low = dimensionShed(make()).members.post;
    expect(post.span).toBeCloseTo(3.86, 2);
    expect(post.width * post.height).toBeGreaterThan(low.width * low.height);
  });
});

describe("hip rafters", () => {
  const cases: Array<[Partial<CalcInput["geometry"]>, CalcInput["material"]["roofing"]]> = [
    [{}, "tagpap"],
    [{ width: 5, length: 8, roofPitch: 25 }, "tegl"],
    [{ width: 5, length: 3, roofPitch: 25 }, "tegl"],
    [{ rafterSpacing: 0.3 }, "tegl"],
  ];

  it("exist only on hip roofs, and are at least as deep as the other rafters", () => {
    expect(dimensionShed(make()).members.hipRafter).toBeUndefined();
    for (const [g, roofing] of cases) {
      const m = dimensionShed(make({ ...g, roofType: "hip" }, roofing)).members;
      expect(m.hipRafter!.ok).toBe(true);
      expect(m.hipRafter!.height).toBeGreaterThanOrEqual(m.rafter.height);
    }
  });

  it("agree with the 3D frame, and pass its snow test at the norm load", () => {
    for (const [g, roofing] of cases) {
      const input = make({ ...g, roofType: "hip" }, roofing);
      const loads = computeLoads(input);
      const r = dimensionShed(input);
      const model = buildShedFrame(
        input,
        r,
        dimensionBracing(input, loads, {
          braceType: "timber_diagonal",
          bracedBaysLong: 2,
          bracedBaysGable: 2,
        }),
        { skin: "battens" },
      );
      const snow = model.frame.emptyLoad();
      addRoofLoad(model, snow, loads.snow);
      const load = combine(model, [
        [deadLoad(model), 1.2],
        [snow, 1.5],
      ]);
      const s = model.frame.solve(load);
      let M = 0;
      let N = 0;
      model.frame.elements.forEach((e, a) => {
        if (e.group !== "gratspaer") return;
        N = Math.max(N, -s.N[a]);
        for (const t of [0, 0.5, 1])
          M = Math.max(M, Math.abs(model.frame.moment(s, load, a, t)[0]));
      });
      const hip = r.members.hipRafter!;
      expect(M / hip.MEd).toBeGreaterThan(0.85);
      expect(M / hip.MEd).toBeLessThan(1.08);
      expect(N).toBeLessThan(hip.NEd!);
      expect(snowTest(model, loads.snow).hipUse).toBeLessThan(1);
    }
  });
});
