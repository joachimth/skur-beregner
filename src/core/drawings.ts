// ============================================================================
// SVG drawing generator — renders dimensioned 2D technical drawings from a
// ShedFrame. Returns SVG markup strings. Pure & framework-free so it can be
// unit-tested and dropped into any DOM.
//
// Convention: input coordinates in metres, y-up. We flip to SVG y-down and
// scale to a target pixel canvas, leaving margins for dimension lines.
// ============================================================================

import { deriveFrame, type Pt, type ShedFrame } from "./geometry";
import type { ShedGeometry, CalcResult } from "./types";

interface DrawOpts {
  width: number; // px canvas width
  height: number; // px canvas height
  margin: number; // px margin for dimensions/labels
  stroke: string;
  dimStroke: string;
  fill: string;
  text: string;
  font: string;
}

const DEFAULTS: DrawOpts = {
  width: 640,
  height: 480,
  margin: 82,
  stroke: "#1a1a1a",
  dimStroke: "#c0392b",
  fill: "rgba(120,140,160,0.10)",
  text: "#1a1a1a",
  font: "13px system-ui, sans-serif",
};

interface Transform {
  sx: number;
  sy: number;
  ox: number;
  oy: number;
  canvasH: number;
}

/** Build a transform mapping model bbox → canvas with margins, preserving aspect. */
function fitTransform(pts: Pt[], o: DrawOpts): Transform {
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const minX = Math.min(...xs),
    maxX = Math.max(...xs);
  const minY = Math.min(...ys),
    maxY = Math.max(...ys);
  const w = Math.max(maxX - minX, 1e-6);
  const h = Math.max(maxY - minY, 1e-6);
  const availW = o.width - 2 * o.margin;
  const availH = o.height - 2 * o.margin;
  const s = Math.min(availW / w, availH / h);
  // centre in canvas
  const ox = o.margin + (availW - s * w) / 2 - s * minX;
  const oy = o.margin + (availH - s * h) / 2 - s * minY;
  return { sx: s, sy: s, ox, oy, canvasH: o.height };
}

function tx(p: Pt, t: Transform): [number, number] {
  const X = p.x * t.sx + t.ox;
  const Y = t.canvasH - (p.y * t.sy + t.oy); // flip y
  return [round(X), round(Y)];
}

const round = (n: number) => Math.round(n * 100) / 100;
const fmt = (m: number) => `${(m * 1000).toFixed(0)} mm`;

function polyline(pts: Pt[], t: Transform, o: DrawOpts, close = true): string {
  const d = pts.map((p) => tx(p, t).join(",")).join(" ");
  const tag = close ? "polygon" : "polyline";
  return `<${tag} points="${d}" fill="${close ? o.fill : "none"}" stroke="${o.stroke}" stroke-width="1.6" stroke-linejoin="round"/>`;
}

function line(a: Pt, b: Pt, t: Transform, o: DrawOpts, dashed = false): string {
  const [x1, y1] = tx(a, t);
  const [x2, y2] = tx(b, t);
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${o.stroke}" stroke-width="1.2"${dashed ? ' stroke-dasharray="5 4"' : ""}/>`;
}

/** Horizontal dimension line with ticks and a centred label (model coords). */
function dimH(
  a: Pt,
  b: Pt,
  offset: number,
  label: string,
  t: Transform,
  o: DrawOpts,
): string {
  const yLine = Math.min(a.y, b.y) - offset;
  const p1: Pt = { x: a.x, y: yLine };
  const p2: Pt = { x: b.x, y: yLine };
  const [x1, y1] = tx(p1, t);
  const [x2, y2] = tx(p2, t);
  const midX = (x1 + x2) / 2;
  const ext1 = line(a, { x: a.x, y: yLine }, t, o);
  const ext2 = line(b, { x: b.x, y: yLine }, t, o);
  return `${ext1}${ext2}
  <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${o.dimStroke}" stroke-width="1"/>
  <line x1="${x1}" y1="${y1 - 4}" x2="${x1}" y2="${y1 + 4}" stroke="${o.dimStroke}" stroke-width="1"/>
  <line x1="${x2}" y1="${y2 - 4}" x2="${x2}" y2="${y2 + 4}" stroke="${o.dimStroke}" stroke-width="1"/>
  <rect x="${midX - 34}" y="${y1 - 9}" width="68" height="15" fill="#fff" opacity="0.85"/>
  <text x="${midX}" y="${y1 + 2}" fill="${o.dimStroke}" font="${o.font}" font-size="12" text-anchor="middle">${label}</text>`;
}

