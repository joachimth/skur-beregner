// ============================================================================
// "Simulér dit skur": a list of simulations, one picture, sliders and readouts.
// Loaded when it scrolls into view, and kept apart from the results panel,
// which is rebuilt on every change of the form.
// ============================================================================

import { Stage } from "./stage";
import { airSim, dewSim, gutterSim, sunSim, weatherSim } from "./sims-climate";
import { soilSim, upliftSim } from "./sims-ground";
import { braceSim, snowSim, tieSim } from "./sims-skeleton";
import type { Control, RunningSim, SimContext, Simulation, Value, Values } from "./types";

const SIMS: Simulation[] = [
  upliftSim,
  snowSim,
  soilSim,
  airSim,
  tieSim,
  braceSim,
  sunSim,
  gutterSim,
  dewSim,
  weatherSim,
];

function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  text = "",
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
}

export interface SimPanel {
  update: (ctx: SimContext) => void;
}

export function createSimPanel(host: HTMLElement, first: SimContext): SimPanel {
  let ctx = first;
  let sim: Simulation = snowSim;
  let running: RunningSim | null = null;
  let stage: Stage | null = null;
  /** Counts starts, so a slow download cannot take over from a newer choice. */
  let start = 0;
  /** What the user has set, for each simulation. The rest follows the form. */
  const chosen = new Map<string, Values>();
  let playing = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let pending = 0;

  // ---- Fixed parts ----
  const layout = make("div", "sim-layout");
  const list = make("div", "sim-list");
  list.setAttribute("role", "group");
  list.setAttribute("aria-label", "Vælg simulering");
  const buttons = new Map<string, HTMLButtonElement>();
  for (const group of [...new Set(SIMS.map((s) => s.group))]) {
    const box = make("div", "sim-group");
    box.append(make("h3", "", group));
    for (const s of SIMS.filter((x) => x.group === group)) {
      const b = make("button", "", s.title);
      b.type = "button";
      b.addEventListener("click", () => choose(s));
      buttons.set(s.id, b);
      box.append(b);
    }
    list.append(box);
  }
  const main = make("div", "sim-main");
  const intro = make("p", "sim-intro");
  const status = make("p", "sim-status");
  status.setAttribute("role", "status");
  const picture = make("div", "sim-stage");
  const tools = make("div", "sim-tools");
  const tool = (text: string, name: string, f: () => void) => {
    const b = make("button", "", text);
    b.type = "button";
    b.setAttribute("aria-label", name);
    b.addEventListener("click", f);
    tools.append(b);
    return b;
  };
  const play = tool("", "", () => {
    playing = !playing;
    animate();
  });
  tool("−", "Længere væk", () => stage?.zoom(1.2));
  tool("+", "Tættere på", () => stage?.zoom(1 / 1.2));
  tool("⟲", "Drej til venstre", () => stage?.turn(-0.35, 0));
  tool("⟳", "Drej til højre", () => stage?.turn(0.35, 0));
  const message = make("p", "sim-message");
  message.hidden = true;
  picture.append(message, tools);
  const legend = make("ul", "sim-legend");
  const caption = make("p", "sim-caption");
  const controls = make("div", "sim-controls");
  const cells = make("div", "subgrid sim-cells");
  const figure = make("div");
  const notes = make("details", "sim-notes");
  main.append(intro, controls, status, picture, legend, caption, cells, figure, notes);
  layout.append(list, main);
  host.append(layout);

  try {
    stage = new Stage(picture);
  } catch {
    stage = null;
  }

  function animate(): void {
    const moves = running?.frame !== undefined;
    play.hidden = !moves;
    play.textContent = playing ? "Pause" : "Afspil";
    play.setAttribute("aria-label", playing ? "Stop bevægelsen" : "Start bevægelsen");
    stage?.animate(running?.frame ?? null, playing);
  }

  /** Default values from the form, with the user's own choices on top. */
  function values(list: Control[]): Values {
    const own = chosen.get(sim.id) ?? {};
    const out: Values = {};
    for (const c of list) {
      let v: Value = own[c.id] ?? c.value;
      if (c.kind === "slider") v = Math.min(c.max, Math.max(c.min, v as number));
      out[c.id] = v;
    }
    return out;
  }

  function set(id: string, v: Value): void {
    chosen.set(sim.id, { ...chosen.get(sim.id), [id]: v });
    schedule();
  }

  function schedule(): void {
    if (!pending)
      pending = requestAnimationFrame(() => {
        pending = 0;
        refresh();
      });
  }

  function buildControls(list: Control[], now: Values): void {
    controls.replaceChildren();
    for (const c of list) {
      const id = `sim-${sim.id}-${c.id}`;
      const field = make("div", `field sim-${c.kind}`);
      field.dataset.id = c.id;
      const label = make("label", "", c.label);
      label.htmlFor = id;
      if (c.kind === "slider") {
        const row = make("div", "slider-row");
        const input = make("input");
        input.type = "range";
        input.id = id;
        input.min = String(c.min);
        input.max = String(c.max);
        input.step = String(c.step);
        input.value = String(now[c.id]);
        const out = make("output", "", c.format(now[c.id] as number));
        out.htmlFor.add(id);
        input.setAttribute("aria-valuetext", out.textContent!);
        input.addEventListener("input", () => {
          const v = Number(input.value);
          out.textContent = c.format(v);
          input.setAttribute("aria-valuetext", out.textContent);
          set(c.id, v);
        });
        row.append(input);
        const head = make("div", "sim-label");
        head.append(label, out);
        field.append(head, row);
      } else if (c.kind === "choice") {
        const select = make("select");
        select.id = id;
        for (const [value, text] of c.options) select.add(new Option(text, value));
        select.value = String(now[c.id]);
        select.addEventListener("change", () => set(c.id, select.value));
        field.append(label, select);
      } else {
        const input = make("input");
        input.type = "checkbox";
        input.id = id;
        input.checked = now[c.id] as boolean;
        input.addEventListener("change", () => set(c.id, input.checked));
        field.append(input, label);
      }
      controls.append(field);
    }
  }

  let shownControls = "";
  function refresh(): void {
    if (!running) return;
    const why = sim.unavailable?.(ctx);
    if (why) return stop(why);
    const list = sim.controls(ctx);
    const now = values(list);
    // Rebuild the sliders only when the form has changed what they can do, so
    // that dragging one is never interrupted.
    const key = JSON.stringify([sim.id, list.map((c) => ({ ...c }))]);
    if (key !== shownControls) {
      shownControls = key;
      buildControls(list, now);
    }
    try {
      const r = running.update(ctx, now);
      message.hidden = true;
      status.className = `sim-status ${r.level}`;
      if (status.textContent !== r.status) status.textContent = r.status;
      stage?.describe(`3D-billede. ${r.status}`);
      cells.replaceChildren(
        ...r.cells.map((c) => {
          const cell = make("div", `subcell ${c.level ?? ""}`);
          cell.append(make("div", "sv", c.value), make("div", "sl", c.label));
          return cell;
        }),
      );
      legend.replaceChildren(
        ...(r.legend ?? []).map((l) => {
          const li = make("li", "", l.label);
          li.style.setProperty("--c", l.color);
          return li;
        }),
      );
      caption.textContent = r.caption ?? "";
      const open = figure.querySelector("details")?.open;
      figure.replaceChildren(...(r.figure ? [r.figure] : []));
      const again = figure.querySelector("details");
      if (again && open) again.open = true;
      stage?.redraw();
    } catch (e) {
      console.error(e);
      stop("Simuleringen kan ikke regne med disse mål. Ret målene øverst, og prøv igen.");
    }
  }

  /** Show a message in place of the picture. */
  function stop(text: string): void {
    running = null;
    stage?.clear();
    animate();
    message.textContent = text;
    message.hidden = false;
    status.textContent = "";
    status.className = "sim-status";
    controls.replaceChildren();
    shownControls = "";
    cells.replaceChildren();
    legend.replaceChildren();
    figure.replaceChildren();
    caption.textContent = "";
  }

  async function choose(next: Simulation): Promise<void> {
    const mine = ++start;
    sim = next;
    for (const [id, b] of buttons) b.setAttribute("aria-pressed", String(id === sim.id));
    intro.textContent = sim.intro;
    const open = notes.open;
    const ul = make("ul");
    ul.append(...sim.notes.map((n) => make("li", "", n)));
    notes.replaceChildren(make("summary", "", "Sådan er det regnet"), ul);
    notes.open = open;
    if (!stage)
      return stop("Simuleringerne kræver WebGL, som ikke er tilgængelig i denne browser.");
    const why = sim.unavailable?.(ctx);
    if (why) return stop(why);
    stop("Henter …");
    try {
      const r = await sim.start(stage);
      if (mine !== start) return;
      running = r;
      refresh();
      animate();
    } catch (e) {
      console.error(e);
      if (mine === start) stop("Simuleringen kunne ikke hentes. Tjek forbindelsen, og vælg den igen.");
    }
  }

  void choose(sim);
  return {
    update(next) {
      ctx = next;
      if (running) schedule();
      // The roof type may have made the chosen simulation possible again.
      else if (sim.unavailable && !sim.unavailable(ctx)) void choose(sim);
      else if (!message.hidden && stage && !sim.unavailable?.(ctx)) void choose(sim);
    },
  };
}
