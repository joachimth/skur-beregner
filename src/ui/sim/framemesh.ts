// ============================================================================
// Draws the frame model with its movements enlarged, and the snow on top of it.
// ============================================================================

import * as THREE from "three";
import type { LoadCase, Solution, Vec3 } from "../../core/sim/frame3d";
import type { ShedModel } from "../../core/sim/shedframe";
import { COLOR } from "./types";

const SEGMENTS = 6;
const HIDDEN = new Set(["laegte", "skive"]);

export interface Shown {
  model: ShedModel;
  solution: Solution;
  load: LoadCase;
}

export interface Enlargement {
  /** Movements are drawn this many times larger. */
  factor: number;
  /** Largest real movement [m]. */
  largest: number;
}

/** Largest movement of any joint [m]. */
export function largestMove(s: Solution): number {
  let m = 0;
  for (let a = 0; a < s.u.length; a += 6)
    m = Math.max(m, Math.hypot(s.u[a], s.u[a + 1], s.u[a + 2]));
  return m;
}

/** Enlarge by `wanted`, but never draw a movement of more than `most` metres. */
export function enlarge(s: Solution, wanted: number, most = 1.1): Enlargement {
  const largest = largestMove(s);
  const factor = largest * wanted > most ? most / largest : wanted;
  return { factor, largest };
}

/** Moved position: enlarged, and bent over in an arc when it leans far. */
function moved(p: Vec3, d: Vec3, k: number, model: ShedModel): THREE.Vector3 {
  const g = model.input.geometry;
  const dx = d[0] * k;
  const dz = d[2] * k;
  const h = Math.max(1, model.shape.ridgeHeight);
  const y = Math.max(0.02, p[1] + d[1] * k - ((dx * dx + dz * dz) / (2 * h)) * (p[1] / h));
  return new THREE.Vector3(p[0] + dx - g.width / 2, y, p[2] + dz - g.length / 2);
}

export function nodePosition(shown: Shown, node: number, k: number): THREE.Vector3 {
  const u = shown.solution.u;
  return moved(
    shown.model.frame.nodes[node],
    [u[6 * node], u[6 * node + 1], u[6 * node + 2]],
    k,
    shown.model,
  );
}

