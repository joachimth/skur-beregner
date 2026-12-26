// ============================================================================
// The sun over Denmark: where it stands at a given day and hour, which part of
// the floor it hits through a window, and how much daylight an overcast sky
// gives inside. Sun position from the standard declination and equation-of-time
// formulas for 56° N, 10.5° E (within about half a degree).
// ============================================================================

const LATITUDE = (56 * Math.PI) / 180;
const LONGITUDE = 10.5;
const deg = Math.PI / 180;

export interface SunPosition {
  /** Unit vector towards the sun. */
  east: number;
  north: number;
  up: number;
  /** Height above the horizon and compass direction [degrees]. */
  altitude: number;
  azimuth: number;
}

/** Danish clock is one hour ahead of UTC, two in summer time. */
export const isSummerTime = (day: number) => day >= 88 && day < 300;
export const clockToUtc = (day: number, clock: number) =>
  clock - (isSummerTime(day) ? 2 : 1);

/** Sun position on day 1–365 at a Danish clock time. */
export function sunPosition(day: number, clock: number): SunPosition {
  const utc = clockToUtc(day, clock);
  const b = (2 * Math.PI * (day - 81)) / 364;
  const eot = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
  const dec = 23.45 * deg * Math.sin((2 * Math.PI * (284 + day)) / 365);
  const hour = 15 * deg * (utc + LONGITUDE / 15 + eot / 60 - 12);
  const up =
    Math.sin(LATITUDE) * Math.sin(dec) +
    Math.cos(LATITUDE) * Math.cos(dec) * Math.cos(hour);
  const east = -Math.cos(dec) * Math.sin(hour);
  const north =
    Math.cos(LATITUDE) * Math.sin(dec) -
    Math.sin(LATITUDE) * Math.cos(dec) * Math.cos(hour);
  return {
    east,
    north,
    up,
    altitude: Math.asin(up) / deg,
    azimuth: (Math.atan2(east, north) / deg + 360) % 360,
  };
}

/** A window in a wall: seen from inside, with `x` 0 at the wall. */
export interface Window {
  width: number;
  height: number;
  /** Height of the lower edge above the floor [m]. */
  sill: number;
  /** Room depth away from the wall and length along it [m]. */
  roomDepth: number;
  roomLength: number;
}

export interface Pt2 {
  /** Distance from the window wall [m]. */
  x: number;
  /** Position along the wall from the middle of the window [m]. */
  y: number;
}

/**
 * Sun patch on the floor. `facing` is the compass direction the window looks
 * towards [degrees]. Seen from inside looking out, `y` runs to the left of the
 * facing direction. Empty when the sun does not reach the floor.
 */
export function sunPatch(sun: SunPosition, facing: number, w: Window): Pt2[] {
  if (sun.up <= 0.01) return [];
  const f = facing * deg;
  // Sun direction split into "out through the window" and "along the wall".
  const out = sun.east * Math.sin(f) + sun.north * Math.cos(f);
  const along = -sun.east * Math.cos(f) + sun.north * Math.sin(f);
  if (out <= 0.02) return [];
  const at = (y: number, z: number): Pt2 => ({
    x: (z / sun.up) * out,
    y: y - (z / sun.up) * along,
  });
  let p = [
    at(-w.width / 2, w.sill),
    at(w.width / 2, w.sill),
    at(w.width / 2, w.sill + w.height),
    at(-w.width / 2, w.sill + w.height),
  ];
  p = clip(p, (q) => w.roomDepth - q.x);
  p = clip(p, (q) => w.roomLength / 2 - q.y);
  p = clip(p, (q) => w.roomLength / 2 + q.y);
  return p;
}

/** Cut a polygon to the side where `inside` is positive (it must be linear). */
function clip(poly: Pt2[], inside: (p: Pt2) => number): Pt2[] {
  const out: Pt2[] = [];
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length];
    const da = inside(a);
    const db = inside(b);
    if (da >= 0) out.push(a);
    if (da >= 0 !== db >= 0) {
      const t = da / (da - db);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  });
  return out;
}

export const polygonArea = (p: Pt2[]) =>
  Math.abs(
    p.reduce((sum, a, i) => {
      const b = p[(i + 1) % p.length];
      return sum + a.x * b.y - b.x * a.y;
    }, 0),
  ) / 2;

/** Hours of direct sun on the floor through the window on a clear day. */
export function sunHours(day: number, facing: number, w: Window): number {
  let hours = 0;
  for (let t = 0.05; t < 24; t += 0.1)
    if (polygonArea(sunPatch(sunPosition(day, t), facing, w)) > 0.01) hours += 0.1;
  return hours;
}

/** Sunrise and sunset in Danish clock time. */
export function daylight(day: number): { rise: number; set: number } {
  let rise = 24;
  let set = 0;
  for (let t = 0; t < 24; t += 1 / 60)
    if (sunPosition(day, t).altitude > -0.83) {
      rise = Math.min(rise, t);
      set = Math.max(set, t);
    }
  return { rise, set };
}

/**
 * Daylight factor [%] at table height: the share of the light outside under an
 * overcast sky (CIE) that reaches a point `x` m from the window wall and `y` m
 * along it. Includes light thrown back by raw timber walls.
 */
export function daylightFactor(w: Window, x: number, y: number): number {
  const TABLE = 0.85;
  const GLASS = 0.8;
  const n = 16;
  const da = (w.width * w.height) / (n * n);
  let sum = 0;
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const dy = -w.width / 2 + (w.width * (i + 0.5)) / n - y;
      const dz = w.sill + (w.height * (j + 0.5)) / n - TABLE;
      if (dz <= 0) continue;
      const r2 = x * x + dy * dy + dz * dz;
      const s = dz / Math.sqrt(r2);
      sum += (((1 + 2 * s) / 3) * s * (x / Math.sqrt(r2)) * da) / r2;
    }
  const direct = (sum / ((7 * Math.PI) / 9)) * 100 * GLASS;
  const area =
    2 * w.roomDepth * w.roomLength + 2 * (w.roomDepth + w.roomLength) * 2.4;
  const reflected =
    (GLASS * w.width * w.height * (39 * 0.25 + 5 * 0.4)) / (area * (1 - 0.35));
  return direct + reflected;
}

/** Light outside under an overcast sky [lux], by the sun's height. */
export const overcastLux = (altitude: number) =>
  altitude <= 0 ? 0 : 300 + 21000 * Math.sin(altitude * deg);
