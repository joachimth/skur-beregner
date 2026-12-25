import * as THREE from "three";
import {
  Airflow,
  FACES,
  FLOW_TOWARDS,
  type FlowDirection,
} from "../../core/sim/airflow";
import { condensationTest, decodeWeather, type Weather } from "../../core/sim/condensation";
import { GUTTERS, gutterTest, type GutterSetup } from "../../core/sim/gutter";
import { SNOW_KINDS, buildShedFrame } from "../../core/sim/shedframe";
import { leanTest } from "../../core/sim/skeleton";
import {
  isSummerTime,
  daylight,
  daylightFactor,
  overcastLux,
  polygonArea,
  sunHours,
  sunPatch,
  sunPosition,
} from "../../core/sim/solar";
import { isDuopitch, type ShedGeometry } from "../../core/types";
import { gutterChart, monthChart } from "./figures";
import { Flakes, Rain } from "./particles";
import { arrow, buildShell, groundPlane, pointAlong, type Shell } from "./shell";
import { empty, type Stage } from "./stage";
import { COLOR, fmt, levelOf, type Readout, type Simulation } from "./types";

const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const MONTHS = ["januar", "februar", "marts", "april", "maj", "juni", "juli", "august", "september", "oktober", "november", "december"];
function dateOf(day: number): string {
  let d = day;
  let m = 0;
  while (d > DAYS[m]) d -= DAYS[m++];
  return `${d}. ${MONTHS[m]}`;
}
const clock = (h: number) => {
  const m = Math.round(h * 60);
  return `${String(Math.floor(m / 60) % 24).padStart(2, "0")}.${String(m % 60).padStart(2, "0")}`;
};
const COMPASS: Array<[string, string]> = [
  ["0", "Nord"],
  ["45", "Nordøst"],
  ["90", "Øst"],
  ["135", "Sydøst"],
  ["180", "Syd"],
  ["225", "Sydvest"],
  ["270", "Vest"],
  ["315", "Nordvest"],
];

