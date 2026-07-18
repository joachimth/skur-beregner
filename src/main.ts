// ============================================================================
// Skur-beregner — app entry. Wires the form to the calculation core, renders
// results, dimensioned 2D drawings and a rotatable 3D view. Recalculates live.
// ============================================================================

import "./ui/styles.css";
import { dimensionShed } from "./core/dimension";
import { drawAll } from "./core/drawings";
import { MIN_PITCH } from "./core/loads";
import { createThreeView, type ThreeHandle } from "./ui/three-view";
import type {
  CalcInput,
  RoofType,
  RoofingMaterial,
  StrengthClass,
  TerrainCategory,
} from "./core/types";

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

let activeTab: "cross" | "gable" | "side" | "plan" | "3d" = "cross";
let three: ThreeHandle | null = null;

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

  const foot = el(
    "footer",
    {},
    `Skur-beregner · åben kildekode på <a href="https://github.com/joachimth/skur-beregner" target="_blank" rel="noopener">GitHub</a>.
     Beregninger efter EN 1995-1-1 med DK NA. Vejledende — ikke en stemplet statisk beregning.`,
  );
  app.appendChild(foot);

  wireForm();
  renderResults();
}

function buildFormHTML(): string {
  const g = state.geometry;
  const s = state.site;
  const m = state.material;
  return `
  <h2><span class="num">1</span> Mål & konstruktion</h2>

  <div class="field">
    <label>Tagtype</label>
    <div class="seg" id="rooftype">
      <button data-v="saddle" aria-pressed="${g.roofType === "saddle"}">Sadeltag</button>
      <button data-v="mono" aria-pressed="${g.roofType === "mono"}">Pulttag</button>
    </div>
  </div>

  <div class="row2">
    <div class="field">
      <label>Bredde <span class="hint">(spænd), m</span></label>
      <input type="number" id="width" min="1.5" max="12" step="0.1" value="${g.width}" inputmode="decimal" />
    </div>
    <div class="field">
      <label>Længde <span class="hint">m</span></label>
      <input type="number" id="length" min="1.5" max="20" step="0.1" value="${g.length}" inputmode="decimal" />
    </div>
  </div>

  <div class="field">
    <label>Væghøjde ved tagfod <span class="hint">m</span></label>
    <input type="number" id="wallHeight" min="1.8" max="4" step="0.05" value="${g.wallHeight}" inputmode="decimal" />
  </div>

  <div class="field">
    <label>Taghældning</label>
    <div class="slider-row">
      <input type="range" id="pitch" min="3" max="50" step="1" value="${g.roofPitch}" />
      <span class="slider-val" id="pitch-val">${g.roofPitch}°</span>
    </div>
  </div>

  <div class="row2">
    <div class="field">
      <label>Spærafstand <span class="hint">c/c, m</span></label>
      <input type="number" id="rafterSpacing" min="0.3" max="1.2" step="0.05" value="${g.rafterSpacing}" inputmode="decimal" />
    </div>
    <div class="field">
      <label>Stolpeafstand <span class="hint">c/c, m</span></label>
      <input type="number" id="postSpacing" min="0.6" max="4" step="0.1" value="${g.postSpacing}" inputmode="decimal" />
    </div>
  </div>

  <h2 style="margin-top:22px"><span class="num">2</span> Tag & materiale</h2>
  <div class="field">
    <label>Tagbeklædning</label>
    <select id="roofing">
      ${ROOFINGS.map(([v, t]) => `<option value="${v}" ${m.roofing === v ? "selected" : ""}>${t}</option>`).join("")}
    </select>
  </div>
  <div class="field">
    <label>Træets styrkeklasse</label>
    <select id="strength">
      ${CLASSES.map((c) => `<option value="${c}" ${m.strengthClass === c ? "selected" : ""}>${c}${c === "C24" ? " (standard)" : ""}</option>`).join("")}
    </select>
  </div>

  <h2 style="margin-top:22px"><span class="num">3</span> Placering (last)</h2>
  <div class="field">
    <label>Terrænkategori <span class="hint">(omgivelser)</span></label>
    <select id="terrain">
      ${TERRAINS.map(([v, t]) => `<option value="${v}" ${s.terrain === v ? "selected" : ""}>${t}</option>`).join("")}
    </select>
  </div>
  <div class="row2">
    <div class="field">
      <label>Grundvindhast. <span class="hint">vb,0 m/s</span></label>
      <input type="number" id="wind" min="20" max="32" step="1" value="${s.basicWindVelocity}" inputmode="numeric" />
    </div>
    <div class="field">
      <label>Snelast <span class="hint">sk kN/m²</span></label>
      <input type="number" id="snow" min="0.5" max="2.5" step="0.1" value="${s.groundSnowLoad}" inputmode="decimal" />
    </div>
  </div>

  <div class="disclaimer">
    ⚠️ Resultatet er en <strong>vejledende fordimensionering</strong> til overslag og materialeindkøb — ikke en stemplet statisk beregning. Få den kontrolleret af en rådgivende ingeniør før udførelse.
  </div>
  `;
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

  num("width", (v) => (state.geometry.width = v));
  num("length", (v) => (state.geometry.length = v));
  num("wallHeight", (v) => (state.geometry.wallHeight = v));
  num("rafterSpacing", (v) => (state.geometry.rafterSpacing = v));
  num("postSpacing", (v) => (state.geometry.postSpacing = v));
  num("wind", (v) => (state.site.basicWindVelocity = v));
  num("snow", (v) => (state.site.groundSnowLoad = v));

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

  const seg = document.getElementById("rooftype")!;
  seg.querySelectorAll("button").forEach((b) => {
    b.addEventListener("click", () => {
      state.geometry.roofType = (b as HTMLElement).dataset.v as RoofType;
      seg
        .querySelectorAll("button")
        .forEach((x) =>
          x.setAttribute(
            "aria-pressed",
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
function utilClass(u: number): string {
  if (u > 1.0) return "bad";
  if (u > 0.85) return "warn";
  return "";
}

function memberCard(
  m: import("./core/types").MemberResult,
): string {
  const u = Math.max(m.bendingUtil, m.shearUtil, m.deflectionUtil);
  const pct = Math.min(100, Math.round(u * 100));
  const govLabel =
    m.governing === "bending"
      ? "bøjning"
      : m.governing === "shear"
        ? "forskydning"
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
  const minPitch = MIN_PITCH[state.material.roofing];
  const pitchWarn =
    state.geometry.roofPitch < minPitch
      ? `<div class="disclaimer">⚠️ ${state.material.roofing} anbefales normalt ved mindst ${minPitch}° taghældning — nuværende ${state.geometry.roofPitch}° kan give tæthedsproblemer.</div>`
      : "";

  panel.innerHTML = `
  <h2><span class="num">✓</span> Resultat</h2>
  <div class="result-banner ${result.allOk ? "ok" : "bad"}">
    <span class="big">${result.allOk ? "Konstruktionen holder" : "Kræver justering"}</span>
    <span>${result.allOk ? "med de valgte standarddimensioner" : "med standardtømmer — se noter"}</span>
  </div>

  <div class="loads">
    <div class="loadcell"><div class="lv">${L.deadRoof.toFixed(2)}</div><div class="ll">Egenlast tag kN/m²</div></div>
    <div class="loadcell"><div class="lv">${L.snow.toFixed(2)}</div><div class="ll">Snelast kN/m²</div></div>
    <div class="loadcell"><div class="lv">${L.peakVelocityPressure.toFixed(2)}</div><div class="ll">Vindtryk qp kN/m²</div></div>
    <div class="loadcell"><div class="lv">${Math.abs(L.windRoofSuction).toFixed(2)}</div><div class="ll">Vindsug tag kN/m²</div></div>
  </div>

  <div class="members">
    ${memberCard(result.members.rafter)}
    ${memberCard(result.members.batten)}
    ${memberCard(result.members.wallPlate)}
    ${memberCard(result.members.post)}
  </div>

  ${pitchWarn}

  <div class="tabs" id="tabs">
    <button data-t="cross" aria-selected="${activeTab === "cross"}">Tværsnit</button>
    <button data-t="gable" aria-selected="${activeTab === "gable"}">Gavl</button>
    <button data-t="side" aria-selected="${activeTab === "side"}">Langside</button>
    <button data-t="plan" aria-selected="${activeTab === "plan"}">Tagplan</button>
    <button data-t="3d" aria-selected="${activeTab === "3d"}">3D</button>
  </div>
  <div class="drawing-stage" id="stage"></div>
  <div class="three-hint" id="three-hint" style="display:${activeTab === "3d" ? "block" : "none"}">Træk for at rotere · scroll for at zoome</div>

  <div class="notes">
    <h3>Beregningsgrundlag & noter</h3>
    <ul>${result.notes.map((n) => `<li>${n}</li>`).join("")}</ul>
  </div>

  <div class="actions">
    <button class="btn" id="print">Print / gem som PDF</button>
    <button class="btn ghost" id="reset">Nulstil</button>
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
  } else {
    const d = drawAll(state.geometry, result);
    const svg =
      activeTab === "cross"
        ? d.crossSection
        : activeTab === "gable"
          ? d.gable
          : activeTab === "side"
            ? d.side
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

function wireResultActions() {
  const print = document.getElementById("print");
  print?.addEventListener("click", () => window.print());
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
