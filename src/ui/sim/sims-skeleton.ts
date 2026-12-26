import * as THREE from "three";
import {
  ROOF_SKIN,
  SNOW_KINDS,
  buildShedFrame,
  tieRemovalOrder,
  type RoofSkin,
  type ShedFrameOptions,
  type SnowKind,
} from "../../core/sim/shedframe";
import { deriveFrame } from "../../core/geometry";
import { leanTest, snowCapacity, snowTest, tieTest } from "../../core/sim/skeleton";
import {
  enlarge,
  frameMesh,
  restOutline,
  roofLayer,
  useColor,
  type Shown,
} from "./framemesh";
import { arrow, groundPlane, pointAlong } from "./shell";
import { empty, type Stage } from "./stage";
import {
  COLOR,
  fmt,
  levelOf,
  pct,
  type Readout,
  type SimContext,
  type Simulation,
  type Values,
} from "./types";

const mm = (m: number) => `${fmt(m * 1000, m < 0.01 ? 1 : 0)} mm`;
const wood = (group: string) =>
  group === "stiver" || group === "bindbjaelke" ? "#9c7439" : COLOR.wood;
const USE_LEGEND = [
  { color: COLOR.ok, label: "Under 85 % af styrken" },
  { color: COLOR.warn, label: "85–100 %" },
  { color: COLOR.bad, label: "Over 100 %" },
  { color: COLOR.wood, label: "Ikke målt her" },
];
const caption = (k: number, fallen = false) =>
  fallen
    ? "Når skelettet giver efter, viser billedet kun, hvilken vej det går. Stregerne viser skelettet uden last."
    : k > 1.5
    ? `Bevægelserne er tegnet ${Math.round(k)} gange større, end de er. Stregerne viser skelettet uden last.`
    : "Bevægelserne er tegnet omtrent, som de er. Stregerne viser skelettet uden last.";
const NOT_CHECKED =
  "Bolte, søm og beslag er kun regnet som fjedre med en typisk stivhed. Om de holder, er ikke regnet efter.";

/** Everything that is redrawn on each change, in one group. */
function layer(stage: Stage): THREE.Group {
  const g = new THREE.Group();
  stage.root.add(g);
  return g;
}

function model(ctx: SimContext, o: ShedFrameOptions) {
  return buildShedFrame(ctx.input, ctx.result, ctx.bracing, o);
}

function frameCamera(stage: Stage, ctx: SimContext, seen: { key: string }, theta: number) {
  const g = ctx.input.geometry;
  const key = [g.width, g.length, g.wallHeight, g.roofPitch, g.roofType].join();
  if (key === seen.key) return;
  seen.key = key;
  const rise =
    (g.roofType === "saddle" || g.roofType === "hip" ? g.width / 2 : g.width) *
    Math.tan((g.roofPitch * Math.PI) / 180);
  stage.frameShed(g.width, g.wallHeight + rise, g.length, theta);
}

