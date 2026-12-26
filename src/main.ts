// ============================================================================
// Skur-beregner — app entry. Wires the form to the calculation core, renders
// results, dimensioned 2D drawings and a rotatable 3D view. Recalculates live.
// ============================================================================

import "./ui/styles.css";
import { dimensionShed } from "./core/dimension";
import { drawAll } from "./core/drawings";
import { MIN_PITCH, computeLoads } from "./core/loads";
import {
  dimensionFoundation,
  SOIL_LABEL,
  type SoilType,
} from "./core/foundation";
import { dimensionBracing, type BraceType } from "./core/bracing";
import { adviceText, adviseShed } from "./core/advice";
import { buildBillOfMaterials, bomToCsv } from "./core/billofmaterials";
import { createThreeView, type ThreeHandle } from "./ui/three-view";
import type { SimPanel } from "./ui/sim/panel";
import type { SimContext } from "./ui/sim/types";
import type {
  CalcInput,
  RoofType,
  RoofingMaterial,
  StrengthClass,
  TerrainCategory,
} from "./core/types";

// Extra design inputs that aren't part of the pure CalcInput.
interface ExtraConfig {
  soil: SoilType;
  braceType: BraceType;
  bracedBaysLong: number;
  bracedBaysGable: number;
}
const extra: ExtraConfig = {
  soil: "firm_sand",
  braceType: "timber_diagonal",
  bracedBaysLong: 2,
  bracedBaysGable: 2,
};

// ---- Default state ----
const state: CalcInput = {
  geometry: {
    roofType: "saddle",
    width: 4,
    length: 6,
    wallHeight: 2.4,
    roofPitch: 20,
    rafterSpacing: 0.6,
    postSpacing: 2.0,
  },
  site: {
    terrain: "II",
    basicWindVelocity: 24,
    groundSnowLoad: 1.0,
    serviceClass: 2,
  },
  material: { roofing: "tagpap", strengthClass: "C24" },
};

let activeTab:
  | "cross"
  | "gable"
  | "side"
  | "plan"
  | "fundament"
  | "3d"
  | "bom" = "cross";
let three: ThreeHandle | null = null;
let simPanel: SimPanel | null = null;

const app = document.getElementById("app")!;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  html = "",
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (html) e.innerHTML = html;
  return e;
}

const ROOFINGS: Array<[RoofingMaterial, string]> = [
  ["tagpap", "Tagpap"],
  ["staaltag", "Ståltag / trapezplade"],
  ["fibercement", "Fibercement (bølge)"],
  ["betontegl", "Betontegl"],
  ["tegl", "Tegl (vingetegl)"],
];
const TERRAINS: Array<[TerrainCategory, string]> = [
  ["0", "0 · Kyst / åbent hav"],
  ["I", "I · Fladt åbent land"],
  ["II", "II · Landbrug, spredt bebyggelse"],
  ["III", "III · Forstad, landsby, skov"],
  ["IV", "IV · By, tæt bebyggelse"],
];
const CLASSES: StrengthClass[] = ["C18", "C24", "C30"];
const SOILS: SoilType[] = [
  "clay_soft",
  "loose_sand",
  "clay_firm",
  "firm_sand",
  "gravel",
];
const BRACES: Array<[BraceType, string]> = [
  ["timber_diagonal", "Trædiagonaler (skråstiver)"],
  ["steel_cross", "Vindkryds (stålstænger)"],
];

// ---------------------------------------------------------------------------
// Render shell once, then patch dynamic regions.
// ---------------------------------------------------------------------------
function renderShell() {
  app.innerHTML = "";

  const head = el("header", { class: "masthead" });
  head.appendChild(
    el(
      "div",
      {},
      `<div class="tag">Eurocode 5 · dansk anneks</div>
       <h1>Skur-beregner</h1>
       <div class="sub">Statisk fordimensionering af skur, spær og tag. Indtast mål — få anbefalede tømmerdimensioner og tegninger.</div>`,
    ),
  );
  app.appendChild(head);

  const grid = el("div", { class: "grid" });

  // ---- Input panel ----
  const form = el("section", { class: "panel", id: "form-panel" });
  form.innerHTML = buildFormHTML();
  grid.appendChild(form);

  // ---- Results panel ----
  const results = el("section", { class: "panel", id: "results-panel" });
  grid.appendChild(results);

  app.appendChild(grid);

  const sims = el("section", { class: "panel", id: "sim-panel" });
  sims.innerHTML = `<h2>Simulér dit skur</h2>`;
  app.appendChild(sims);

  const foot = el(
    "footer",
    {},
    `Skur-beregner · åben kildekode på <a href="https://github.com/joachimth/skur-beregner" target="_blank" rel="noopener">GitHub</a>.
     Beregninger efter EN 1995-1-1 med DK NA. Vejledende — ikke en stemplet statisk beregning.`,
  );
  app.appendChild(foot);

  wireForm();
  renderResults();
  loadSimsWhenSeen(sims);
}