export const sunSim: Simulation = {
  id: "sol",
  group: "Klima",
  title: "Følg solen",
  intro: "Vælg dag og klokkeslæt, og se skyggen og solpletten på gulvet flytte sig.",
  notes: [
    "Solens gang er beregnet for midten af Danmark (56° nord). Klokken er dansk tid med sommertid fra slutningen af marts til slutningen af oktober.",
    "Beregneren har ingen vinduer, så der er sat ét på 1,0 × 0,6 m i den ene langside. Taget er taget af i billedet, men det kaster stadig skygge.",
    "Dagslyset er et skøn for gråvejr. Nabohuse og træer er ikke regnet med.",
  ],
  controls: () => [
    {
      kind: "slider",
      id: "day",
      label: "Dag",
      min: 1,
      max: 365,
      step: 1,
      value: 172,
      format: dateOf,
    },
    {
      kind: "slider",
      id: "clock",
      label: "Klokken",
      min: 4,
      max: 22.5,
      step: 0.25,
      value: 14,
      format: clock,
    },
    {
      kind: "choice",
      id: "facing",
      label: "Vinduet vender mod",
      options: COMPASS,
      value: "180",
    },
  ],
  start: (stage) => {
    const field = groundPlane(24, 0xc9c4a0);
    stage.root.add(field);
    const g = new THREE.Group();
    stage.root.add(g);
    let seen = "";
    return {
      update(ctx, v): Readout {
        const geo = ctx.input.geometry;
        const day = v.day as number;
        const facing = Number(v.facing);
        const win = {
          width: Math.min(1, geo.length * 0.5),
          height: 0.6,
          sill: Math.max(0.6, geo.wallHeight - 0.9),
          roomDepth: geo.width,
          roomLength: geo.length,
        };
        const sun = sunPosition(day, v.clock as number);
        const light = daylight(day);
        const patch = sunPatch(sun, facing, win);
        const area = polygonArea(patch);
        const hours = sunHours(day, facing, win);
        const df = daylightFactor(win, geo.width / 2, 0);
        const lux = (overcastLux(sun.altitude) * df) / 100;

        empty(g);
        const key = JSON.stringify(geo);
        const shell = buildShell(geo, { hideRoof: true, window: win });
        g.add(shell.group);
        const floor = new THREE.Mesh(
          new THREE.PlaneGeometry(geo.width, geo.length),
          new THREE.MeshLambertMaterial({ color: 0x8d8376 }),
        );
        floor.rotation.x = -Math.PI / 2;
        floor.position.y = 0.005;
        g.add(floor);
        // World axes: +x is out through the window. Looking out, left is -z.
        const f = (facing * Math.PI) / 180;
        const out = sun.east * Math.sin(f) + sun.north * Math.cos(f);
        const left = -sun.east * Math.cos(f) + sun.north * Math.sin(f);
        const reach = Math.max(geo.width, geo.length) + 4;
        if (sun.up > 0) {
          const d = 30;
          stage.sun.position.set(out * d, Math.max(0.4, sun.up * d), -left * d);
          const low = Math.min(1, sun.altitude / 12);
          stage.sun.color.setRGB(1, 0.72 + 0.26 * low, 0.45 + 0.47 * low);
          stage.sun.intensity = 3.4 * Math.min(1, 0.25 + sun.altitude / 14);
          stage.sky.intensity = 1.5 + 0.5 * low;
          stage.sky.color.set(0xdfeaf6);
          stage.shadows(reach + 2);
        } else {
          stage.sun.intensity = 0;
          stage.sky.intensity = 0.9;
          stage.sky.color.set(0x9fb0d0);
        }
        if (area > 0.002) {
          const s = new THREE.Shape(patch.map((p) => new THREE.Vector2(p.x, p.y)));
          const m = new THREE.Mesh(
            new THREE.ShapeGeometry(s),
            new THREE.MeshBasicMaterial({ color: 0xffd76a, side: THREE.DoubleSide }),
          );
          // Shape x → away from the wall (-x), shape y → -z.
          m.matrixAutoUpdate = false;
          m.matrix.set(-1, 0, 0, geo.width / 2, 0, 0, 0, 0.02, 0, -1, 0, 0, 0, 0, 0, 1);
          g.add(m);
        }
        const north = arrow(1.3, COLOR.bad, 0.045);
        // North: out-component cos f, left-component sin f.
        const nx = Math.cos(f);
        const nz = -Math.sin(f);
        const r = Math.hypot(geo.width, geo.length) / 2 + 1.3;
        north.position.set(nx * r, 0.08, nz * r);
        pointAlong(north, new THREE.Vector3(nx, 0, nz));
        g.add(north);
        if (key !== seen) {
          seen = key;
          stage.frameShed(geo.width + 4, shell.shape.ridgeHeight, geo.length + 3, 2.6, 0.72);
        }

        const up = sun.altitude > 0;
        const at = COMPASS[Math.round(sun.azimuth / 45) % 8][1].toLowerCase();
        return {
          level: "info",
          status: !up
            ? "Solen er under horisonten."
            : area > 0.01
              ? `Solen står i ${at} og lyser på ${fmt(area)} m² af gulvet.`
              : `Solen står i ${at} og når ikke gulvet gennem vinduet lige nu.`,
          cells: [
            { value: `${fmt(Math.max(0, sun.altitude), 0)}°`, label: "står solen over horisonten" },
            { value: `${clock(light.rise)}–${clock(light.set)}`, label: "er solen oppe" },
            { value: `${fmt(hours)} t`, label: "med sol på gulvet, hvis det er klart hele dagen" },
            { value: `${fmt(df)} %`, label: "af dagslyset når midt i skuret i gråvejr" },
            { value: `${fmt(Math.round(lux / 10) * 10, 0)} lux`, label: "midt i skuret nu i gråvejr (200 er fint til let arbejde)" },
          ],
          legend: [
            { color: "#ffd76a", label: "Sol på gulvet" },
            { color: COLOR.bad, label: "Pilen peger mod nord" },
          ],
          caption: `Klokken er ${isSummerTime(day) ? "sommertid" : "vintertid"}. Taget er skjult i billedet.`,
        };
      },
    };
  },
};

const roofToGutter = (g: ShedGeometry) =>
  (isDuopitch(g.roofType) ? g.width / 2 : g.width) * g.length;

