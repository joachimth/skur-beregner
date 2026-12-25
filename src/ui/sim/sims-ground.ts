import * as THREE from "three";
import {
  SOIL_LABEL,
  dimensionFoundation,
  type FoundationResult,
  type SoilType,
} from "../../core/foundation";
import { computeLoads } from "../../core/loads";
import { deriveFrame } from "../../core/geometry";
import { soilTest } from "../../core/sim/soil";
import {
  liftOffWind,
  windLift,
  type Doors,
  type WindDirection,
} from "../../core/sim/windlift";
import type { TerrainCategory } from "../../core/types";
import { arrow, buildShell, pointAlong } from "./shell";
import { empty, type Stage } from "./stage";
import {
  COLOR,
  fmt,
  levelOf,
  pct,
  type Level,
  type Readout,
  type SimContext,
  type Simulation,
} from "./types";

const levelColor = (l: Level) => COLOR[l];

/** Places of the footings: corner or middle, both long walls. */
function posts(ctx: SimContext) {
  const g = ctx.input.geometry;
  const zs = deriveFrame(g).postXs;
  return [-1, 1].flatMap((side) =>
    zs.map((z, i) => ({
      x: (side * g.width) / 2,
      z: z - g.length / 2,
      corner: i === 0 || i === zs.length - 1,
    })),
  );
}

