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
import type { FoundationResult } from "./foundation";
import type { BracingResult, BraceType } from "./bracing";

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

const mm = (m: number) => (m * 1000).toFixed(0);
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
  // tie beam (bindbjælke) between the rafter feet
  if (result.thrust) {
    const [ax, ay] = tx({ x: 0, y: g.wallHeight }, t);
    const [bx] = tx({ x: g.width, y: g.wallHeight }, t);
    parts.push(
      `<line x1="${ax}" y1="${ay}" x2="${bx}" y2="${ay}" stroke="${o.stroke}" stroke-width="3"/>`,
      `<text x="12" y="58" fill="${o.text}" font-size="12">Bindbjælke: ${result.thrust.width}×${result.thrust.height} mm for hvert spærfag</text>`,
    );
  }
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
    `<text x="12" y="42" fill="${o.text}" font-size="12">Spær: ${r.width}×${r.height} mm · c/c ${fmt(f.rafterSpacing)}</text>`,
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
    `<text x="12" y="${o.height - 12}" fill="${o.text}" font-size="12">${f.rafterCount} spær · ${f.postCount} stolper pr. side · c/c ${fmt(f.postSpacing)}</text>`,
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
  const midY = g.width / 2;
  if (g.roofType === "saddle" || g.roofType === "mono") {
    // saddle: ridge along centre; mono: (schematic) high-eave line at centre
    if (g.roofType === "saddle") {
      parts.push(line({ x: 0, y: midY }, { x: g.length, y: midY }, t, o, true));
    }
  } else if (g.roofType === "hip") {
    // shortened ridge + four diagonal hips to the corners
    const inset = (g.length - f.ridgeLength) / 2;
    const rA: Pt = { x: inset, y: midY };
    const rB: Pt = { x: g.length - inset, y: midY };
    parts.push(line(rA, rB, t, o, true)); // ridge
    parts.push(line(rA, { x: 0, y: 0 }, t, o, true)); // hips
    parts.push(line(rA, { x: 0, y: g.width }, t, o, true));
    parts.push(line(rB, { x: g.length, y: 0 }, t, o, true));
    parts.push(line(rB, { x: g.length, y: g.width }, t, o, true));
  }
  // flat: no ridge line (single low-slope plane)
  parts.push(dimH({ x: 0, y: 0 }, { x: g.length, y: 0 }, 0.5, fmt(g.length), t, o));
  parts.push(dimV({ x: 0, y: 0 }, { x: 0, y: g.width }, 0.5, fmt(g.width), t, o));
  return svgWrap(parts.join("\n"), o, "Tagplan (spærplacering)");
}

/** Filled rectangle in model coords (used for footings / posts). */
function rectM(x: number, y: number, w: number, h: number, t: Transform, fill: string, stroke: string): string {
  const [x1, y1] = tx({ x, y: y + h }, t); // top-left after flip
  const wpx = round(w * t.sx);
  const hpx = round(h * t.sy);
  return `<rect x="${x1}" y="${y1}" width="${wpx}" height="${hpx}" fill="${fill}" stroke="${stroke}" stroke-width="1.4"/>`;
}

/**
 * Foundation + bracing drawing: a long-wall elevation showing point footings
 * under each post (buried to frost depth) and the wind brace / cross in the
 * braced bay(s), with the key dimensions and forces called out.
 */
