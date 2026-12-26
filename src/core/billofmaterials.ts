// ============================================================================
// Stykliste (bill of materials) — derives quantities and lengths of every
// timber member and the roofing area from the geometry + chosen sections, ready
// for purchasing. Lengths are rounded up to standard stock lengths and a waste
// allowance is added so the numbers can go straight into an order.
// ============================================================================

import { deriveFrame } from "./geometry";
import type { CalcInput, CalcResult, MemberResult } from "./types";
import { isDuopitch, isMonoplane } from "./types";

/** Standard purchasable timber lengths in Denmark [m]. */
export const STD_STOCK_LENGTHS = [2.4, 3.0, 3.6, 4.2, 4.8, 5.4, 6.0];

/** Waste/cut allowance added to net timber length. */
export const WASTE_FACTOR = 0.1; // 10 %
/** Roofing area waste allowance (overlaps, cuts). */
export const ROOF_WASTE_FACTOR = 0.15; // 15 %

export interface BomLine {
  /** Element name, e.g. "Spær 45×195". */
  item: string;
  /** Section text, e.g. "45×195 mm" (empty for sheet goods). */
  section: string;
  /** Number of pieces. */
  qty: number;
  /** Cut length of each piece [m] (0 for area-based lines). */
  pieceLength: number;
  /** Standard stock length each piece is cut from [m] (0 if n/a). */
  stockLength: number;
  /** Total net running metres (qty × pieceLength) or area for sheets [m or m²]. */
  totalMetres: number;
  /** Unit for the total ("lbm" running metres, or "m²"). */
  unit: "lbm" | "m²" | "stk";
  /** Free-text note. */
  note?: string;
}

export interface BomResult {
  lines: BomLine[];
  /** Total timber volume [m³] incl. waste. */
  timberVolume: number;
  /** Total roofing area incl. waste [m²]. */
  roofingArea: number;
  notes: string[];
}

type Section = Pick<MemberResult, "width" | "height">;

function roundToStock(len: number): number {
  for (const s of STD_STOCK_LENGTHS) {
    if (s >= len) return s;
  }
  // longer than the longest stock: return smallest multiple that covers it
  return Math.ceil(len / STD_STOCK_LENGTHS[STD_STOCK_LENGTHS.length - 1]) *
    STD_STOCK_LENGTHS[STD_STOCK_LENGTHS.length - 1];
}

function timberLine(
  name: string,
  member: Section,
  qty: number,
  pieceLength: number,
  note?: string,
): BomLine {
  const stock = roundToStock(pieceLength);
  const section = `${member.width}×${member.height} mm`;
  return {
    item: `${name} ${section}`,
    section,
    qty,
    pieceLength: Math.round(pieceLength * 100) / 100,
    stockLength: stock,
    totalMetres: Math.round(qty * pieceLength * 100) / 100,
    unit: "lbm",
    note,
  };
}

/**
 * Build the full bill of materials. Uses the same frame derivation as the
 * drawings so counts/lengths are consistent with what the user sees.
 */