/** What the simulations need to know about the shed on the form. */
function simContext(): SimContext {
  const result = dimensionShed(state);
  const loads = computeLoads(state);
  return {
    // A copy: the form changes `state` in place.
    input: structuredClone(state),
    result,
    loads,
    foundation: dimensionFoundation(state, loads, {
      soil: extra.soil,
      bracedBaysLong: extra.bracedBaysLong,
    }),
    bracing: dimensionBracing(state, loads, extra),
    ...extra,
  };
}

/** Fetch the simulations first when the reader gets near them. */
function loadSimsWhenSeen(host: HTMLElement): void {
  const seen = new IntersectionObserver(
    async (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      seen.disconnect();
      const wait = el("p", { class: "sim-caption" }, "Henter simuleringerne …");
      host.appendChild(wait);
      try {
        const { createSimPanel } = await import("./ui/sim/panel");
        wait.remove();
        simPanel = createSimPanel(host, simContext());
      } catch {
        wait.textContent =
          "Simuleringerne kunne ikke hentes. Tjek forbindelsen, og genindlæs siden.";
      }
    },
    { rootMargin: "300px" },
  );
  seen.observe(host);
}

/**
 * Small gable-end pictogram for each roof type. Consistent 40×30 viewBox, a
 * shared wall box with a distinct roof silhouette on top. currentColor so it
 * follows the button's text colour (incl. the pressed/oak state).
 */
function roofIcon(t: import("./core/types").RoofType): string {
  const wall = `<rect x="8" y="17" width="24" height="10" rx="1" fill="none" stroke="currentColor" stroke-width="1.6"/>`;
  const roof: Record<string, string> = {
    // symmetric ridge
    saddle: `<path d="M5 17 L20 6 L35 17 Z" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>`,
    // single slope
    mono: `<path d="M6 17 L6 11 L34 6 L34 17 Z" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>`,
    // hipped: ridge shorter than eaves, sloped ends (trapezoid + hip lines)
    hip: `<path d="M5 17 L14 7 L26 7 L35 17 Z" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M14 7 L20 17 M26 7 L20 17" fill="none" stroke="currentColor" stroke-width="1" stroke-opacity="0.7"/>`,
    // flat: shallow slab with a slight fall
    flat: `<path d="M5 12 L35 10 L35 14 L5 15 Z" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>`,
  };
  return `<svg class="roof-ico" viewBox="0 0 40 30" width="40" height="30" aria-hidden="true" focusable="false">${roof[t] ?? roof.saddle}${wall}</svg>`;
}