export const snowSim: Simulation = {
  id: "sne",
  group: "Vind, sne og jord",
  title: "Test snelast",
  intro: "Læg mere og mere sne på taget, og se spær og remme bøje.",
  notes: [
    "Kræfter og bøjning er regnet i en model af hele skelettet med de dimensioner, beregneren har valgt. Styrken er regnet med sikkerhed: 1,5 på sne og 1,2 på egenvægt.",
    "Grænsen for bøjning er spændvidden delt med 300. Beregneren øverst bruger enklere formler og kan derfor give lidt andre tal.",
    NOT_CHECKED,
  ],
  controls: () => [
    {
      kind: "slider",
      id: "depth",
      label: "Sne på taget",
      min: 0,
      max: 150,
      step: 5,
      value: 40,
      format: (v) => `${v} cm`,
    },
    {
      kind: "choice",
      id: "kind",
      label: "Slags sne",
      options: Object.entries(SNOW_KINDS).map(([k, v]) => [k, v.label]),
      value: "settled",
    },
    {
      kind: "choice",
      id: "sides",
      label: "Hvor ligger den?",
      options: [
        ["both", "Hele taget"],
        ["one", "Kun den ene side"],
      ],
      value: "both",
    },
  ],
  start: (stage) => {
    stage.root.add(groundPlane(22));
    const g = layer(stage);
    const seen = { key: "" };
    let known = { key: "", capacity: 0 };
    return {
      update(ctx: SimContext, v: Values): Readout {
        const kind = SNOW_KINDS[v.kind as SnowKind];
        const depth = (v.depth as number) / 100;
        const m = model(ctx, { skin: "battens" });
        const oneSide = v.sides === "one" && m.ridge.length > 0;
        const share = oneSide ? 0 : 1;
        const r = snowTest(m, depth * kind.weight, share);
        const key = JSON.stringify([ctx.input, share, ctx.bracing]);
        if (key !== known.key) known = { key, capacity: snowCapacity(m, share) };
        const limit = (known.capacity / kind.weight) * 100;

        empty(g);
        const shown: Shown = { model: m, solution: r.solution, load: r.load };
        const { factor } = enlarge(r.solution, 30, 0.7);
        g.add(
          restOutline(m),
          frameMesh(shown, factor, (a, group) =>
            group === "spaer" || group === "gratspaer" || group === "rem" || group === "bindbjaelke"
              ? useColor(r.use[a])
              : wood(group),
          ),
        );
        if (depth > 0)
          g.add(
            roofLayer(shown, factor, (side) => (oneSide && side === 0 ? 0 : depth), {
              color: COLOR.snow,
              opacity: 0.72,
            }),
          );
        frameCamera(stage, ctx, seen, 0.75);

        const level = levelOf(r.worst);
        return {
          level,
          status:
            limit < 1
              ? "Tagets egen vægt når allerede en grænse, før der kommer sne."
              : r.worst > 1
              ? `En grænse er overskredet. Den nås ved cirka ${Math.floor(limit)} cm af denne slags sne.`
              : `Skelettet er inden for grænserne. Den første nås ved cirka ${Math.floor(limit)} cm af denne slags sne.`,
          cells: [
            {
              value: pct(r.rafterUse),
              label: "af spærenes styrke",
              level: levelOf(r.rafterUse),
            },
            ...(ctx.input.geometry.roofType === "hip"
              ? [
                  {
                    value: pct(r.hipUse),
                    label: "af gratspærenes styrke",
                    level: levelOf(r.hipUse),
                  },
                ]
              : []),
            {
              value: pct(r.plateUse),
              label: "af remmenes styrke",
              level: levelOf(r.plateUse),
            },
            {
              value: mm(r.rafterSag),
              label: `bøjer spærene (grænse ${mm(r.rafterLimit)})`,
              level: levelOf(r.rafterSag / r.rafterLimit),
            },
            {
              value: mm(r.plateSag),
              label: `bøjer remmene (grænse ${mm(r.plateLimit)})`,
              level: levelOf(r.plateSag / r.plateLimit),
            },
            {
              value: `${fmt((ctx.loads.snow / kind.weight) * 100, 0)} cm`,
              label: `svarer til normens snelast (${fmt(ctx.loads.snow, 2)} kN/m²)`,
            },
          ],
          legend: USE_LEGEND,
          caption: caption(factor),
        };
      },
    };
  },
};