export const gutterSim: Simulation = {
  id: "tagrende",
  group: "Klima",
  title: "Test tagrende",
  intro: "Lad det regne, og læg blade i afløbet. Hvornår løber renden over?",
  notes: [
    "Rendens og nedløbets kapacitet er regnet efter formlerne i EN 12056-3. Vandets højde i renden er regnet for sig ud fra vandets bevægelse, og det laveste tal bruges.",
    "Hvilken regn du skal regne med, står i DS 432 og hos kommunen. Den regn er ikke lagt ind, så brug tallet til at sammenligne render, ikke som en færdig dimensionering.",
    "Regnen er regnet som faldende lige ned på taget. Blade dækker en del af hullet i afløbet.",
  ],
  controls: () => [
    {
      kind: "slider",
      id: "rain",
      label: "Regn",
      min: 0,
      max: 300,
      step: 5,
      value: 60,
      format: (v) => `${v} mm i timen`,
    },
    {
      kind: "slider",
      id: "leaves",
      label: "Blade i afløbet",
      min: 0,
      max: 95,
      step: 5,
      value: 0,
      format: (v) => `${v} % dækket`,
    },
    {
      kind: "slider",
      id: "slope",
      label: "Rendens fald",
      min: 0,
      max: 10,
      step: 1,
      value: 2,
      format: (v) => `${v} mm pr. meter`,
    },
    {
      kind: "choice",
      id: "size",
      label: "Størrelse",
      options: Object.entries(GUTTERS).map(([k, v]) => [k, v.label]),
      value: "small",
    },
  ],
  start: (stage) => {
    stage.root.add(groundPlane(24, 0xb4b694));
    const g = new THREE.Group();
    stage.root.add(g);
    const over = new THREE.Group();
    stage.root.add(over);
    let seen = "";
    let rain: Rain | null = null;
    let shell: Shell | null = null;
    let share = 0;
    let spill: { drops: THREE.Points; x: number; y: number; z: number } | null = null;
    return {
      update(ctx, v): Readout {
        const geo = ctx.input.geometry;
        const size = GUTTERS[v.size as keyof typeof GUTTERS];
        const setup: GutterSetup = {
          size,
          length: geo.length,
          slope: v.slope as number,
          leaves: (v.leaves as number) / 100,
        };
        const area = roofToGutter(geo);
        const r = gutterTest(v.rain as number, area, setup);
        share = (v.rain as number) / 300;
        const key = JSON.stringify([geo, v.size]);
        if (key !== seen) {
          seen = key;
          empty(g);
          shell = buildShell(geo, { overhang: 0.1 });
          g.add(shell.group);
          const x = geo.width / 2 + 0.1 + size.radius;
          const y = geo.wallHeight - 0.1 * Math.tan((geo.roofPitch * Math.PI) / 180) + 0.02;
          const mat = () => new THREE.MeshLambertMaterial({ color: 0x4b5157, side: THREE.DoubleSide });
          const trough = new THREE.Mesh(
            new THREE.CylinderGeometry(size.radius, size.radius, geo.length + 0.2, 20, 1, true, 0, Math.PI),
            mat(),
          );
          trough.rotation.set(Math.PI / 2, Math.PI / 2, 0, "YXZ");
          trough.rotation.set(-Math.PI / 2, 0, 0);
          trough.rotateY(Math.PI / 2);
          trough.position.set(x, y, 0);
          const pipe = new THREE.Mesh(
            new THREE.CylinderGeometry(size.pipe / 2, size.pipe / 2, y, 14),
            mat(),
          );
          pipe.position.set(x, (y - size.radius) / 2, geo.length / 2 - 0.1);
          g.add(trough, pipe);
          rain = new Rain(1600, {
            x: geo.width / 2 + 1.2,
            y: shell.shape.ridgeHeight + 1.6,
            z: geo.length / 2 + 1.2,
          });
          g.add(rain.mesh);
          stage.frameShed(geo.width, shell.shape.ridgeHeight + 0.4, geo.length, 0.45);
        }
        rain?.step(0, share, [0, 0], shell!.roofY);
        empty(over);
        spill = null;
        if (r.over > 0) {
          const n = Math.round(Math.min(900, 160 + (r.over / r.capacity) * 700));
          const pos = new Float32Array(n * 3);
          const x = geo.width / 2 + 0.1 + 2 * size.radius + 0.02;
          for (let i = 0; i < n; i++) {
            pos[3 * i] = x + Math.random() * 0.08;
            pos[3 * i + 1] = Math.random() * geo.wallHeight;
            pos[3 * i + 2] = (Math.random() - 0.5) * geo.length;
          }
          const b = new THREE.BufferGeometry();
          b.setAttribute("position", new THREE.BufferAttribute(pos, 3));
          const drops = new THREE.Points(
            b,
            new THREE.PointsMaterial({ color: COLOR.water, size: 0.055 }),
          );
          drops.frustumCulled = false;
          over.add(drops);
          spill = { drops, x, y: geo.wallHeight, z: geo.length };
        }
        const cause = {
          gutter: "Det er renden, der sætter grænsen.",
          outlet: "Det er afløbet, der sætter grænsen.",
          pipe: "Det er nedløbsrøret, der sætter grænsen.",
        }[r.limitedBy];
        const use = r.flow / r.capacity;
        return {
          level: levelOf(use),
          status:
            r.over > 0
              ? `Renden løber over. ${cause}`
              : `Renden kan følge med. Den løber først over ved cirka ${fmt(Math.floor(r.rainLimit / 5) * 5, 0)} mm i timen.`,
          cells: [
            { value: `${fmt(r.flow, 2)} l/s`, label: `løber af ${fmt(area, 0)} m² tag` },
            {
              value: `${fmt(r.capacity, 2)} l/s`,
              label: `kan renden tage. ${cause}`,
              level: levelOf(use),
            },
            {
              value: `${fmt(Math.max(...r.depths) * 1000, 0)} mm`,
              label: `står vandet højest (renden er ${fmt(size.radius * 1000, 0)} mm dyb)`,
            },
            {
              value: `${fmt(r.over * 60, 0)} l`,
              label: "løber ud over kanten i minuttet",
              level: r.over > 0 ? "bad" : undefined,
            },
          ],
          caption: "DMI kalder det skybrud, når der falder over 15 mm på en halv time. Korte byger kan være langt kraftigere.",
          figure: gutterChart(r, setup),
        };
      },
      frame(_, dt) {
        if (shell) rain?.step(dt, share, [0, 0], shell.roofY);
        if (spill) {
          const a = spill.drops.geometry.attributes.position as THREE.BufferAttribute;
          for (let i = 0; i < a.count; i++) {
            // Faster the further it has fallen.
            const y = a.getY(i) - dt * (0.6 + 2.6 * Math.sqrt(Math.max(0, spill.y - a.getY(i))));
            a.setY(i, y < 0 ? spill.y : y);
          }
          a.needsUpdate = true;
        }
      },
    };
  },
};