function buildFormHTML(): string {
  const g = state.geometry;
  const s = state.site;
  const m = state.material;
  return `
  <h2><span class="num">1</span> Mål & konstruktion</h2>

  <div class="field">
    <label id="rooftype-label">Tagtype</label>
    <div class="seg seg-roof" id="rooftype" role="radiogroup" aria-labelledby="rooftype-label">
      <button type="button" role="radio" data-v="saddle" aria-checked="${g.roofType === "saddle"}">${roofIcon("saddle")}<span>Sadeltag</span></button>
      <button type="button" role="radio" data-v="mono" aria-checked="${g.roofType === "mono"}">${roofIcon("mono")}<span>Pulttag</span></button>
      <button type="button" role="radio" data-v="hip" aria-checked="${g.roofType === "hip"}">${roofIcon("hip")}<span>Valmtag</span></button>
      <button type="button" role="radio" data-v="flat" aria-checked="${g.roofType === "flat"}">${roofIcon("flat")}<span>Fladt tag</span></button>
    </div>
  </div>

  <div class="row2">
    <div class="field">
      <label for="width">Bredde <span class="hint">(spænd), m</span></label>
      <input type="number" id="width" min="1.5" max="12" step="0.1" value="${g.width}" inputmode="decimal" />
    </div>
    <div class="field">
      <label for="length">Længde <span class="hint">m</span></label>
      <input type="number" id="length" min="1.5" max="20" step="0.1" value="${g.length}" inputmode="decimal" />
    </div>
  </div>
  <div class="area-line" id="area-line">
    <span class="area-lbl">Samlet grundareal</span>
    <span class="area-val" id="area-val">${(g.width * g.length).toFixed(1)} m²</span>
  </div>

  <div class="field">
    <label for="wallHeight">Væghøjde ved tagfod <span class="hint">m</span></label>
    <input type="number" id="wallHeight" min="1.8" max="4" step="0.05" value="${g.wallHeight}" inputmode="decimal" />
  </div>

  <div class="field">
    <label for="pitch">Taghældning</label>
    <div class="slider-row">
      <input type="range" id="pitch" min="3" max="50" step="1" value="${g.roofPitch}" />
      <span class="slider-val" id="pitch-val">${g.roofPitch}°</span>
    </div>
  </div>

  <div class="row2">
    <div class="field">
      <label for="rafterSpacing">Spærafstand <span class="hint">c/c, m</span></label>
      <input type="number" id="rafterSpacing" min="0.3" max="1.2" step="0.05" value="${g.rafterSpacing}" inputmode="decimal" />
    </div>
    <div class="field">
      <label for="postSpacing">Stolpeafstand <span class="hint">c/c, m</span></label>
      <input type="number" id="postSpacing" min="0.6" max="4" step="0.1" value="${g.postSpacing}" inputmode="decimal" />
    </div>
  </div>

  <h2 style="margin-top:22px"><span class="num">2</span> Tag & materiale</h2>
  <div class="field">
    <label for="roofing">Tagbeklædning</label>
    <select id="roofing">
      ${ROOFINGS.map(([v, t]) => `<option value="${v}" ${m.roofing === v ? "selected" : ""}>${t}</option>`).join("")}
    </select>
  </div>
  <div class="field">
    <label for="strength">Træets styrkeklasse</label>
    <select id="strength">
      ${CLASSES.map((c) => `<option value="${c}" ${m.strengthClass === c ? "selected" : ""}>${c}${c === "C24" ? " (standard)" : ""}</option>`).join("")}
    </select>
  </div>

  <h2 style="margin-top:22px"><span class="num">3</span> Placering (last)</h2>
  <div class="field">
    <label for="terrain">Terrænkategori <span class="hint">(omgivelser)</span></label>
    <select id="terrain">
      ${TERRAINS.map(([v, t]) => `<option value="${v}" ${s.terrain === v ? "selected" : ""}>${t}</option>`).join("")}
    </select>
  </div>
  <div class="row2">
    <div class="field">
      <label for="wind">Grundvindhast. <span class="hint">vb,0 m/s</span></label>
      <input type="number" id="wind" min="20" max="32" step="1" value="${s.basicWindVelocity}" inputmode="numeric" />
    </div>
    <div class="field">
      <label for="snow">Snelast <span class="hint">sk kN/m²</span></label>
      <input type="number" id="snow" min="0.5" max="2.5" step="0.1" value="${s.groundSnowLoad}" inputmode="decimal" />
    </div>
  </div>

  <h2 style="margin-top:22px"><span class="num">4</span> Fundament & afstivning</h2>
  <div class="field">
    <label for="soil">Jordbund <span class="hint">(bæreevne)</span></label>
    <select id="soil">
      ${SOILS.map((v) => `<option value="${v}" ${extra.soil === v ? "selected" : ""}>${SOIL_LABEL[v]}</option>`).join("")}
    </select>
  </div>
  <div class="field">
    <label for="brace">Vindafstivning</label>
    <select id="brace">
      ${BRACES.map(([v, t]) => `<option value="${v}" ${extra.braceType === v ? "selected" : ""}>${t}</option>`).join("")}
    </select>
  </div>
  <div class="row2">
    <div class="field">
      <label for="baysLong">Afstivede fag <span class="hint">langvæg</span></label>
      <input type="number" id="baysLong" min="1" max="6" step="1" value="${extra.bracedBaysLong}" inputmode="numeric" />
    </div>
    <div class="field">
      <label for="baysGable">Afstivede fag <span class="hint">gavl</span></label>
      <input type="number" id="baysGable" min="1" max="4" step="1" value="${extra.bracedBaysGable}" inputmode="numeric" />
    </div>
  </div>

  <div class="disclaimer">
    ⚠️ Resultatet er en <strong>vejledende fordimensionering</strong> til overslag og materialeindkøb — ikke en stemplet statisk beregning. Få den kontrolleret af en rådgivende ingeniør før udførelse.
  </div>
  `;
}

/** Refresh the "Samlet grundareal" readout from current width × length. */
function updateAreaLine(): void {
  const out = document.getElementById("area-val");
  if (!out) return;
  const a = state.geometry.width * state.geometry.length;
  out.textContent = `${a.toFixed(1)} m²`;
}