/** Vertical dimension line (model coords), label rotated. */
function dimV(
  a: Pt,
  b: Pt,
  offset: number,
  label: string,
  t: Transform,
  o: DrawOpts,
): string {
  const xLine = Math.min(a.x, b.x) - offset;
  const p1: Pt = { x: xLine, y: a.y };
  const p2: Pt = { x: xLine, y: b.y };
  const [x1, y1] = tx(p1, t);
  const [x2, y2] = tx(p2, t);
  const midY = (y1 + y2) / 2;
  const ext1 = line(a, { x: xLine, y: a.y }, t, o);
  const ext2 = line(b, { x: xLine, y: b.y }, t, o);
  return `${ext1}${ext2}
  <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${o.dimStroke}" stroke-width="1"/>
  <line x1="${x1 - 4}" y1="${y1}" x2="${x1 + 4}" y2="${y1}" stroke="${o.dimStroke}" stroke-width="1"/>
  <line x1="${x2 - 4}" y1="${y2}" x2="${x2 + 4}" y2="${y2}" stroke="${o.dimStroke}" stroke-width="1"/>
  <g transform="translate(${x1 - 8},${midY}) rotate(-90)">
    <rect x="-34" y="-9" width="68" height="15" fill="#fff" opacity="0.85"/>
    <text x="0" y="2" fill="${o.dimStroke}" font-size="12" text-anchor="middle">${label}</text>
  </g>`;
}

function svgWrap(inner: string, o: DrawOpts, title: string): string {
  return `<svg viewBox="0 0 ${o.width} ${o.height}" width="100%" xmlns="http://www.w3.org/2000/svg" font-family="system-ui, sans-serif" role="img" aria-label="${title}">
  <rect x="0" y="0" width="${o.width}" height="${o.height}" fill="#ffffff"/>
  <text x="12" y="22" fill="${o.text}" font-size="14" font-weight="600">${title}</text>
  ${inner}
</svg>`;
}

// ---------------------------------------------------------------------------
// Public drawing functions
// ---------------------------------------------------------------------------

/** Cross-section (tværsnit) with rafters, wall height, width and ridge height. */
export function drawCrossSection(
  g: ShedGeometry,
  result: CalcResult,
  opts: Partial<DrawOpts> = {},
): string {
  const o = { ...DEFAULTS, ...opts };
  const f = deriveFrame(g);
  const t = fitTransform(f.crossSection, o);
  const parts: string[] = [];

  parts.push(polyline(f.crossSection, t, o, true));
  // rafters
  for (const [a, b] of f.rafterLines) {
    parts.push(
      `<line x1="${tx(a, t)[0]}" y1="${tx(a, t)[1]}" x2="${tx(b, t)[0]}" y2="${tx(b, t)[1]}" stroke="${o.stroke}" stroke-width="3" stroke-linecap="round"/>`,
    );
  }
  // ridge/apex marker + collar tie hint for saddle
  // dimensions
  parts.push(dimH({ x: 0, y: 0 }, { x: g.width, y: 0 }, 0.5, fmt(g.width), t, o));
  parts.push(
    dimV({ x: 0, y: 0 }, { x: 0, y: g.wallHeight }, 0.5, fmt(g.wallHeight), t, o),
  );
  parts.push(
    dimV(
      { x: g.width, y: 0 },
      { x: g.width, y: f.ridgeHeight },
      -0.5,
      fmt(f.ridgeHeight),
      { ...t },
      o,
    ),
  );
  // pitch label
  const midEave: Pt = { x: g.width * 0.25, y: g.wallHeight + f.rise * 0.4 };
  const [px, py] = tx(midEave, t);
  parts.push(
    `<text x="${px}" y="${py}" fill="${o.text}" font-size="12" text-anchor="middle">${g.roofPitch}°</text>`,
  );
  // rafter section callout (top-left, clear of dimension lines)
  const r = result.members.rafter;
  parts.push(
    `<text x="12" y="42" fill="${o.text}" font-size="12">Spær: ${r.width}×${r.height} mm · c/c ${fmt(g.rafterSpacing)}</text>`,
  );

  return svgWrap(parts.join("\n"), o, "Tværsnit");
}