/** All timber as one mesh. `color` picks a colour for each element. */
export function frameMesh(
  shown: Shown,
  k: number,
  color: (element: number, group: string) => string,
): THREE.Mesh {
  const { model, solution, load } = shown;
  const pos: number[] = [];
  const col: number[] = [];
  const c = new THREE.Color();
  model.frame.elements.forEach((e, a) => {
    if (HIDDEN.has(e.group)) return;
    c.set(color(a, e.group));
    const b = Math.max(e.b, 0.03) / 2;
    const h = Math.max(e.h, 0.03) / 2;
    const p0 = model.frame.nodes[e.i];
    const p1 = model.frame.nodes[e.j];
    const rings: THREE.Vector3[][] = [];
    const n = e.truss ? 1 : SEGMENTS;
    for (let s = 0; s <= n; s++) {
      const t = s / n;
      const d = model.frame.displacement(solution, load, a, t);
      const at: Vec3 = [0, 1, 2].map((q) => p0[q] + (p1[q] - p0[q]) * t) as Vec3;
      const m = moved(at, d, k, model);
      rings.push(
        [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ].map(([y, z]) =>
          m.clone().add(
            new THREE.Vector3(
              e.R[1][0] * y * b + e.R[2][0] * z * h,
              e.R[1][1] * y * b + e.R[2][1] * z * h,
              e.R[1][2] * y * b + e.R[2][2] * z * h,
            ),
          ),
        ),
      );
    }
    const tri = (...p: THREE.Vector3[]) => {
      for (const q of p) {
        pos.push(q.x, q.y, q.z);
        col.push(c.r, c.g, c.b);
      }
    };
    for (let s = 0; s < n; s++)
      for (let q = 0; q < 4; q++) {
        const r = (q + 1) % 4;
        tri(rings[s][q], rings[s + 1][q], rings[s + 1][r]);
        tri(rings[s][q], rings[s + 1][r], rings[s][r]);
      }
    for (const r of [rings[0], rings[n]]) {
      tri(r[0], r[1], r[2]);
      tri(r[0], r[2], r[3]);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  geometry.computeVertexNormals();
  return new THREE.Mesh(
    geometry,
    new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }),
  );
}

/** Lines from eave to top: one set for each slope of the roof. */
function slopeLines(shown: Shown, k: number): THREE.Vector3[][][] {
  const { slopes, hips } = shown.model;
  return [...slopes, ...hips].map((set) =>
    set.map((nodes) => nodes.map((n) => nodePosition(shown, n, k))),
  );
}

/** Point at share `t` of a line made of straight pieces. */
function along(line: THREE.Vector3[], t: number): THREE.Vector3 {
  const total = line.slice(1).reduce((s, p, i) => s + p.distanceTo(line[i]), 0);
  let left = t * total;
  for (let i = 1; i < line.length; i++) {
    const d = line[i].distanceTo(line[i - 1]);
    if (left <= d || i === line.length - 1)
      return line[i - 1].clone().lerp(line[i], d ? Math.min(1, left / d) : 0);
    left -= d;
  }
  return line[0].clone();
}

/** A layer that follows the roof: snow of some depth, or a thin see-through sheet. */
export function roofLayer(
  shown: Shown,
  k: number,
  depth: (side: number) => number,
  look: { color: string; opacity: number },
): THREE.Mesh {
  const pos: number[] = [];
  const STEPS = 8;
  const pair = shown.model.ridge.length > 0;
  const meets = (side: number) => pair && side < 2 && depth(1 - side) > 0;
  slopeLines(shown, k).forEach((lines, side) => {
    const h = depth(side);
    if (h <= 0) return;
    const grid = lines.map((l) =>
      Array.from({ length: STEPS + 1 }, (_, s) => along(l, s / STEPS)),
    );
    const base = 0.09;
    const p = (i: number, j: number, y: number) => {
      const q = grid[i][j];
      pos.push(q.x, q.y + base + y, q.z);
    };
    const cell = (a: number[], b: number[], c: number[], d: number[]) => {
      for (const v of [a, b, c, a, c, d]) p(v[0], v[1], v[2]);
    };
    const n = grid.length - 1;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < STEPS; j++)
        cell([i, j, h], [i + 1, j, h], [i + 1, j + 1, h], [i, j + 1, h]);
      cell([i, 0, 0], [i + 1, 0, 0], [i + 1, 0, h], [i, 0, h]);
      // Two slopes meet at the ridge: no end face between them.
      if (!meets(side))
        cell([i, STEPS, 0], [i + 1, STEPS, 0], [i + 1, STEPS, h], [i, STEPS, h]);
    }
    for (const i of [0, n])
      for (let j = 0; j < STEPS; j++)
        cell([i, j, 0], [i, j + 1, 0], [i, j + 1, h], [i, j, h]);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geometry.computeVertexNormals();
  return new THREE.Mesh(
    geometry,
    new THREE.MeshLambertMaterial({
      color: look.color,
      side: THREE.DoubleSide,
      transparent: look.opacity < 1,
      opacity: look.opacity,
      depthWrite: look.opacity >= 1,
    }),
  );
}

/** Colour of an element by how much of its strength it uses. */
export const useColor = (use: number) =>
  use > 1 ? COLOR.bad : use > 0.85 ? COLOR.warn : COLOR.ok;

/** Thin outline of the frame before anything moved. */
export function restOutline(model: ShedModel): THREE.LineSegments {
  const g = model.input.geometry;
  const pts: THREE.Vector3[] = [];
  for (const e of model.frame.elements) {
    if (HIDDEN.has(e.group)) continue;
    for (const n of [e.i, e.j]) {
      const p = model.frame.nodes[n];
      pts.push(new THREE.Vector3(p[0] - g.width / 2, p[1], p[2] - g.length / 2));
    }
  }
  return new THREE.LineSegments(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineBasicMaterial({ color: 0x5c554a, transparent: true, opacity: 0.45 }),
  );
}