export function drawFoundationBracing(
  g: ShedGeometry,
  fnd: FoundationResult,
  brc: BracingResult,
  bracedBaysLong: number,
  braceType: BraceType,
  opts: Partial<DrawOpts> = {},
): string {
  const o = { ...DEFAULTS, ...opts };
  const f = deriveFrame(g);
  const depth = fnd.footingDepth;
  const side = fnd.corner.side; // the dimensioned footing is a corner one
  // Model bbox: full length, from below the footing up to the eave.
  const bbox: Pt[] = [
    { x: -0.3, y: -depth - 0.2 },
    { x: g.length + 0.3, y: g.wallHeight + 0.2 },
  ];
  const t = fitTransform(bbox, o);
  const parts: string[] = [];

  // --- Terrain line + light hatch below it ---
  const [gx1, gy1] = tx({ x: -0.3, y: 0 }, t);
  const [gx2] = tx({ x: g.length + 0.3, y: 0 }, t);
  parts.push(
    `<line x1="${gx1}" y1="${gy1}" x2="${gx2}" y2="${gy1}" stroke="${o.stroke}" stroke-width="1.6"/>`,
  );
  for (let hx = gx1; hx < gx2; hx += 10) {
    parts.push(`<line x1="${hx}" y1="${gy1}" x2="${hx - 6}" y2="${gy1 + 8}" stroke="#8a7f6a" stroke-width="0.8"/>`);
  }

  // --- Posts + footings at each post position ---
  const postW = 0.1; // schematic post width [m]
  const lastPost = f.postXs.length - 1;
  for (const [i, px] of f.postXs.entries()) {
    const s = i === 0 || i === lastPost ? side : fnd.intermediate.side;
    // post from ground to eave
    parts.push(rectM(px - postW / 2, 0, postW, g.wallHeight, t, "rgba(160,120,60,0.25)", o.stroke));
    // square footing centred on post, buried to depth
    parts.push(rectM(px - s / 2, -depth, s, depth, t, "rgba(120,140,160,0.18)", o.stroke));
  }

  // --- Bracing in the first N bays (diagonal timber or steel cross) ---
  const bays = Math.min(bracedBaysLong, Math.max(1, f.postXs.length - 1));
  for (let b = 0; b < bays; b++) {
    const xL = f.postXs[b];
    const xR = f.postXs[b + 1];
    if (xR == null) break;
    const bottom = 0;
    const top = g.wallHeight;
    if (braceType === "steel_cross") {
      // wind cross: both diagonals, dashed thin (tension rods)
      parts.push(line({ x: xL, y: bottom }, { x: xR, y: top }, t, o, true));
      parts.push(line({ x: xR, y: bottom }, { x: xL, y: top }, t, o, true));
    } else {
      // single timber diagonal
      const [dx1, dy1] = tx({ x: xL, y: bottom }, t);
      const [dx2, dy2] = tx({ x: xR, y: top }, t);
      parts.push(`<line x1="${dx1}" y1="${dy1}" x2="${dx2}" y2="${dy2}" stroke="${o.stroke}" stroke-width="2.4"/>`);
    }
  }

  // --- Dimensions: overall length, footing side, footing depth ---
  parts.push(dimH({ x: 0, y: 0 }, { x: g.length, y: 0 }, depth + 0.5, fmt(g.length), t, o));
  // footing side on the first footing
  const fx = f.postXs[0];
  parts.push(
    dimH({ x: fx - side / 2, y: -depth }, { x: fx + side / 2, y: -depth }, 0.25, fmt(side), t, o),
  );
  // footing depth on the first footing (vertical)
  parts.push(
    dimV({ x: fx - side / 2, y: -depth }, { x: fx - side / 2, y: 0 }, 0.3, fmt(depth), t, o),
  );

  // --- Callout labels ---
  const braceTxt =
    braceType === "steel_cross"
      ? `Vindkryds (stål): ${brc.long.recommendation}`
      : `Diagonal (træ): ${brc.long.recommendation}`;
  const lines2 = [
    `Punktfundament ${mm(side)}×${mm(side)} mm i hjørner${fnd.intermediate.count > 0 ? `, ${mm(fnd.intermediate.side)}×${mm(fnd.intermediate.side)} mm ved mellemstolper` : ""}, dybde ${mm(depth)} mm (frostfri)`,
    `Løft fra vind i hjørner ${fnd.corner.anchorForce.toFixed(1)} kN (dim.) · jordtryk ${Math.max(fnd.corner.bearingPressure, fnd.bearingPressure).toFixed(0)} / tilladt ${fnd.allowableBearing.toFixed(0)} kN/m²`,
    `${braceTxt} — ${bays} afstivet fag, vinkel ${brc.long.diagonalAngle.toFixed(0)}°`,
  ];
  lines2.forEach((txt, i) => {
    parts.push(
      `<text x="12" y="${o.height - 14 - (lines2.length - 1 - i) * 15}" fill="${o.text}" font-size="11">${txt}</text>`,
    );
  });

  return svgWrap(parts.join("\n"), o, "Fundament + afstivning (langvæg)");
}

export interface DrawingSet {
  crossSection: string;
  gable: string;
  side: string;
  roofPlan: string;
  foundationBracing: string;
}

export interface DrawExtras {
  fnd: FoundationResult;
  brc: BracingResult;
  bracedBaysLong: number;
  braceType: BraceType;
}

export function drawAll(
  g: ShedGeometry,
  result: CalcResult,
  extras: DrawExtras,
): DrawingSet {
  return {
    crossSection: drawCrossSection(g, result),
    gable: drawGable(g, result),
    side: drawSide(g, result),
    roofPlan: drawRoofPlan(g, result),
    foundationBracing: drawFoundationBracing(
      g,
      extras.fnd,
      extras.brc,
      extras.bracedBaysLong,
      extras.braceType,
    ),
  };
}

export type { ShedFrame };