// ---------------------------------------------------------------------------
// Wire form inputs → state → recalc
// ---------------------------------------------------------------------------
function wireForm() {
  const num = (id: string, set: (v: number) => void) => {
    const inp = document.getElementById(id) as HTMLInputElement | null;
    if (!inp) return;
    inp.addEventListener("input", () => {
      const v = parseFloat(inp.value);
      if (!Number.isNaN(v)) {
        set(v);
        renderResults();
      }
    });
  };

  num("width", (v) => {
    state.geometry.width = v;
    updateAreaLine();
  });
  num("length", (v) => {
    state.geometry.length = v;
    updateAreaLine();
  });
  num("wallHeight", (v) => (state.geometry.wallHeight = v));
  num("rafterSpacing", (v) => (state.geometry.rafterSpacing = v));
  num("postSpacing", (v) => (state.geometry.postSpacing = v));
  num("wind", (v) => (state.site.basicWindVelocity = v));
  num("snow", (v) => (state.site.groundSnowLoad = v));
  num("baysLong", (v) => (extra.bracedBaysLong = Math.max(1, Math.round(v))));
  num("baysGable", (v) => (extra.bracedBaysGable = Math.max(1, Math.round(v))));

  const pitch = document.getElementById("pitch") as HTMLInputElement;
  const pitchVal = document.getElementById("pitch-val")!;
  pitch.addEventListener("input", () => {
    state.geometry.roofPitch = parseInt(pitch.value, 10);
    pitchVal.textContent = `${pitch.value}°`;
    renderResults();
  });

  (document.getElementById("roofing") as HTMLSelectElement).addEventListener(
    "change",
    (e) => {
      state.material.roofing = (e.target as HTMLSelectElement)
        .value as RoofingMaterial;
      renderResults();
    },
  );
  (document.getElementById("strength") as HTMLSelectElement).addEventListener(
    "change",
    (e) => {
      state.material.strengthClass = (e.target as HTMLSelectElement)
        .value as StrengthClass;
      renderResults();
    },
  );
  (document.getElementById("terrain") as HTMLSelectElement).addEventListener(
    "change",
    (e) => {
      state.site.terrain = (e.target as HTMLSelectElement)
        .value as TerrainCategory;
      renderResults();
    },
  );
  (document.getElementById("soil") as HTMLSelectElement).addEventListener(
    "change",
    (e) => {
      extra.soil = (e.target as HTMLSelectElement).value as SoilType;
      renderResults();
    },
  );
  (document.getElementById("brace") as HTMLSelectElement).addEventListener(
    "change",
    (e) => {
      extra.braceType = (e.target as HTMLSelectElement).value as BraceType;
      renderResults();
    },
  );

  const seg = document.getElementById("rooftype")!;
  seg.querySelectorAll("button").forEach((b) => {
    b.addEventListener("click", () => {
      state.geometry.roofType = (b as HTMLElement).dataset.v as RoofType;
      seg
        .querySelectorAll("button")
        .forEach((x) =>
          x.setAttribute(
            "aria-checked",
            String((x as HTMLElement).dataset.v === state.geometry.roofType),
          ),
        );
      renderResults();
    });
  });
}

// ---------------------------------------------------------------------------
// Results rendering
// ---------------------------------------------------------------------------
/** One line under the verdict on what would make the shed hold, if anything does. */
function adviceLine(): string {
  const advice = adviseShed(state, extra);
  return `<div class="advice">${
    advice
      ? adviceText(advice)
      : "Stejlere tag, mindre bredde og mere afstivning er ikke nok. Prøv et kortere eller lavere skur."
  }</div>`;
}

function utilClass(u: number): string {
  if (u > 1.0) return "bad";
  if (u > 0.85) return "warn";
  return "";
}

function memberCard(
  m: import("./core/types").MemberResult,
): string {
  const u = Math.max(m.bendingUtil, m.shearUtil, m.deflectionUtil, m.combinedUtil ?? 0);
  const pct = Math.min(100, Math.round(u * 100));
  const govLabel =
    m.governing === "bending"
      ? "bøjning"
      : m.governing === "shear"
        ? "forskydning"
        : m.governing === "combined"
          ? "bøjning og tryk sammen"
          : "nedbøjning";
  return `
  <div class="member">
    <div class="mname">${m.name}</div>
    <div class="msize">${m.width}×${m.height}<small> mm</small></div>
    <div class="util">Udnyttelse: ${pct}% ${m.ok ? "" : "⚠️"}</div>
    <div class="bar"><span class="${utilClass(u)}" style="width:${pct}%"></span></div>
    <div class="gov">afgøres af ${govLabel}</div>
  </div>`;
}

function tieCard(t: import("./core/types").ThrustResult): string {
  const pct = Math.min(100, Math.round(t.utilisation * 100));
  return `
  <div class="member">
    <div class="mname">Bindbjælke</div>
    <div class="msize">${t.width}×${t.height}<small> mm</small></div>
    <div class="util">Udnyttelse: ${pct}% ${t.ok ? "" : "⚠️"}</div>
    <div class="bar"><span class="${utilClass(t.utilisation)}" style="width:${pct}%"></span></div>
    <div class="gov">holder spærfødderne sammen</div>
  </div>`;
}