export const tieSim: Simulation = {
  id: "bindbjaelker",
  group: "Skelet",
  title: "Fjern bindbjælker",
  intro: "Tag bindbjælkerne væk en efter en, og se væggene blive skubbet ud.",
  notes: [
    "Modellen regner med, at skoene i stolpernes bund giver efter, når de bliver bøjet for meget, og at væggene skubbes hårdere, jo mere de hælder.",
    "Grænsen er væghøjden delt med 300. Hvor stift tagfladen holder igen, afhænger af pladerne og sømmene og er et skøn.",
    NOT_CHECKED,
  ],
  unavailable: (ctx) =>
    ctx.result.thrust
      ? null
      : "Pulttag og fladt tag har ingen bindbjælker, for spærene skubber ikke væggene ud. Vælg sadeltag eller valmtag øverst for at prøve.",
  controls: (ctx) => {
    const n = deriveFrame(ctx.input.geometry).rafterCount;
    return [
      {
        kind: "slider",
        id: "gone",
        label: "Bindbjælker fjernet",
        min: 0,
        max: n,
        step: 1,
        value: Math.min(5, n),
        format: (v) => `${v} af ${n}`,
      },
      {
        kind: "slider",
        id: "depth",
        label: "Sammensunken sne på taget",
        min: 0,
        max: 100,
        step: 5,
        value: 40,
        format: (v) => `${v} cm`,
      },
      {
        kind: "choice",
        id: "skin",
        label: "Tagflade",
        options: Object.entries(ROOF_SKIN).map(([k, s]) => [k, s.label]),
        value: "battens",
      },
    ];
  },
  start: (stage) => {
    stage.root.add(groundPlane(22));
    const g = layer(stage);
    const seen = { key: "" };
    return {
      update(ctx, v): Readout {
        const m = model(ctx, {
          removedTies: v.gone as number,
          skin: v.skin as RoofSkin,
        });
        const depth = (v.depth as number) / 100;
        const r = tieTest(m, depth * SNOW_KINDS.settled.weight);
        const use = r.push / r.limit;
        const fallen = !r.solution.stable;
        empty(g);
        const shown: Shown = { model: m, solution: r.solution, load: r.load };
        const { factor } = enlarge(r.solution, 10, 0.95);
        const gone = new Set(tieRemovalOrder(m.ties.length).slice(0, v.gone as number));
        g.add(
          restOutline(m),
          frameMesh(shown, factor, (a, group) => {
            if (group !== "spaer") return wood(group);
            const pair = m.rafters.findIndex((p) => p.some((s) => s.includes(a)));
            return gone.has(pair) ? "#b08d57" : COLOR.wood;
          }),
        );
        if (depth > 0)
          g.add(
            roofLayer(shown, factor, () => depth, { color: COLOR.snow, opacity: 0.6 }),
          );
        frameCamera(stage, ctx, seen, 0.3);
        const left = m.ties.length - (v.gone as number);
        return {
          level: fallen ? "bad" : levelOf(use),
          status: fallen
            ? "Taget synker sammen: væggene bliver ved med at skride ud, uden at noget stopper dem."
            : use > 1
              ? `Væggene skubbes ${mm(r.push)} ud. Det er over grænsen på ${mm(r.limit)}.`
              : `Væggene flytter sig ${mm(r.push)}. Grænsen er ${mm(r.limit)}.`,
          cells: [
            {
              value: fallen ? "Giver efter" : mm(r.push),
              label: "skubbes væggen ud foroven",
              level: fallen ? "bad" : levelOf(use),
            },
            { value: fallen ? "–" : mm(r.ridgeSag), label: "synker kippen" },
            {
              value: left && !fallen ? `${fmt(r.tieForce)} kN` : "–",
              label: "trækker i den hårdest belastede bindbjælke",
            },
            { value: `${left}`, label: "bindbjælker tilbage" },
          ],
          caption: caption(factor, fallen),
        };
      },
    };
  },
};