export function buildBillOfMaterials(
  input: CalcInput,
  result: CalcResult,
): BomResult {
  const g = input.geometry;
  const frame = deriveFrame(g);
  const { rafter, batten, post, wallPlate } = result.members;

  const lines: BomLine[] = [];

  // --- Spær (rafters). Duopitch (saddle/hip) → 2 per rafter position; mono/flat → 1. ---
  const raftersPerPos = isDuopitch(g.roofType) ? 2 : 1;
  const rafterQty = frame.rafterCount * raftersPerPos;
  const rafterLen = frame.rafterLength + 0.15; // + overhang/eave allowance
  lines.push(
    timberLine("Spær", rafter, rafterQty, rafterLen, `${frame.rafterCount} spærfag`),
  );

  // --- Gratspær (hip rafters), only for hip roofs. ---
  if (frame.hipRafterCount > 0) {
    lines.push(
      timberLine(
        "Gratspær",
        result.members.hipRafter ?? rafter,
        frame.hipRafterCount,
        frame.hipRafterLength + 0.15,
        "valmtag — 4 grater til hjørnerne",
      ),
    );
  }

  // --- Bindbjælker (tie beams): one per rafter pair, wall to wall. ---
  if (result.thrust) {
    const t = result.thrust;
    lines.push(
      timberLine(
        "Bindbjælke",
        t,
        frame.rafterCount,
        t.length,
        `1 pr. spærfag, ${t.nailsPerJoint} søm 3,1×90 i hver ende`,
      ),
    );
  }

  // --- Rem (wall plates): one per long wall, made of stock lengths. ---
  const remPerWall = Math.ceil(g.length / roundToStock(Math.min(g.length, 6)));
  const remQty = 2 * Math.max(1, remPerWall);
  const remPieceLen = g.length / Math.max(1, remPerWall);
  lines.push(
    timberLine("Rem", wallPlate, remQty, remPieceLen, "2 langvægge, samlet af stdlængder"),
  );

  // --- Stolper (posts): postCount per long wall × 2 walls. ---
  if (isMonoplane(g.roofType) && frame.ridgeHeight - g.wallHeight > 0.01) {
    lines.push(
      timberLine("Stolpe", post, frame.postCount, g.wallHeight, "lav side"),
      timberLine("Stolpe", post, frame.postCount, frame.ridgeHeight, "høj side"),
    );
  } else {
    const postQty = 2 * frame.postCount;
    lines.push(
      timberLine("Stolpe", post, postQty, g.wallHeight, `${frame.postCount} pr. langvæg`),
    );
  }

  // --- Taglægter (battens): rows up each slope × slopes × length. ---
  const battenSpacing = 0.35; // m, matches dimension.ts
  const rowsPerSlope = Math.ceil(frame.rafterLength / battenSpacing) + 1;
  const slopes = isDuopitch(g.roofType) ? 2 : 1;
  // number of pieces = rows × slopes × (length / stock length), rounded up
  const battenPiecesPerRow = Math.ceil(g.length / 4.8);
  const battenQty = rowsPerSlope * slopes * battenPiecesPerRow;
  const battenPieceLen = g.length / battenPiecesPerRow;
  lines.push(
    timberLine(
      "Taglægte",
      batten,
      battenQty,
      battenPieceLen,
      `${rowsPerSlope} rækker/tagflade × ${slopes} flade(r)`,
    ),
  );

  // --- Roofing area (sheet/tile) with overlap waste. ---
  const roofPlaneArea = frame.rafterLength * g.length * slopes; // m² actual roof
  const roofingArea = roofPlaneArea * (1 + ROOF_WASTE_FACTOR);
  lines.push({
    item: `Tagbeklædning (${roofingLabel(input)})`,
    section: "",
    qty: 1,
    pieceLength: 0,
    stockLength: 0,
    totalMetres: Math.round(roofingArea * 10) / 10,
    unit: "m²",
    note: `Tagflade ${Math.round(roofPlaneArea * 10) / 10} m² + ${Math.round(ROOF_WASTE_FACTOR * 100)}% spild`,
  });

  // --- Undertag / underlay same area as roof planes. ---
  lines.push({
    item: "Undertag",
    section: "",
    qty: 1,
    pieceLength: 0,
    stockLength: 0,
    totalMetres: Math.round(roofingArea * 10) / 10,
    unit: "m²",
    note: "Samme areal som tagflade inkl. spild",
  });

  // --- Timber volume incl. waste (sum of section × total length × waste). ---
  let timberVolume = 0;
  for (const l of lines) {
    if (l.unit !== "lbm") continue;
    // find section from item text via the member sections
    const m = memberForItem(l.item, result);
    if (!m) continue;
    const areaM2 = (m.width / 1000) * (m.height / 1000);
    timberVolume += areaM2 * l.totalMetres * (1 + WASTE_FACTOR);
  }
  timberVolume = Math.round(timberVolume * 1000) / 1000;

  const notes: string[] = [];
  notes.push(
    `Længder er rundet op til standard lagerlængder (${STD_STOCK_LENGTHS.map((s) => s.toFixed(1)).join(", ")} m).`,
  );
  notes.push(
    `Tømmer inkl. ${Math.round(WASTE_FACTOR * 100)}% skæringsspild; tag inkl. ${Math.round(ROOF_WASTE_FACTOR * 100)}% overlæg/spild.`,
  );
  notes.push(
    "Beslag, skruer, søm, inddækninger og fundamentbeton er ikke medregnet — tillæg efter behov.",
  );

  return {
    lines,
    timberVolume,
    roofingArea: Math.round(roofingArea * 10) / 10,
    notes,
  };
}

function memberForItem(item: string, result: CalcResult): Section | null {
  if (item.startsWith("Spær")) return result.members.rafter;
  if (item.startsWith("Gratspær")) return result.members.hipRafter ?? result.members.rafter;
  if (item.startsWith("Bindbjælke")) return result.thrust;
  if (item.startsWith("Rem")) return result.members.wallPlate;
  if (item.startsWith("Stolpe")) return result.members.post;
  if (item.startsWith("Taglægte")) return result.members.batten;
  return null;
}

function roofingLabel(input: CalcInput): string {
  const map: Record<string, string> = {
    tagpap: "tagpap",
    staaltag: "ståltag",
    tegl: "tegl",
    betontegl: "betontegl",
    fibercement: "fibercement",
  };
  return map[input.material.roofing] ?? input.material.roofing;
}

// ---------------------------------------------------------------------------
// CSV EXPORT — Danish-Excel friendly: semicolon delimiter, comma decimals,
// quoted fields. Prepend a UTF-8 BOM at download time so Excel reads æøå.
// ---------------------------------------------------------------------------

/** Format a number with a comma decimal separator (Danish locale). */
function nk(n: number, decimals = 2): string {
  return n.toFixed(decimals).replace(".", ",");
}

/** Escape a CSV field for semicolon-separated output. */
function csvField(s: string): string {
  const needsQuote = /[";\n]/.test(s);
  const esc = s.replace(/"/g, '""');
  return needsQuote ? `"${esc}"` : esc;
}

/**
 * Render a bill of materials as a semicolon-separated CSV string
 * (without BOM). Columns match the on-screen table plus explicit numeric
 * columns so it is usable directly in a spreadsheet.
 */
export function bomToCsv(bom: BomResult): string {
  const rows: string[][] = [];
  rows.push([
    "Element",
    "Dimension",
    "Antal (stk)",
    "Længde pr. stk (m)",
    "Lagerlængde (m)",
    "I alt",
    "Enhed",
    "Note",
  ]);
  for (const l of bom.lines) {
    rows.push([
      l.item,
      l.section,
      String(l.qty),
      l.pieceLength ? nk(l.pieceLength) : "",
      l.stockLength ? nk(l.stockLength, 1) : "",
      nk(l.totalMetres, 1),
      l.unit,
      l.note ?? "",
    ]);
  }
  // Blank line + summary rows.
  rows.push([]);
  rows.push(["Tømmer i alt (inkl. spild)", "", "", "", "", nk(bom.timberVolume), "m³", ""]);
  rows.push(["Tagareal (inkl. spild)", "", "", "", "", nk(bom.roofingArea, 1), "m²", ""]);

  return rows.map((r) => r.map(csvField).join(";")).join("\r\n");
}