function memberCards(result: import("./core/types").CalcResult): string {
  const m = result.members;
  return (
    [m.rafter, ...(m.hipRafter ? [m.hipRafter] : []), m.batten, m.wallPlate, m.post].map(memberCard).join("") +
    (result.thrust ? tieCard(result.thrust) : "")
  );
}

function thrustSection(t: import("./core/types").ThrustResult | null): string {
  if (!t) return "";
  return `
  <div class="subresult">
    <h3>Spærtryk og bindbjælke</h3>
    <div class="subgrid">
      <div class="subcell"><div class="sv">${t.thrustDesign.toFixed(1)} kN</div><div class="sl">Udadrettet tryk pr. spærfag (dim.)</div></div>
      <div class="subcell"><div class="sv ${t.ok ? "" : "bad-text"}">${t.width}×${t.height} mm</div><div class="sl">Bindbjælke pr. spærfag</div></div>
      <div class="subcell"><div class="sv">${t.nailsPerJoint} stk</div><div class="sl">Søm 3,1×90 i hver ende</div></div>
    </div>
    <ul class="subnotes">${t.notes.map((n) => `<li>${n}</li>`).join("")}</ul>
  </div>`;
}

function footingCells(
  label: string,
  c: import("./core/foundation").FootingCheck,
  allowable: number,
): string {
  if (c.count === 0) return "";
  const bearOk = c.bearingPressure <= allowable;
  const upOk = c.upliftUtil <= 1;
  return `
    <h4>${label} · ${c.count} stk</h4>
    <div class="subgrid">
      <div class="subcell"><div class="sv">${c.side.toFixed(2)} m</div><div class="sl">Fundamentsside (kvadratisk)</div></div>
      <div class="subcell"><div class="sv">${c.reaction.toFixed(1)} kN</div><div class="sl">Last ned (kar.)</div></div>
      <div class="subcell"><div class="sv ${bearOk ? "" : "bad-text"}">${c.bearingPressure.toFixed(0)}/${allowable} kN/m²</div><div class="sl">Jordtryk / tilladt</div></div>
      <div class="subcell"><div class="sv">${c.anchorForce.toFixed(1)} kN</div><div class="sl">Løft fra vind (dim.)</div></div>
      <div class="subcell"><div class="sv ${upOk ? "" : "bad-text"}">${Math.round(c.upliftUtil * 100)}%</div><div class="sl">Udnyttelse mod løft</div></div>
    </div>`;
}

function foundationSection(
  fnd: import("./core/foundation").FoundationResult,
): string {
  return `
  <div class="subresult">
    <h3>Punktfundamenter</h3>
    ${footingCells("Hjørnestolper", fnd.corner, fnd.allowableBearing)}
    ${footingCells("Mellemstolper", fnd.intermediate, fnd.allowableBearing)}
    <h4>Samlet</h4>
    <div class="subgrid">
      <div class="subcell"><div class="sv">${fnd.count} stk</div><div class="sl">Antal fundamenter</div></div>
      <div class="subcell"><div class="sv">${fnd.footingDepth.toFixed(2)} m</div><div class="sl">Dybde under terræn</div></div>
      <div class="subcell"><div class="sv">${fnd.totalConcrete.toFixed(2)} m³</div><div class="sl">Beton i alt</div></div>
    </div>
    <ul class="subnotes">${fnd.notes.map((n) => `<li>${n}</li>`).join("")}</ul>
  </div>`;
}

function faceRow(f: import("./core/bracing").FaceBracing, label: string): string {
  const hint = f.ok
    ? ""
    : `<div class="bf-hint">Kraften er for stor for ét felt — afstiv flere fag, eller vælg vindkryds i stål.</div>`;
  return `
    <div class="brace-face">
      <div class="bf-head">${label} <span class="${f.ok ? "ok-text" : "bad-text"}">${f.ok ? "✓" : "⚠️"}</span></div>
      <div class="bf-rec">${f.recommendation}</div>
      <div class="bf-meta">Vindkraft ${f.windForce.toFixed(1)} kN · kraft i diagonal ${f.diagonalForce.toFixed(1)} kN · vinkel ${f.diagonalAngle.toFixed(0)}°</div>
      ${hint}
    </div>`;
}

function bracingSection(
  brc: import("./core/bracing").BracingResult,
): string {
  return `
  <div class="subresult">
    <h3>Vindafstivning</h3>
    ${faceRow(brc.long, "Langvæg (vind på gavl)")}
    ${faceRow(brc.gable, "Gavl (vind på langside)")}
    <ul class="subnotes">${brc.notes.map((n) => `<li>${n}</li>`).join("")}</ul>
  </div>`;
}