/** Gable elevation (gavl) with width and heights. */
export function drawGable(
  g: ShedGeometry,
  _result: CalcResult,
  opts: Partial<DrawOpts> = {},
): string {
  const o = { ...DEFAULTS, ...opts };
  const f = deriveFrame(g);
  const t = fitTransform(f.gable, o);
  const parts: string[] = [];
  parts.push(polyline(f.gable, t, o, true));
  parts.push(dimH({ x: 0, y: 0 }, { x: g.width, y: 0 }, 0.5, fmt(g.width), t, o));
  parts.push(
    dimV({ x: 0, y: 0 }, { x: 0, y: f.ridgeHeight }, 0.5, fmt(f.ridgeHeight), t, o),
  );
  return svgWrap(parts.join("\n"), o, "Gavl (facade)");
}

/** Side elevation (langside) with length and rafter positions. */
export function drawSide(
  g: ShedGeometry,
  _result: CalcResult,
  opts: Partial<DrawOpts> = {},
): string {
  const o = { ...DEFAULTS, ...opts };
  const f = deriveFrame(g);
  const t = fitTransform(f.side, o);
  const parts: string[] = [];
  parts.push(polyline(f.side, t, o, true));
  // rafter positions as vertical dashed lines at eave height
  for (const x of f.rafterXs) {
    parts.push(
      line({ x, y: 0 }, { x, y: g.wallHeight }, t, o, true),
    );
  }
  parts.push(dimH({ x: 0, y: 0 }, { x: g.length, y: 0 }, 0.5, fmt(g.length), t, o));
  parts.push(
    dimV({ x: 0, y: 0 }, { x: 0, y: g.wallHeight }, 0.5, fmt(g.wallHeight), t, o),
  );
  parts.push(
    `<text x="12" y="${o.height - 12}" fill="${o.text}" font-size="12">${f.rafterCount} spær · ${f.postCount} stolper pr. side</text>`,
  );
  return svgWrap(parts.join("\n"), o, "Langside (facade)");
}

/** Roof plan (tagplan) showing rafter layout from above. */
export function drawRoofPlan(
  g: ShedGeometry,
  _result: CalcResult,
  opts: Partial<DrawOpts> = {},
): string {
  const o = { ...DEFAULTS, ...opts };
  const outline: Pt[] = [
    { x: 0, y: 0 },
    { x: g.length, y: 0 },
    { x: g.length, y: g.width },
    { x: 0, y: g.width },
    { x: 0, y: 0 },
  ];
  const t = fitTransform(outline, o);
  const f = deriveFrame(g);
  const parts: string[] = [];
  parts.push(polyline(outline, t, o, true));
  // rafters run across the width at each rafterX
  for (const x of f.rafterXs) {
    parts.push(line({ x, y: 0 }, { x, y: g.width }, t, o));
  }
  // ridge line for saddle
  if (g.roofType === "saddle") {
    parts.push(line({ x: 0, y: g.width / 2 }, { x: g.length, y: g.width / 2 }, t, o, true));
  }
  parts.push(dimH({ x: 0, y: 0 }, { x: g.length, y: 0 }, 0.5, fmt(g.length), t, o));
  parts.push(dimV({ x: 0, y: 0 }, { x: 0, y: g.width }, 0.5, fmt(g.width), t, o));
  return svgWrap(parts.join("\n"), o, "Tagplan (spærplacering)");
}

export interface DrawingSet {
  crossSection: string;
  gable: string;
  side: string;
  roofPlan: string;
}

export function drawAll(g: ShedGeometry, result: CalcResult): DrawingSet {
  return {
    crossSection: drawCrossSection(g, result),
    gable: drawGable(g, result),
    side: drawSide(g, result),
    roofPlan: drawRoofPlan(g, result),
  };
}

export type { ShedFrame };