async function load(url: URL): Promise<ArrayBuffer> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Kunne ikke hente data (${r.status})`);
  return r.arrayBuffer();
}

const MOULD = [
  "ingen skimmel",
  "kun spor, der ses i mikroskop",
  "lidt skimmel, der ses i mikroskop",
  "synlig skimmel nogle steder",
  "tydelig skimmel",
  "meget skimmel",
  "dækket af skimmel",
];

export const dewSim: Simulation = {
  id: "kondens",
  group: "Klima",
  title: "Undgå kondens",
  intro: "Prøv mere luft, isolering eller mindre fugt, og se, hvor ofte det drypper fra taget.",
  notes: [
    "Regnet time for time med vejret i Østjylland i 2019 (NASA POWER). Året er kørt to gange, så træet når at tage fugt til sig.",
    "Modellen er enkel: ét rum, tagets og væggenes gennemsnit og typiske tal for træ. Brug den til at sammenligne valg. Den lover ikke et tørt skur.",
    "Skimmel er regnet med VTT's skimmelindeks for rent fyrretræ, hvor 3 er synlig skimmel. Isoleringen er regnet uden utætheder og fugt inde i den. Den skal have dampspærre og ventilation.",
  ],
  controls: () => [
    {
      kind: "slider",
      id: "air",
      label: "Udluftning",
      min: 0.5,
      max: 20,
      step: 0.5,
      value: 4,
      format: (v) => `${fmt(v)} luftskift i timen`,
    },
    {
      kind: "slider",
      id: "insulation",
      label: "Isolering under taget",
      min: 0,
      max: 150,
      step: 10,
      value: 0,
      format: (v) => `${v} mm`,
    },
    {
      kind: "slider",
      id: "water",
      label: "Fugt fra ting i skuret",
      min: 0,
      max: 8,
      step: 0.5,
      value: 1,
      format: (v) => `${fmt(v)} liter i døgnet`,
    },
  ],
  start: async (stage) => {
    const weather: Weather = decodeWeather(
      new Uint8Array(await load(new URL("../../data/vejr-2019.bin", import.meta.url))),
    );
    stage.root.add(groundPlane(22));
    const g = new THREE.Group();
    stage.root.add(g);
    let seen = "";
    let drops: { y: Float32Array; top: Float32Array; at: THREE.InstancedMesh; x: Float32Array; z: Float32Array } | null = null;
    const place = new THREE.Matrix4();
    const put = () => {
      if (!drops) return;
      for (let i = 0; i < drops.y.length; i++) {
        place.makeTranslation(drops.x[i], drops.y[i], drops.z[i]);
        drops.at.setMatrixAt(i, place);
      }
      drops.at.instanceMatrix.needsUpdate = true;
    };
    return {
      update(ctx, v): Readout {
        const geo = ctx.input.geometry;
        const r = condensationTest(ctx.input, weather, {
          airChange: v.air as number,
          insulation: v.insulation as number,
          moisture: v.water as number,
        });
        empty(g);
        const shell = buildShell(geo, { glassWalls: true });
        shell.roof.traverse((o) => {
          const m = (o as THREE.Mesh).material as THREE.MeshLambertMaterial | undefined;
          if (!m) return;
          m.transparent = true;
          m.opacity = 0.35;
          m.depthWrite = false;
        });
        g.add(shell.group);
        // As many drops as there are wet hours: one for each eight.
        const n = Math.min(700, Math.round(r.roofHours / 8));
        const at = new THREE.InstancedMesh(
          new THREE.SphereGeometry(0.035, 8, 6),
          new THREE.MeshLambertMaterial({ color: COLOR.water }),
          Math.max(1, n),
        );
        at.count = n;
        at.frustumCulled = false;
        drops = {
          at,
          x: new Float32Array(n),
          y: new Float32Array(n),
          z: new Float32Array(n),
          top: new Float32Array(n),
        };
        for (let i = 0; i < n; i++) {
          // Even spread that stays put when the sliders move.
          const x = (((i * 0.754877) % 1) - 0.5) * geo.width * 0.96;
          const z = (((i * 0.569841) % 1) - 0.5) * geo.length * 0.96;
          drops.x[i] = x;
          drops.z[i] = z;
          drops.top[i] = drops.y[i] = shell.roofY(x, z) - 0.12;
          // A few are on their way down.
          if (i % 9 === 0) drops.y[i] *= ((i * 0.618) % 1) as number;
        }
        put();
        g.add(at);
        const key = JSON.stringify(geo);
        if (key !== seen) {
          seen = key;
          stage.frameShed(geo.width, shell.shape.ridgeHeight, geo.length, 0.7);
        }
        const mould = Math.min(6, Math.floor(r.mould + 0.05));
        const level = r.mould >= 3 ? "bad" : r.mould >= 2 ? "warn" : "ok";
        return {
          level,
          status:
            r.mould >= 3
              ? "Så fugtigt kan der komme synlig skimmel under taget."
              : r.mould >= 2
                ? "Der er risiko for lidt skimmel under taget. Det ses endnu ikke med det blotte øje."
                : r.roofHours > 0
                  ? "Risikoen for synlig skimmel er lav, men taget bliver stadig vådt indefra nogle nætter."
                  : "Risikoen for synlig skimmel er lav, og taget holder sig tørt indefra.",
          cells: [
            { value: `${r.roofHours} t`, label: "om året er taget vådt på indersiden" },
            { value: `${r.steelHours} t`, label: "om året dugger koldt værktøj af stål" },
            { value: fmt(r.mould), label: `skimmelindeks: ${MOULD[mould]}`, level },
            { value: `${fmt(r.humidity, 0)} %`, label: "luftfugtighed i gennemsnit" },
          ],
          caption: "Hver dråbe står for otte timer om året med vand på indersiden af taget.",
          figure: monthChart(r.roof, "Timer med vand på indersiden af taget, måned for måned"),
        };
      },
      frame(_, dt) {
        if (!drops) return;
        for (let i = 0; i < drops.y.length; i += 9) {
          const fallen = drops.top[i] - drops.y[i];
          drops.y[i] -= dt * (0.15 + 3 * Math.sqrt(Math.max(0, fallen)));
          if (drops.y[i] < 0.03) drops.y[i] = drops.top[i];
        }
        put();
      },
    };
  },
};

/** The shed the airflow was solved for. */
const STANDARD: ShedGeometry = {
  roofType: "saddle",
  width: 4,
  length: 6,
  wallHeight: 2.4,
  roofPitch: 20,
  rafterSpacing: 0.6,
  postSpacing: 2,
};

/** Blue for suction, red for pressure, grey in between. */
function pressureColor(cp: number, c: THREE.Color): THREE.Color {
  const t = Math.max(-1, Math.min(1, cp / 0.9));
  c.set("#d9d9d9");
  return c.lerp(new THREE.Color(t < 0 ? "#2370cd" : "#d03b3c"), Math.abs(t));
}

export const airSim: Simulation = {
  id: "luftstroem",
  group: "Vind, sne og jord",
  title: "Vis luftstrøm",
  intro: "Se vinden dele sig om skuret, og hvor den trykker og suger.",
  notes: [
    "Luftstrømmen er regnet på forhånd for standardskuret på 4 × 6 m med sadeltag og 20° hældning. Den følger ikke dine mål.",
    "Det er gennemsnittet i jævn vind. Rigtige vindstød er kortere og kraftigere, og kanter får mere sug, end billedet viser. Derfor bruger beregneren normens tal og ikke disse.",
  ],
  controls: () => [
    {
      kind: "choice",
      id: "dir",
      label: "Vinden blæser mod",
      options: [
        ["long", "Langsiden"],
        ["gable", "Gavlen"],
        ["corner", "Hjørnet"],
      ],
      value: "long",
    },
    {
      kind: "slider",
      id: "wind",
      label: "Vind ved kippen",
      min: 5,
      max: 30,
      step: 1,
      value: 15,
      format: (v) => `${v} m/s`,
    },
  ],
  start: async (stage) => {
    const air = new Airflow(await load(new URL("../../data/luftstroem.bin", import.meta.url)));
    stage.root.add(groundPlane(22));
    const g = new THREE.Group();
    stage.root.add(g);
    const N = 420;
    const TAIL = 14;
    const trail = new Float32Array(N * TAIL * 3);
    const age = new Float32Array(N);
    const pos = new Float32Array(N * (TAIL - 1) * 6);
    const col = new Float32Array(N * (TAIL - 1) * 6);
    const b = new THREE.BufferGeometry();
    b.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    b.setAttribute("color", new THREE.BufferAttribute(col, 3));
    const lines = new THREE.LineSegments(b, new THREE.LineBasicMaterial({ vertexColors: true }));
    lines.frustumCulled = false;
    stage.root.add(lines);
    let dir: FlowDirection = "long";
    let speed = 15;
    let drawn = "";

    const born = (i: number, spread: boolean) => {
      const [dx, dz] = FLOW_TOWARDS[dir];
      const across = (Math.random() * 2 - 1) * 4.6;
      const back = spread ? 7.5 - Math.random() * 13 : 7.2;
      const x = -dx * back - dz * across;
      const z = -dz * back + dx * across;
      const y = 0.12 + Math.random() ** 1.4 * 4.6;
      for (let k = 0; k < TAIL; k++) trail.set([x, y, z], 3 * (i * TAIL + k));
      age[i] = Math.random() * 1.5;
    };
    const c = new THREE.Color();
    const slow = new THREE.Color("#8a8f96");
    const fast = new THREE.Color("#0e3d7e");
    const step = (dt: number) => {
      for (let i = 0; i < N; i++) {
        const h = 3 * i * TAIL;
        const v = air.velocity(dir, trail[h], trail[h + 1], trail[h + 2]);
        const s = Math.hypot(v[0], v[1], v[2]);
        age[i] += dt;
        if (s < 0.015 || age[i] > 12) {
          born(i, true);
          continue;
        }
        // Shown at a quarter of real speed, or it would only be a blur.
        const k = dt * speed * 0.25;
        const next = [trail[h] + v[0] * k, Math.max(0.03, trail[h + 1] + v[1] * k), trail[h + 2] + v[2] * k];
        trail.copyWithin(h + 3, h, h + 3 * (TAIL - 1));
        trail.set(next, h);
        c.copy(slow).lerp(fast, Math.min(1, s / 1.2));
        for (let q = 0; q < TAIL - 1; q++) {
          const at = 6 * (i * (TAIL - 1) + q);
          for (let m = 0; m < 6; m++) pos[at + m] = trail[h + 3 * q + m];
          for (const m of [0, 3]) col.set([c.r, c.g, c.b], at + m);
        }
      }
      b.attributes.position.needsUpdate = true;
      b.attributes.color.needsUpdate = true;
    };

    const paint = () => {
      empty(g);
      const shell = buildShell(STANDARD, { overhang: 0.185 });
      g.add(shell.group);
      const cc = new THREE.Color();
      FACES.forEach((f, n) => {
        const cp = air.pressure(dir, n);
        const p: number[] = [];
        const q: number[] = [];
        const at = (i: number, j: number) => {
          const u = i / (f.nu - 1);
          const w = j / (f.nv - 1);
          let x: number;
          let y: number;
          let z: number;
          if (f.name === "roof") {
            x = f.side * u * 2.185;
            z = -3.2 + w * 6.4;
            y = shell.roofY(x * 0.999, 0) + 0.015;
          } else if (f.name === "wall") {
            x = f.side * 2.02;
            z = -3 + u * 6;
            y = 0.03 + w * 2.34;
          } else {
            x = (u * 2 - 1) * 2;
            z = f.side * 3.07;
            y = 0.03 + w * (2.4 + (2 - Math.abs(x)) * Math.tan(Math.PI / 9) - 0.05);
          }
          p.push(x, y, z);
          pressureColor(cp[i * f.nv + j], cc);
          q.push(cc.r, cc.g, cc.b);
        };
        for (let i = 0; i < f.nu - 1; i++)
          for (let j = 0; j < f.nv - 1; j++)
            for (const [a, d] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]) at(i + a, j + d);
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
        geometry.setAttribute("color", new THREE.Float32BufferAttribute(q, 3));
        g.add(
          new THREE.Mesh(
            geometry,
            new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }),
          ),
        );
      });
    };
    stage.frameShed(5.5, 3.4, 7, 0.75);

    return {
      update(_, v): Readout {
        speed = v.wind as number;
        if (v.dir !== drawn) {
          drawn = v.dir as string;
          dir = v.dir as FlowDirection;
          paint();
          for (let i = 0; i < N; i++) born(i, true);
          for (let k = 0; k < 40; k++) step((0.02 * 15) / speed);
        }
        const all = FACES.map((f, i) => ({ f, cp: air.pressure(dir, i) }));
        const roof = all.filter((a) => a.f.name === "roof").flatMap((a) => a.cp);
        const mean = roof.reduce((s, x) => s + x, 0) / roof.length;
        const most = Math.max(...all.flatMap((a) => a.cp));
        const least = Math.min(...all.flatMap((a) => a.cp));
        const q = 0.5 * 1.25 * speed * speed;
        return {
          level: "info",
          status:
            mean < 0
              ? "Vinden trykker på siden, den rammer, og suger i taget og i læsiden."
              : "Vinden trykker på taget.",
          cells: [
            { value: `${fmt(Math.abs(mean) * q * 0.102, 1)} kg/m²`, label: "suger vinden i taget i gennemsnit" },
            { value: `${fmt(-least * q * 0.102, 1)} kg/m²`, label: "hvor den suger mest" },
            { value: `${fmt(most * q * 0.102, 1)} kg/m²`, label: "hvor den trykker mest" },
          ],
          legend: [
            { color: "#d03b3c", label: "Tryk ind mod skuret" },
            { color: "#d9d9d9", label: "Hverken eller" },
            { color: "#2370cd", label: "Sug væk fra skuret" },
          ],
          caption: "Billedet viser altid standardskuret på 4 × 6 m med sadeltag, ikke dine mål. Stregerne følger luften i cirka en fjerdedel af den rigtige fart, og mørke streger er hurtig luft.",
        };
      },
      frame: (_, dt) => step(dt),
    };
  },
};

/** A snow layer over every roof slope whose thickness can grow. */
function snowCover(shell: Shell) {
  const base: number[] = [];
  const top: number[] = [];
  const add = (p: THREE.Vector3, up: number) => {
    base.push(p.x, p.y, p.z);
    top.push(up);
  };
  for (const o of shell.roof.children) {
    const a = (o as THREE.Mesh).geometry.attributes.position;
    const at = (i: number) => new THREE.Vector3().fromBufferAttribute(a, i);
    // Slabs are stored as triangles 0-1-2 and 0-2-3.
    const edge = a.count === 6 ? [at(0), at(1), at(2), at(5)] : [at(0), at(1), at(2)];
    for (let i = 0; i < a.count; i++) add(at(i), 1);
    edge.forEach((p, i) => {
      const q = edge[(i + 1) % edge.length];
      for (const [v, up] of [[p, 0], [q, 0], [q, 1], [p, 0], [q, 1], [p, 1]] as const) add(v, up);
    });
  }
  const pos = new THREE.Float32BufferAttribute(base, 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", pos);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshLambertMaterial({ color: COLOR.snow, side: THREE.DoubleSide }),
  );
  mesh.frustumCulled = false;
  const grow = (h: number) => {
    top.forEach((up, i) => pos.setY(i, base[3 * i + 1] + 0.01 + up * h));
    pos.needsUpdate = true;
    geometry.computeVertexNormals();
  };
  return { mesh, grow };
}

export const weatherSim: Simulation = {
  id: "vejr",
  group: "Klima",
  title: "Vejrscener",
  intro: "Se skuret i regn, storm og sne.",
  notes: [
    "Det er mest for øjet. Regn og sne er tegnet og ikke regnet ud. I stormen er skurets hældning den, som Prøv afstivning regner ud, men tegnet meget større.",
  ],
  controls: () => [
    {
      kind: "choice",
      id: "scene",
      label: "Vejr",
      options: [
        ["rain", "Regn"],
        ["storm", "Storm"],
        ["snow", "Sne"],
      ],
      value: "rain",
    },
    {
      kind: "slider",
      id: "force",
      label: "Hvor meget",
      min: 1,
      max: 10,
      step: 1,
      value: 6,
      format: (v) => `${v} af 10`,
    },
  ],
  start: (stage: Stage) => {
    const field = groundPlane(22);
    stage.root.add(field);
    const g = new THREE.Group();
    stage.root.add(g);
    let shell: Shell | null = null;
    let rain: Rain | null = null;
    let flakes: Flakes | null = null;
    let cover: ReturnType<typeof snowCover> | null = null;
    let scene = "";
    let force = 6;
    let lean = 0;
    let seen = "";
    let fallen = 0;
    const doors: THREE.Object3D[] = [];
    return {
      update(ctx, v): Readout {
        const geo = ctx.input.geometry;
        const changed = v.scene !== scene;
        scene = v.scene as string;
        force = (v.force as number) / 10;
        const key = JSON.stringify([geo, scene]);
        if (key !== seen) {
          seen = key;
          empty(g);
          doors.length = 0;
          shell = buildShell(geo, {});
          g.add(shell.group);
          const box = {
            x: geo.width / 2 + 3,
            y: shell.shape.ridgeHeight + 2.4,
            z: geo.length / 2 + 3,
          };
          rain = flakes = cover = null;
          if (scene === "snow") {
            flakes = new Flakes(1500, box);
            g.add(flakes.mesh);
            cover = snowCover(shell);
            g.add(cover.mesh);
          } else {
            rain = new Rain(2200, box);
            g.add(rain.mesh);
          }
          if (changed || !fallen) stage.frameShed(geo.width, shell.shape.ridgeHeight, geo.length, 0.6);
          fallen = 0;
        }
        const mat = field.material as THREE.MeshLambertMaterial;
        mat.color.set(scene === "snow" ? 0xd3dde4 : scene === "storm" ? 0x8f9073 : 0xa3a583);
        stage.sky.intensity = scene === "snow" ? 2.5 : scene === "storm" ? 1.7 : 2;
        stage.sun.intensity = scene === "snow" ? 1.2 : 0.7;
        lean = 0;
        const gust = 10 + force * 25;
        if (scene === "storm") {
          const m = buildShedFrame(ctx.input, ctx.result, ctx.bracing);
          const r = leanTest(m, gust, "x");
          lean = r.solution.stable ? r.lean : 0.05;
        }
        const depth = Math.round(force * 40);
        const load = (depth / 100) * SNOW_KINDS.settled.weight;
        return {
          level: "info",
          status:
            scene === "rain"
              ? "Regnen løber ned ad taget. Prøv Test tagrende for at se, hvor meget en rende kan tage."
              : scene === "storm"
                ? `Vindstød på ${fmt(gust, 0)} m/s fra siden.`
                : `Sneen lægger sig, til der ligger ${depth} cm.`,
          cells:
            scene === "storm"
              ? [
                  { value: `${fmt(lean * 1000)} mm`, label: "hælder væggen midt på skuret, når det er afstivet" },
                  { value: `${fmt((0.5 * 1.25 * gust * gust) / 9.81, 0)} kg/m²`, label: "trykker vinden med" },
                ]
              : scene === "snow"
                ? [
                    { value: `${fmt(load * 102, 0)} kg/m²`, label: "vejer sammensunken sne i den dybde" },
                    { value: `${fmt(ctx.loads.snow * 102, 0)} kg/m²`, label: "er taget regnet til" },
                  ]
                : [
                    { value: `${fmt(force * 40, 0)} mm`, label: "regn i timen" },
                    { value: `${fmt((force * 40 * geo.width * geo.length) / 60, 0)} l`, label: "falder på taget i minuttet" },
                  ],
          caption: scene === "storm" ? "Skurets svaj er tegnet 30 gange større, end det er." : undefined,
        };
      },
      frame(time, dt) {
        if (!shell) return;
        const wind: [number, number] = scene === "storm" ? [4 + force * 9, 0] : [0.3, 0.1];
        rain?.step(dt, scene === "storm" ? 0.35 + force * 0.65 : force, wind, shell.roofY);
        if (scene === "storm") {
          // Gusts come and go; the shed leans with them. A shear, not a rotation.
          const gust = 0.65 + 0.25 * Math.sin(time * 1.7) + 0.1 * Math.sin(time * 5.3);
          const k = Math.min(0.35, lean * 30) * gust;
          const h = Math.max(1, shell.shape.ridgeHeight);
          shell.group.matrixAutoUpdate = false;
          shell.group.matrix.set(1, k / h, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
        }
        if (flakes && cover) {
          fallen = Math.min(1, fallen + dt / 14);
          const floor = shell.roofY;
          flakes.step(time, dt, 0.25 + force * 0.75, [0.5, 0.2], floor);
          cover.grow(fallen * force * 0.4);
        }
      },
    };
  },
};