/** Trigger a browser download of a CSV string with a UTF-8 BOM (for Excel). */
function downloadCsv(csv: string): void {
  const blob = new Blob(["\uFEFF" + csv], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const stamp = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `skur-stykliste-${stamp}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function bomTable(bom: import("./core/billofmaterials").BomResult): string {
  const rows = bom.lines
    .map((l) => {
      const dim =
        l.unit === "lbm"
          ? `${l.qty} stk × ${l.pieceLength.toFixed(2)} m`
          : `${l.totalMetres.toFixed(1)}`;
      const stock = l.stockLength ? `${l.stockLength.toFixed(1)} m` : "—";
      const total =
        l.unit === "lbm"
          ? `${l.totalMetres.toFixed(1)} lbm`
          : `${l.totalMetres.toFixed(1)} ${l.unit}`;
      return `<tr>
        <td class="bi">${l.item}</td>
        <td>${dim}</td>
        <td>${stock}</td>
        <td class="bt">${total}</td>
        <td class="bn">${l.note ?? ""}</td>
      </tr>`;
    })
    .join("");
  return `
  <div class="bom">
    <div class="bom-actions">
      <button id="csv-btn" class="csv-btn" type="button">⬇ Download CSV (Excel)</button>
    </div>
    <table class="bom-table">
      <thead><tr><th>Element</th><th>Antal / mål</th><th>Lagerlængde</th><th>I alt</th><th>Note</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="bom-summary">
      <div><span class="bs-v">${bom.timberVolume.toFixed(2)} m³</span><span class="bs-l">Tømmer i alt (inkl. spild)</span></div>
      <div><span class="bs-v">${bom.roofingArea.toFixed(1)} m²</span><span class="bs-l">Tagareal (inkl. spild)</span></div>
    </div>
    <ul class="subnotes">${bom.notes.map((n) => `<li>${n}</li>`).join("")}</ul>
  </div>`;
}

function renderResults() {
  const panel = document.getElementById("results-panel")!;
  let result;
  try {
    result = dimensionShed(state);
  } catch (err) {
    panel.innerHTML = `<div class="result-banner bad">Kunne ikke beregne: ${(err as Error).message}</div>`;
    return;
  }

  const L = result.loads;
  // Foundation + bracing reuse the same load model as the members.
  const loadsForExtras = computeLoads(state);
  const fnd = dimensionFoundation(state, loadsForExtras, {
    soil: extra.soil,
    bracedBaysLong: extra.bracedBaysLong,
  });
  const brc = dimensionBracing(state, loadsForExtras, {
    braceType: extra.braceType,
    bracedBaysLong: extra.bracedBaysLong,
    bracedBaysGable: extra.bracedBaysGable,
  });
  simPanel?.update(simContext());
  const allOk = result.allOk && fnd.ok && brc.ok;
  const minPitch = MIN_PITCH[state.material.roofing];
  const pitchWarn =
    state.geometry.roofPitch < minPitch
      ? `<div class="disclaimer">⚠️ ${state.material.roofing} anbefales normalt ved mindst ${minPitch}° taghældning — nuværende ${state.geometry.roofPitch}° kan give tæthedsproblemer.</div>`
      : "";
  // Flat roofs: DK practice needs a minimum fall (≥ 1:40 ≈ 1.4°) and a
  // membrane roofing (tagpap). Warn if the fall or the roofing is unsuitable.
  const flatWarn =
    state.geometry.roofType === "flat"
      ? (() => {
          const notes: string[] = [];
          if (state.geometry.roofPitch < 1.4)
            notes.push(
              `fald på ${state.geometry.roofPitch}° er under anbefalet minimum 1:40 (≈1,4°) for afvanding`,
            );
          if (state.material.roofing !== "tagpap")
            notes.push(
              `fladt tag bør udføres med tagpap/membran, ikke ${state.material.roofing}`,
            );
          notes.push(
            "snelasten regnes med formfaktor μ=0,8 (fladt tag samler mest sne)",
          );
          return `<div class="disclaimer">🏳️ Fladt tag: ${notes.join("; ")}.</div>`;
        })()
      : "";

  panel.innerHTML = `
  <h2><span class="num">✓</span> Resultat</h2>
  <div class="result-banner ${allOk ? "ok" : "bad"}">
    <span class="big">${allOk ? "Konstruktionen holder" : "Kræver justering"}</span>
    <span>${allOk ? "med de valgte standarddimensioner" : "se de markerede punkter og noterne"}</span>
    ${allOk ? "" : adviceLine()}
  </div>

  <div class="loads">
    <div class="loadcell"><div class="lv">${L.deadRoof.toFixed(2)}</div><div class="ll">Egenlast tag kN/m²</div></div>
    <div class="loadcell"><div class="lv">${L.snow.toFixed(2)}</div><div class="ll">Snelast kN/m²</div></div>
    <div class="loadcell"><div class="lv">${L.peakVelocityPressure.toFixed(2)}</div><div class="ll">Vindtryk qp kN/m²</div></div>
    <div class="loadcell"><div class="lv">${Math.abs(L.windRoofSuction).toFixed(2)}</div><div class="ll">Vindsug tag kN/m²</div></div>
  </div>

  <div class="members">
    ${memberCards(result)}
  </div>

  ${thrustSection(result.thrust)}
  ${foundationSection(fnd)}
  ${bracingSection(brc)}

  ${pitchWarn}
  ${flatWarn}

  <div class="tabs" id="tabs" role="tablist" aria-label="Tegninger og stykliste">
    <button type="button" role="tab" data-t="cross" aria-selected="${activeTab === "cross"}">Tværsnit</button>
    <button type="button" role="tab" data-t="gable" aria-selected="${activeTab === "gable"}">Gavl</button>
    <button type="button" role="tab" data-t="side" aria-selected="${activeTab === "side"}">Langside</button>
    <button type="button" role="tab" data-t="plan" aria-selected="${activeTab === "plan"}">Tagplan</button>
    <button type="button" role="tab" data-t="fundament" aria-selected="${activeTab === "fundament"}">Fundament</button>
    <button type="button" role="tab" data-t="3d" aria-selected="${activeTab === "3d"}">3D</button>
    <button type="button" role="tab" data-t="bom" aria-selected="${activeTab === "bom"}">Stykliste</button>
  </div>
  <div class="drawing-stage" id="stage"></div>
  <div class="three-hint" id="three-hint" style="display:${activeTab === "3d" ? "block" : "none"}">Træk for at rotere · scroll for at zoome</div>

  <div class="notes">
    <h3>Beregningsgrundlag & noter</h3>
    <ul>${result.notes.map((n) => `<li>${n}</li>`).join("")}</ul>
  </div>

  <div class="actions">
    <button type="button" class="btn" id="print">Print / gem som PDF</button>
    <button type="button" class="btn ghost" id="reset">Nulstil</button>
  </div>
  `;

  renderStage(result);
  wireResultActions();
}

function renderStage(result: import("./core/types").CalcResult) {
  const stage = document.getElementById("stage")!;
  // Tear down 3D if leaving that tab
  if (activeTab !== "3d" && three) {
    three.dispose();
    three = null;
  }

  if (activeTab === "3d") {
    stage.innerHTML = `<div id="three-container"></div>`;
    const c = document.getElementById("three-container")!;
    if (three) three.dispose();
    three = createThreeView(c, state.geometry);
    // resize after layout settles
    requestAnimationFrame(() => three?.resize());
  } else if (activeTab === "bom") {
    const bom = buildBillOfMaterials(state, result);
    stage.innerHTML = bomTable(bom);
    const csvBtn = document.getElementById("csv-btn");
    csvBtn?.addEventListener("click", () => downloadCsv(bomToCsv(bom)));
  } else {
    const loadsForDraw = computeLoads(state);
    const fnd = dimensionFoundation(state, loadsForDraw, {
      soil: extra.soil,
      bracedBaysLong: extra.bracedBaysLong,
    });
    const brc = dimensionBracing(state, loadsForDraw, {
      braceType: extra.braceType,
      bracedBaysLong: extra.bracedBaysLong,
      bracedBaysGable: extra.bracedBaysGable,
    });
    const d = drawAll(state.geometry, result, {
      fnd,
      brc,
      bracedBaysLong: extra.bracedBaysLong,
      braceType: extra.braceType,
    });
    const svg =
      activeTab === "cross"
        ? d.crossSection
        : activeTab === "gable"
          ? d.gable
          : activeTab === "side"
            ? d.side
            : activeTab === "fundament"
              ? d.foundationBracing
              : d.roofPlan;
    stage.innerHTML = svg;
  }

  // wire tabs
  const tabs = document.getElementById("tabs")!;
  tabs.querySelectorAll("button").forEach((b) => {
    b.addEventListener("click", () => {
      activeTab = (b as HTMLElement).dataset.t as typeof activeTab;
      tabs
        .querySelectorAll("button")
        .forEach((x) =>
          x.setAttribute(
            "aria-selected",
            String((x as HTMLElement).dataset.t === activeTab),
          ),
        );
      const hint = document.getElementById("three-hint");
      if (hint) hint.style.display = activeTab === "3d" ? "block" : "none";
      renderStage(result);
    });
  });
}

/**
 * Build a print-only document containing ALL drawings + results + stykliste,
 * so "Print / gem som PDF" produces a complete sheet regardless of the active
 * tab. Rendered into #print-doc, shown only via @media print.
 */
function buildPrintDoc(
  result: import("./core/types").CalcResult,
  view3d?: string | null,
): string {
  const g = state.geometry;
  const loads = computeLoads(state);
  const fnd = dimensionFoundation(state, loads, {
    soil: extra.soil,
    bracedBaysLong: extra.bracedBaysLong,
  });
  const brc = dimensionBracing(state, loads, {
    braceType: extra.braceType,
    bracedBaysLong: extra.bracedBaysLong,
    bracedBaysGable: extra.bracedBaysGable,
  });
  const d = drawAll(g, result, {
    fnd,
    brc,
    bracedBaysLong: extra.bracedBaysLong,
    braceType: extra.braceType,
  });
  const allOk = result.allOk && fnd.ok && brc.ok;
  const bom = buildBillOfMaterials(state, result);
  const roofLabel: Record<string, string> = {
    saddle: "Sadeltag",
    mono: "Pulttag",
    hip: "Valmtag",
    flat: "Fladt tag",
  };
  const stamp = new Date().toLocaleDateString("da-DK");
  const drawings: Array<[string, string]> = [
    ["Tværsnit", d.crossSection],
    ["Gavl", d.gable],
    ["Langside", d.side],
    ["Tagplan", d.roofPlan],
    ["Fundament + afstivning", d.foundationBracing],
  ];
  return `
  <div class="print-header">
    <h1>Skur — fordimensionering</h1>
    <div class="print-meta">
      ${roofLabel[g.roofType] ?? g.roofType} ·
      ${g.width.toFixed(1)}×${g.length.toFixed(1)} m · væghøjde ${g.wallHeight.toFixed(1)} m ·
      hældning ${g.roofPitch}° · ${stamp}
    </div>
  </div>
  <div class="print-section">
    <div class="result-banner ${allOk ? "ok" : "bad"}">
      <span class="big">${allOk ? "Konstruktionen holder" : "Kræver justering"}</span>
      ${allOk ? "" : adviceLine()}
    </div>
    <div class="members">
      ${memberCards(result)}
    </div>
    ${thrustSection(result.thrust)}
    ${foundationSection(fnd)}
    ${bracingSection(brc)}
  </div>
  ${drawings
    .map(
      ([title, svg]) =>
        `<div class="print-drawing"><h3>${title}</h3>${svg}</div>`,
    )
    .join("")}
  ${
    view3d
      ? `<div class="print-drawing print-3d"><h3>3D-model (skematisk)</h3><img src="${view3d}" alt="3D-model af skuret" /></div>`
      : ""
  }
  <div class="print-section print-bom">
    <h3>Stykliste</h3>
    ${bomTable(bom)}
  </div>
  <div class="print-section">
    <h3>Beregningsgrundlag & noter</h3>
    <ul>${result.notes.map((n) => `<li>${n}</li>`).join("")}</ul>
  </div>`;
}

/**
 * Produce a PNG data URL of the 3D model for the print sheet. Reuses the live
 * 3D instance when the 3D tab is open; otherwise spins up a throwaway off-screen
 * instance so print works from any tab. Returns null if WebGL is unavailable.
 */
function capture3dSnapshot(): string | null {
  const W = 1000;
  const H = 640;
  // A valid PNG data URL is thousands of chars; a failed/blank render yields a
  // tiny stub. Treat anything implausibly short as "no image" so print gracefully
  // omits the 3D block instead of embedding a broken picture.
  const ok = (u: string | null): string | null =>
    u && u.startsWith("data:image/png") && u.length > 2000 ? u : null;
  if (three) return ok(three.snapshot(W, H));
  // Off-screen: give it real dimensions so the camera framing is correct.
  const holder = document.createElement("div");
  holder.style.position = "fixed";
  holder.style.left = "-9999px";
  holder.style.top = "0";
  holder.style.width = W + "px";
  holder.style.height = H + "px";
  document.body.appendChild(holder);
  let url: string | null = null;
  try {
    const tmp = createThreeView(holder, state.geometry);
    url = ok(tmp.snapshot(W, H));
    tmp.dispose();
  } catch {
    url = null;
  } finally {
    holder.remove();
  }
  return url;
}

function wireResultActions() {
  const print = document.getElementById("print");
  print?.addEventListener("click", () => {
    try {
      const result = dimensionShed(state);
      const view3d = capture3dSnapshot();
      let doc = document.getElementById("print-doc");
      if (!doc) {
        doc = document.createElement("div");
        doc.id = "print-doc";
        document.body.appendChild(doc);
      }
      doc.innerHTML = buildPrintDoc(result, view3d);
    } catch {
      /* fall back to plain print if anything throws */
    }
    window.print();
  });
  const reset = document.getElementById("reset");
  reset?.addEventListener("click", () => {
    if (three) {
      three.dispose();
      three = null;
    }
    location.reload();
  });
}

// ---- boot ----
renderShell();
