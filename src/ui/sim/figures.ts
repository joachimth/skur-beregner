// ============================================================================
// Small charts under the picture: months of dew, and a cut along the gutter.
// ============================================================================

import type { GutterResult, GutterSetup } from "../../core/sim/gutter";
import { fmt } from "./types";

const NS = "http://www.w3.org/2000/svg";
function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
  text?: string,
): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "Maj", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dec"];

/** One bar per month. The same numbers are in the table below it. */
export function monthChart(values: number[], title: string): HTMLElement {
  const W = 640;
  const H = 210;
  const left = 52;
  const bottom = 26;
  const top = 12;
  const plot = H - bottom - top;
  const step = [50, 100, 200].find((s) => Math.max(...values) / s <= 4) ?? 200;
  const most = Math.max(step * 2, Math.ceil(Math.max(...values) / step) * step);
  const y = (v: number) => top + plot * (1 - v / most);
  const slot = (W - left - 6) / 12;

  const box = document.createElement("figure");
  box.className = "sim-chart";
  const cap = document.createElement("figcaption");
  cap.textContent = title;
  const s = svg("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": title });
  for (let v = 0; v <= most; v += step) {
    s.append(
      svg("line", { x1: left, x2: W, y1: y(v), y2: y(v), class: "grid" }),
      svg("text", { x: left - 8, y: y(v) + 4, "text-anchor": "end" }, String(v)),
    );
  }
  const tip = document.createElement("div");
  tip.className = "sim-tip";
  tip.hidden = true;
  values.forEach((v, i) => {
    const x = left + i * slot + slot * 0.2;
    const w = slot * 0.6;
    const h = y(0) - y(v);
    const r = Math.min(4, h);
    const bar = svg("path", {
      class: "bar",
      d: `M${x} ${y(0)}V${y(v) + r}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}V${y(0)}Z`,
    });
    const hit = svg("rect", {
      x: left + i * slot,
      y: top,
      width: slot,
      height: plot,
      fill: "transparent",
      tabindex: 0,
      role: "img",
      "aria-label": `${MONTHS[i]}: ${v} timer`,
    });
    const show = () => {
      tip.replaceChildren();
      const b = document.createElement("strong");
      b.textContent = `${v} timer`;
      tip.append(b, ` ${MONTHS[i].toLowerCase()}`);
      tip.style.left = `${((left + (i + 0.5) * slot) / W) * 100}%`;
      tip.style.top = `${(y(v) / H) * 100}%`;
      tip.hidden = false;
      bar.classList.add("on");
    };
    const hide = () => {
      tip.hidden = true;
      bar.classList.remove("on");
    };
    hit.addEventListener("pointerenter", show);
    hit.addEventListener("pointerleave", hide);
    hit.addEventListener("focus", show);
    hit.addEventListener("blur", hide);
    s.append(
      bar,
      svg("text", { x: left + (i + 0.5) * slot, y: H - 8, "text-anchor": "middle" }, MONTHS[i]),
      hit,
    );
  });
  const holder = document.createElement("div");
  holder.className = "sim-chart-plot";
  holder.append(s, tip);

  const more = document.createElement("details");
  const sum = document.createElement("summary");
  sum.textContent = "Vis tallene";
  const table = document.createElement("table");
  const head = table.createTHead().insertRow();
  const body = table.createTBody().insertRow();
  values.forEach((v, i) => {
    const th = document.createElement("th");
    th.textContent = MONTHS[i];
    head.append(th);
    body.insertCell().textContent = String(v);
  });
  const scroll = document.createElement("div");
  scroll.className = "sim-table";
  scroll.append(table);
  more.append(sum, scroll);
  box.append(cap, holder, more);
  return box;
}

/** Long section through the gutter: water depth from the far end to the outlet. */
export function gutterChart(r: GutterResult, s: GutterSetup): HTMLElement {
  const W = 640;
  const H = 170;
  const x0 = 12;
  const x1 = 560;
  const edge = 34;
  const deep = 84;
  const R = s.size.radius;
  const k = deep / R;
  // The gutter falls towards the outlet; a little of that is shown.
  const fall = Math.min(16, s.slope * s.length * 0.4);
  const n = r.depths.length - 1;
  const at = (i: number) => x1 - ((x1 - x0) * i) / n;
  const bed = (i: number) => edge + deep - (fall * i) / n;
  const box = document.createElement("figure");
  box.className = "sim-chart";
  const cap = document.createElement("figcaption");
  cap.textContent = `Vand i renden, set fra siden. Dybden er forstørret, renden er ${fmt(R * 1000, 0)} mm dyb.`;
  const g = svg("svg", {
    viewBox: `0 0 ${W} ${H}`,
    role: "img",
    "aria-label": `Vanddybde ved afløbet ${fmt(r.depths[0] * 1000, 0)} mm, i den anden ende ${fmt(r.depths[n] * 1000, 0)} mm`,
  });
  const top = r.depths.map((d, i) => `${at(i).toFixed(1)} ${(bed(i) - d * k).toFixed(1)}`);
  g.append(
    svg("path", {
      class: "water",
      d: `M${top.join("L")}L${x0} ${bed(n)}L${x1} ${bed(0)}Z`,
    }),
    svg("path", {
      class: "gutter",
      d: `M${x0} ${edge - fall}V${bed(n)}L${x1 - 30} ${bed(0) - (fall * 30) / (x1 - x0)}M${x1} ${bed(0)}V${edge}`,
    }),
    svg("path", {
      class: "gutter",
      d: `M${x1 - 30} ${bed(0)}V${H - 6}M${x1} ${bed(0)}V${H - 6}`,
    }),
    svg("line", { x1: x0, x2: x1, y1: edge - fall, y2: edge, class: "edge" }),
  );
  if (r.flow > 0)
    g.append(
      svg("rect", {
        class: "water",
        x: x1 - 30 + 15 * s.leaves,
        y: bed(0),
        width: 30 * (1 - s.leaves),
        height: H - 6 - bed(0),
      }),
    );
  if (s.leaves > 0)
    g.append(
      svg("rect", { class: "leaves", x: x1 - 30, y: bed(0) - 5, width: 30 * s.leaves, height: 7, rx: 3 }),
    );
  if (r.over > 0)
    for (let i = 0; i < 8; i++) {
      const x = x0 + 25 + i * 66;
      g.append(
        svg("path", {
          class: "spill",
          d: `M${x} ${edge - fall * (1 - i / 8) - 2}q10 -16 18 4v26`,
        }),
      );
    }
  g.append(
    svg("text", { x: x1 + 10, y: edge + 4 }, "Kant"),
    svg("text", { x: x1 + 10, y: H - 14 }, "Afløb"),
  );
  box.append(cap, g);
  return box;
}