export const braceSim: Simulation = {
  id: "afstivning",
  group: "Skelet",
  title: "Prøv afstivning",
  intro: "Se skuret hælde i blæst med og uden skråstivere.",
  notes: [
    "Modellen har kun tømmer, skråstivere og tagflade med. Beklædningen er regnet med til at holde hver stolpe lige, men ikke til at holde hele væggen oprejst.",
    "Vinden er sat til at trykke med 0,8 på siden mod vinden og suge med 0,5 på læsiden. Suget opad i taget er med på sadeltag og valmtag. Grænsen er væghøjden delt med 300.",
    "Fundamenterne er regnet som helt faste. Blød jord giver en større hældning.",
    NOT_CHECKED,
  ],
  controls: () => [
    {
      kind: "slider",
      id: "gust",
      label: "Vindstød",
      min: 0,
      max: 45,
      step: 1,
      value: 31,
      format: (v) => `${v} m/s`,
    },
    {
      kind: "choice",
      id: "dir",
      label: "Vinden blæser mod",
      options: [
        ["x", "Langsiden"],
        ["z", "Gavlen"],
      ],
      value: "x",
    },
    { kind: "toggle", id: "gable", label: "Skråstivere i gavlene", value: true },
    { kind: "toggle", id: "long", label: "Skråstivere i langsiderne", value: true },
    {
      kind: "choice",
      id: "skin",
      label: "Tagflade",
      options: Object.entries(ROOF_SKIN).map(([k, s]) => [k, s.label]),
      value: "plywood",
    },
  ],
  start: (stage) => {
    stage.root.add(groundPlane(22));
    const g = layer(stage);
    const wind = layer(stage);
    const seen = { key: "" };
    return {
      update(ctx, v): Readout {
        const dir = v.dir as "x" | "z";
        const m = model(ctx, {
          braceGable: v.gable as boolean,
          braceLong: v.long as boolean,
          skin: v.skin as RoofSkin,
        });
        const gust = v.gust as number;
        const r = leanTest(m, gust, dir);
        const fallen = !r.solution.stable;
        const use = r.lean / r.limit;
        empty(g);
        empty(wind);
        const shown: Shown = { model: m, solution: r.solution, load: r.load };
        const { factor } = enlarge(r.solution, 40, 1.2);
        g.add(
          restOutline(m),
          frameMesh(shown, factor, (_, group) => wood(group)),
        );
        const geo = ctx.input.geometry;
        if (gust > 0) {
          const L = 0.5 + gust * 0.045;
          for (const at of [-0.35, 0, 0.35])
            for (const y of [0.35, 0.8]) {
              const a = arrow(L, "#2370cd");
              const h = geo.wallHeight * y;
              if (dir === "x") {
                a.position.set(-geo.width / 2 - L - 0.25, h, at * geo.length);
                pointAlong(a, new THREE.Vector3(1, 0, 0));
              } else {
                a.position.set(at * geo.width, h, -geo.length / 2 - L - 0.25);
                pointAlong(a, new THREE.Vector3(0, 0, 1));
              }
              wind.add(a);
            }
        }
        frameCamera(stage, ctx, seen, 2.2);
        const matters = dir === "x" ? v.gable : v.long;
        const other = dir === "x" ? "gavlene" : "langsiderne";
        return {
          level: fallen ? "bad" : levelOf(use),
          status: !r.standsAlone
            ? "Skelettet kan ikke bære sin egen vægt, heller ikke uden vind. Taget er for fladt eller for bredt."
            : fallen
            ? `Skuret vælter. ${matters ? "Vinden er stærkere, end skelettet kan stå imod." : `Når vinden blæser her, er det skråstiverne i ${other}, der skal holde.`}`
            : use > 1
              ? `Skuret hælder ${mm(r.lean)}. Det er over grænsen på ${mm(r.limit)}.`
              : `Skuret hælder ${mm(r.lean)}. Grænsen er ${mm(r.limit)}.`,
          cells: [
            {
              value: !r.standsAlone ? "Falder" : fallen ? "Vælter" : mm(r.lean),
              label: "hælder væggen midt på skuret",
              level: fallen ? "bad" : levelOf(use),
            },
            {
              value: fallen ? "–" : mm(r.cornerLean),
              label: "hælder hjørnerne",
              level: fallen ? undefined : levelOf(r.cornerLean / r.limit),
            },
            { value: `${fmt(r.windForce)} kN`, label: "skubber vinden i alt" },
            {
              value: fallen || !matters ? "–" : `${fmt(r.braceForce)} kN`,
              label: "i den hårdest belastede skråstiver",
            },
          ],
          legend: [{ color: "#2370cd", label: "Vindens retning" }],
          caption: caption(factor, fallen),
        };
      },
    };
  },
};