/** See-through ground with the footings in it. */
function ground(ctx: SimContext, side: { corner: number; middle: number }) {
  const g = ctx.input.geometry;
  const group = new THREE.Group();
  const depth = ctx.foundation.footingDepth;
  const pad = 1.1;
  const box = new THREE.Mesh(
    new THREE.BoxGeometry(g.width + 2 * pad, depth + 0.7, g.length + 2 * pad),
    new THREE.MeshLambertMaterial({
      color: 0x9b8462,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  box.position.y = -(depth + 0.7) / 2 - 0.01;
  group.add(box);
  const blocks = posts(ctx).map((p) => {
    const s = p.corner ? side.corner : side.middle;
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(s, depth, s),
      new THREE.MeshLambertMaterial({ color: 0xa8a49b }),
    );
    m.position.set(p.x, -depth / 2, p.z);
    group.add(m);
    return { ...p, mesh: m, side: s, depth };
  });
  return { group, blocks };
}

const TERRAINS: Array<[TerrainCategory, string]> = [
  ["0", "Kyst"],
  ["I", "Fladt åbent land"],
  ["II", "Landbrug, få huse"],
  ["III", "Forstad, landsby, skov"],
  ["IV", "By"],
];

export const upliftSim: Simulation = {
  id: "vindloeft",
  group: "Vind, sne og jord",
  title: "Test vindløft",
  intro: "Skru op for vinden, og se, hvornår den kan løfte stolperne op af jorden.",
  notes: [
    "Regnet med samme formler som fundamenterne øverst: 1,5 på vindens kraft og 0,9 på vægten, der holder igen.",
    "Åbne døre er regnet som en stor åbning i den gavl, de sidder i. Vind ind ad dørene presser taget op indefra.",
    "Kun fundamenternes og skurets vægt er regnet med. Stolpesko, bolte og samlinger skal kunne klare det samme træk.",
  ],
  controls: (ctx) => [
    {
      kind: "slider",
      id: "wind",
      label: "Basisvindhastighed",
      min: 10,
      max: 40,
      step: 1,
      value: ctx.input.site.basicWindVelocity,
      format: (v) => `${v} m/s`,
    },
    {
      kind: "choice",
      id: "terrain",
      label: "Terræn",
      options: TERRAINS,
      value: ctx.input.site.terrain,
    },
    {
      kind: "choice",
      id: "dir",
      label: "Vinden blæser mod",
      options: [
        ["long", "Langsiden"],
        ["gable", "Gavlen"],
      ],
      value: "long",
    },
    {
      kind: "choice",
      id: "doors",
      label: "Døre",
      options: [
        ["shut", "Lukkede"],
        ["windward", "Åbne mod vinden"],
        ["leeward", "Åbne i læ"],
      ],
      value: "shut",
    },
  ],
  start: (stage: Stage) => {
    const g = new THREE.Group();
    stage.root.add(g);
    let seen = "";
    return {
      update(ctx, v): Readout {
        const geo = ctx.input.geometry;
        const dir = v.dir as WindDirection;
        const doors = v.doors as Doors;
        const test = (wind: number) =>
          windLift(
            ctx.input,
            ctx.foundation,
            ctx.bracedBaysLong,
            wind,
            v.terrain as TerrainCategory,
            dir,
            doors,
          );
        const r = test(v.wind as number);
        const limit = liftOffWind(test);
        const cl = levelOf(r.corner.util);
        const ml = r.middle ? levelOf(r.middle.util) : "ok";

        empty(g);
        const shell = buildShell(geo, { doorsOpen: doors === "shut" ? 0 : 1.5 });
        const { group, blocks } = ground(ctx, {
          corner: ctx.foundation.corner.side,
          middle: ctx.foundation.intermediate.side,
        });
        // Lift the whole shed a little once a post gives way.
        const rise = Math.min(0.5, Math.max(0, r.worst - 1) * 0.9);
        shell.group.position.y = rise;
        for (const b of blocks) {
          const level = b.corner ? cl : ml;
          const util = b.corner ? r.corner.util : (r.middle?.util ?? 0);
          (b.mesh.material as THREE.MeshLambertMaterial).color.set(levelColor(level));
          if (util > 1) b.mesh.position.y += rise;
        }
        g.add(shell.group, group);
        const lift = r.roofLift / (geo.width * geo.length);
        const len = Math.min(2.2, lift * 1.1);
        if (len > 0.12)
          for (const fx of [-0.28, 0.28])
            for (const fz of [-0.35, 0, 0.35]) {
              const a = arrow(len, "#ec4647");
              const x = fx * geo.width;
              const z = fz * geo.length;
              a.position.set(x, shell.roofY(x, z) + rise + 0.05, z);
              g.add(a);
            }
        // Open doors sit in the gable at -z, so the wind comes from there or from behind.
        const from = dir === "long" ? 0 : doors === "leeward" ? 1 : -1;
        const push = 0.4 + r.gust * 0.035;
        for (const at of [-0.3, 0, 0.3]) {
          const a = arrow(push, "#2370cd", 0.045);
          if (from === 0) {
            a.position.set(-geo.width / 2 - push - 0.4, geo.wallHeight / 2, at * geo.length);
            pointAlong(a, new THREE.Vector3(1, 0, 0));
          } else {
            a.position.set(at * geo.width, geo.wallHeight * 0.75, from * (geo.length / 2 + push + 0.9));
            pointAlong(a, new THREE.Vector3(0, 0, -from));
          }
          g.add(a);
        }
        const key = JSON.stringify(geo);
        if (key !== seen) {
          seen = key;
          stage.frameShed(geo.width, shell.shape.ridgeHeight + 1, geo.length, 3.9);
        }

        const part = (p: { uplift: number; hold: number; util: number }, l: string, level: Level) => ({
          value: pct(p.util),
          label: `${l}: ${fmt(p.uplift)} kN løfter, ${fmt(p.hold)} kN holder igen`,
          level,
        });
        return {
          level: levelOf(r.worst),
          status:
            r.worst > 1
              ? `Vinden løfter mere, end vægten holder. Det sker fra cirka ${fmt(limit, 0)} m/s.`
              : `Vægten holder skuret nede. Med disse valg løfter det først fra cirka ${fmt(limit, 0)} m/s.`,
          cells: [
            part(r.corner, "Hjørnestolper", cl),
            ...(r.middle ? [part(r.middle, "Mellemstolper", ml)] : []),
            { value: `${fmt(r.gust, 0)} m/s`, label: "i vindstødene ved taget" },
            { value: `${fmt(r.roofLift)} kN`, label: `løft i hele taget (cirka ${fmt(r.roofLift * 102, 0)} kg)` },
          ],
          legend: [
            { color: "#ec4647", label: "Vindens løft" },
            { color: "#2370cd", label: "Vindens retning" },
            { color: COLOR.ok, label: "Fundament holder" },
            { color: COLOR.bad, label: "Fundament løftes" },
          ],
        };
      },
    };
  },
};

const SOILS = Object.entries(SOIL_LABEL) as Array<[SoilType, string]>;

export const soilSim: Simulation = {
  id: "jordbund",
  group: "Vind, sne og jord",
  title: "Test jordbund",
  intro: "Prøv en anden jord eller et mindre fundament, og se, hvor meget det trykker og synker.",
  notes: [
    "Synkningen er regnet med typiske tal for jordens stivhed. Din egen jord kan være mange gange blødere eller fastere, så brug den til at sammenligne.",
    "Et stort fundament med samme tryk synker mere end et lille, fordi det trykker dybere ned.",
    "Vindens løft er ikke med her. Det er tit løftet, der bestemmer, hvor stort fundamentet skal være.",
  ],
  controls: (ctx) => [
    {
      kind: "choice",
      id: "soil",
      label: "Jord",
      options: SOILS,
      value: ctx.soil,
    },
    {
      kind: "slider",
      id: "side",
      label: "Fundamentets side",
      min: 0.2,
      max: 1.2,
      step: 0.05,
      value: Math.max(ctx.foundation.corner.side, ctx.foundation.intermediate.side),
      format: (v) => `${fmt(v, 2)} m`,
    },
    {
      kind: "slider",
      id: "snow",
      label: "Snelast på jorden",
      min: 0,
      max: 3,
      step: 0.1,
      value: ctx.input.site.groundSnowLoad,
      format: (v) => `${fmt(v)} kN/m²`,
    },
  ],
  start: (stage) => {
    const g = new THREE.Group();
    stage.root.add(g);
    let seen = "";
    return {
      update(ctx, v): Readout {
        const geo = ctx.input.geometry;
        const soil = v.soil as SoilType;
        const side = v.side as number;
        // The largest wind lift on a post, to say when the size is too small for that.
        const sized: FoundationResult = dimensionFoundation(
          ctx.input,
          computeLoads(ctx.input),
          { soil, bracedBaysLong: ctx.bracedBaysLong },
        );
        const r = soilTest(ctx.input, ctx.foundation, soil, side, v.snow as number);
        const worst = Math.max(r.corner.util, r.middle?.util ?? 0);
        const needs = Math.max(sized.corner.side, sized.intermediate.count ? sized.intermediate.side : 0);

        empty(g);
        const { group, blocks } = ground(ctx, { corner: side, middle: side });
        const shell = buildShell(geo, { glassWalls: true });
        g.add(shell.group, group);
        const big = 100;
        for (const b of blocks) {
          const f = b.corner ? r.corner : (r.middle ?? r.corner);
          const sink = Math.min(0.55, f.settlement * big);
          b.mesh.position.y -= sink;
          // Pressure spreads out below the footing and fades with depth.
          for (let i = 0; i < 4; i++) {
            const w = b.side * (1 + 0.45 * i);
            const m = new THREE.Mesh(
              new THREE.BoxGeometry(w, 0.13, w),
              new THREE.MeshBasicMaterial({
                color: levelColor(levelOf(f.util)),
                transparent: true,
                opacity: Math.min(0.75, 0.15 + f.util * 0.6) / (1 + 0.9 * i),
                depthWrite: false,
              }),
            );
            m.position.set(b.x, -b.depth - sink - 0.08 - i * 0.14, b.z);
            g.add(m);
          }
        }
        const key = JSON.stringify(geo);
        if (key !== seen) {
          seen = key;
          stage.frameShed(geo.width, shell.shape.ridgeHeight, geo.length, 0.8);
        }
        const cell = (f: typeof r.corner, l: string) => [
          {
            value: pct(f.util),
            label: `af jordens bæreevne under ${l} (${fmt(f.pressure, 0)} kN/m²)`,
            level: levelOf(f.util),
          },
          { value: `${fmt(f.settlement * 1000, f.settlement < 0.001 ? 2 : 1)} mm`, label: `synker ${l}` },
        ];
        const tilted = r.tilt < 300;
        return {
          level: tilted && worst <= 1 ? "warn" : levelOf(worst),
          status:
            worst > 1
              ? "Fundamentet trykker hårdere, end denne jord er regnet til at bære."
              : side + 1e-6 < needs
                ? `Jorden kan bære det, men vindens løft kræver ${fmt(needs, 2)} m.`
                : "Jorden kan bære det, og fundamentet er stort nok til vindens løft.",
          cells: [
            ...cell(r.corner, "hjørnerne"),
            ...(r.middle ? cell(r.middle, "mellemstolperne") : []),
            ...(r.middle
              ? [
                  {
                    value: r.tilt > 5000 ? "Næsten ingen" : `1:${fmt(r.tilt, 0)}`,
                    label: "skævhed mellem to stolper (grænse 1:300)",
                    level: tilted ? ("bad" as Level) : ("ok" as Level),
                  },
                ]
              : []),
          ],
          legend: [
            { color: COLOR.ok, label: "Under 85 % af bæreevnen" },
            { color: COLOR.warn, label: "85–100 %" },
            { color: COLOR.bad, label: "Over 100 %" },
          ],
          caption: `Synkningen er tegnet ${big} gange større, end den er.`,
        };
      },
    };
  },
};
