// ============================================================================
// Small 3D frame solver — Euler-Bernoulli beams with six degrees of freedom per
// node, pin-ended trusses, hinged beam ends, second-order (P-delta) effects and
// ground springs that yield. Units: kN and m throughout.
//
// The stiffness matrix is stored as a skyline and factorised as L·D·Lᵀ. Nodes
// are numbered along the building, which keeps the skyline short enough that a
// whole shed solves in a few milliseconds, so sliders can drive it live.
// ============================================================================

export type Vec3 = [number, number, number];

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => {
  const n = norm(a);
  return [a[0] / n, a[1] / n, a[2] / n];
};
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Local degrees of freedom at a beam end: rotation about local x, y and z. */
export type Release = "ry" | "rz";

export type PDelta = "both" | "strong" | "held" | "none";

export interface BeamOptions {
  /** Which way the section's height points. */
  up: Vec3;
  /** Rotations that the joint at the start / end does not hold. */
  releaseStart?: Release[];
  releaseEnd?: Release[];
  /** Axial stiffness of the joints at both ends in series with the timber [kN/m]. */
  jointStiffness?: number;
  /**
   * Where the axial force adds to the bending (P-delta): in both directions, only
   * about the strong axis, or not at all. Rafters are held sideways by battens
   * along their whole length, which the model does not show one by one. "held" is
   * for posts: cladding keeps them from buckling in the plane of the wall, but the
   * wall as a whole can still lean over.
   */
  pDelta?: PDelta;
}

export interface Element {
  i: number;
  j: number;
  group: string;
  /** Section width and height [m]. */
  b: number;
  h: number;
  L: number;
  /** Rows are the local x, y and z axes in global coordinates. */
  R: [Vec3, Vec3, Vec3];
  EA: number;
  EIy: number;
  EIz: number;
  GJ: number;
  releases: number[];
  truss: boolean;
  pDelta: PDelta;
}

export interface GroundSpring {
  node: number;
  /** Stiffness for the six global directions [kN/m, kNm/rad]. */
  k: number[];
  /** Moment at which rotation about global x and z yields [kNm]. */
  yieldX: number;
  yieldZ: number;
}

export interface LoadCase {
  /** Nodal forces, six per node. */
  nodal: Float64Array;
  /** Uniform load per metre on each element, in global directions [kN/m]. */
  line: Vec3[];
}

export interface Solution {
  /** Displacements, six per node [m, rad]. */
  u: Float64Array;
  /** Axial force in each element, tension positive [kN]. */
  N: Float64Array;
  /** Local end displacements of each element, including at hinges. */
  local: Float64Array[];
  /** Local end forces of each element. */
  force: Float64Array[];
  /** False when the frame gives way. */
  stable: boolean;
  /** True when at least one ground spring has yielded. */
  yielded: boolean;
}

export interface SolveOptions {
  /** Include the extra lean from the axial forces. */
  secondOrder?: boolean;
  /** Let ground springs yield. */
  plastic?: boolean;
  /** Displacement at which the frame counts as fallen [m]. */
  collapseAt?: number;
}

export class Frame3D {
  readonly nodes: Vec3[] = [];
  readonly elements: Element[] = [];
  readonly ground: GroundSpring[] = [];

  node(p: Vec3): number {
    this.nodes.push(p);
    return this.nodes.length - 1;
  }

  beam(
    i: number,
    j: number,
    b: number,
    h: number,
    E: number,
    group: string,
    opt: BeamOptions,
  ): number {
    const d = sub(this.nodes[j], this.nodes[i]);
    const L = norm(d);
    const ex = unit(d);
    const ey = unit(cross(opt.up, ex));
    const ez = cross(ex, ey);
    const A = b * h;
    const small = Math.min(b, h);
    const large = Math.max(b, h);
    let EA = E * A;
    if (opt.jointStiffness) EA = L / (L / EA + 1 / opt.jointStiffness);
    const G = E / 16;
    const rel: number[] = [];
    for (const r of opt.releaseStart ?? []) rel.push(r === "ry" ? 4 : 5);
    for (const r of opt.releaseEnd ?? []) rel.push(r === "ry" ? 10 : 11);
    this.elements.push({
      i,
      j,
      group,
      b,
      h,
      L,
      R: [ex, ey, ez],
      EA,
      EIy: (E * b * h ** 3) / 12,
      EIz: (E * h * b ** 3) / 12,
      GJ: G * large * small ** 3 * (1 / 3 - (0.21 * small) / large),
      releases: rel,
      truss: false,
      pDelta: opt.pDelta ?? "both",
    });
    return this.elements.length - 1;
  }

  /** A bar that only takes force along its length. `k` is its stiffness [kN/m]. */
  bar(i: number, j: number, k: number, group: string, b = 0, h = 0): number {
    const L = norm(sub(this.nodes[j], this.nodes[i]));
    const ex = unit(sub(this.nodes[j], this.nodes[i]));
    const up: Vec3 = Math.abs(ex[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const ey = unit(cross(up, ex));
    this.elements.push({
      i,
      j,
      group,
      b,
      h,
      L,
      R: [ex, ey, cross(ex, ey)],
      EA: k * L,
      EIy: 0,
      EIz: 0,
      GJ: 0,
      releases: [],
      truss: true,
      pDelta: "none",
    });
    return this.elements.length - 1;
  }

  emptyLoad(): LoadCase {
    return {
      nodal: new Float64Array(6 * this.nodes.length),
      line: this.elements.map(() => [0, 0, 0]),
    };
  }

  /** Sum of all applied force in the three global directions [kN]. */
  totalLoad(load: LoadCase): Vec3 {
    const t: Vec3 = [0, 0, 0];
    for (let n = 0; n < this.nodes.length; n++)
      for (let d = 0; d < 3; d++) t[d] += load.nodal[6 * n + d];
    this.elements.forEach((e, a) => {
      for (let d = 0; d < 3; d++) t[d] += load.line[a][d] * e.L;
    });
    return t;
  }

  /** Force the ground gives back in the three global directions [kN]. */
  reaction(s: Solution): Vec3 {
    const t: Vec3 = [0, 0, 0];
    for (const g of this.ground)
      for (let d = 0; d < 3; d++) t[d] -= g.k[d] * s.u[6 * g.node + d];
    return t;
  }

  /** Local stiffness (12 × 12) and the nodal load that replaces the line load. */
  private localSystem(
    e: Element,
    q: Vec3,
    N: number,
  ): { k: Float64Array; f: Float64Array } {
    const k = new Float64Array(144);
    const f = new Float64Array(12);
    const L = e.L;
    const add = (r: number, c: number, v: number) => (k[r * 12 + c] += v);
    const pair = (d: number, v: number) => {
      add(d, d, v);
      add(d + 6, d + 6, v);
      add(d, d + 6, -v);
      add(d + 6, d, -v);
    };
    pair(0, e.EA / L);
    const ql: Vec3 = [dot(e.R[0], q), dot(e.R[1], q), dot(e.R[2], q)];
    if (e.truss) {
      for (let d = 0; d < 3; d++) {
        f[d] += (ql[d] * L) / 2;
        f[d + 6] += (ql[d] * L) / 2;
      }
      return { k, f };
    }
    pair(3, e.GJ / L);
    const bend = (v: number, r: number, EI: number, s: number, N: number) => {
      const ix = [v, r, v + 6, r + 6];
      const b = (12 * EI) / L ** 3;
      const c = ((6 * EI) / L ** 2) * s;
      const d = (4 * EI) / L;
      const g = (2 * EI) / L;
      const m = [
        [b, c, -b, c],
        [c, d, -c, g],
        [-b, -c, b, -c],
        [c, g, -c, d],
      ];
      const n = N / (30 * L);
      const t = 3 * L * s;
      const geo = [
        [36, t, -36, t],
        [t, 4 * L * L, -t, -L * L],
        [-36, -t, 36, -t],
        [t, -L * L, -t, 4 * L * L],
      ];
      for (let a = 0; a < 4; a++)
        for (let o = 0; o < 4; o++) add(ix[a], ix[o], m[a][o] + n * geo[a][o]);
    };
    if (e.pDelta === "held") pair(1, N / L);
    bend(1, 5, e.EIz, 1, e.pDelta === "both" ? N : 0);
    bend(2, 4, e.EIy, -1, e.pDelta === "none" ? 0 : N);
    f[0] = f[6] = (ql[0] * L) / 2;
    f[1] = f[7] = (ql[1] * L) / 2;
    f[5] = (ql[1] * L * L) / 12;
    f[11] = -f[5];
    f[2] = f[8] = (ql[2] * L) / 2;
    f[4] = -(ql[2] * L * L) / 12;
    f[10] = -f[4];
    return { k, f };
  }

  solve(load: LoadCase, opt: SolveOptions = {}): Solution {
    const n = 6 * this.nodes.length;
    const collapseAt = opt.collapseAt ?? 0.5;
    // Number the nodes along the building (z), then across, to keep the skyline short.
    const order = this.nodes
      .map((_, a) => a)
      .sort(
        (a, b) =>
          this.nodes[a][2] - this.nodes[b][2] || this.nodes[a][0] - this.nodes[b][0],
      );
    const eq = new Int32Array(n);
    order.forEach((node, a) => {
      for (let d = 0; d < 6; d++) eq[6 * node + d] = 6 * a + d;
    });
    const first = new Int32Array(n);
    for (let a = 0; a < n; a++) first[a] = a - (a % 6);
    for (const e of this.elements) {
      const p = eq[6 * e.i];
      const q = eq[6 * e.j];
      const lo = Math.min(p, q);
      const hi = Math.max(p, q);
      for (let d = 0; d < 6; d++) first[hi + d] = Math.min(first[hi + d], lo);
    }
    const ptr = new Int32Array(n + 1);
    for (let a = 0; a < n; a++) ptr[a + 1] = ptr[a] + (a - first[a] + 1);
    const at = (r: number, c: number) => ptr[r] + c - first[r];

    const N = new Float64Array(this.elements.length);
    const scale = this.ground.map(() => [1, 1]);
    const rounds = opt.plastic ? 40 : opt.secondOrder ? 4 : 1;
    let u = new Float64Array(n);
    let local: Float64Array[] = [];
    let force: Float64Array[] = [];
    let stable = true;
    let yielded = false;
    let last = Infinity;

    for (let round = 0; round < rounds; round++) {
      const K = new Float64Array(ptr[n]);
      const F = new Float64Array(n);
      for (let a = 0; a < n; a++) {
        F[eq[a]] = load.nodal[a];
        // A trace of rotational stiffness: a joint where every member is hinged
        // would otherwise spin freely.
        if (a % 6 > 2) K[at(eq[a], eq[a])] += 0.001;
      }
      this.ground.forEach((g, a) => {
        for (let d = 0; d < 6; d++) {
          const s = d === 3 ? scale[a][0] : d === 5 ? scale[a][1] : 1;
          const r = eq[6 * g.node + d];
          K[at(r, r)] += g.k[d] * s;
        }
      });

      const kept: Array<{
        k: Float64Array;
        f: Float64Array;
        inv: number[][];
      }> = [];
      this.elements.forEach((e, a) => {
        const { k, f } = this.localSystem(
          e,
          load.line[a],
          round && opt.secondOrder ? N[a] : 0,
        );
        // Take the hinged rotations out of the element before it is assembled.
        const rel = e.releases;
        let inv: number[][] = [];
        const kc = k.slice();
        const fc = f.slice();
        if (rel.length) {
          inv = invert(rel.map((r) => rel.map((c) => k[r * 12 + c])));
          for (let r = 0; r < 12; r++) {
            const w = rel.map((_, q) =>
              rel.reduce((sum, p, o) => sum + k[r * 12 + p] * inv[o][q], 0),
            );
            for (let c = 0; c < 12; c++)
              kc[r * 12 + c] -= rel.reduce(
                (sum, p, q) => sum + w[q] * k[p * 12 + c],
                0,
              );
            fc[r] -= rel.reduce((sum, p, q) => sum + w[q] * f[p], 0);
          }
        }
        kept.push({ k, f, inv });
        assemble(e, kc, fc, eq, K, F, at);
      });

      stable = factorise(K, ptr, first, n) && stable;
      if (!stable) break;
      back(K, F, ptr, first, n);
      u = new Float64Array(n);
      for (let a = 0; a < n; a++) u[a] = F[eq[a]];

      local = [];
      force = [];
      this.elements.forEach((e, a) => {
        const { k, f, inv } = kept[a];
        const d = new Float64Array(12);
        for (let end = 0; end < 2; end++) {
          const node = 6 * (end ? e.j : e.i);
          for (let part = 0; part < 2; part++)
            for (let r = 0; r < 3; r++)
              d[6 * end + 3 * part + r] =
                e.R[r][0] * u[node + 3 * part] +
                e.R[r][1] * u[node + 3 * part + 1] +
                e.R[r][2] * u[node + 3 * part + 2];
        }
        if (e.releases.length) {
          for (const r of e.releases) d[r] = 0;
          const rhs = e.releases.map((r) => {
            let sum = f[r];
            for (let c = 0; c < 12; c++) sum -= k[r * 12 + c] * d[c];
            return sum;
          });
          e.releases.forEach((r, q) => {
            d[r] = inv[q].reduce((sum, v, o) => sum + v * rhs[o], 0);
          });
        }
        const s = new Float64Array(12);
        for (let r = 0; r < 12; r++) {
          let sum = -f[r];
          for (let c = 0; c < 12; c++) sum += k[r * 12 + c] * d[c];
          s[r] = sum;
        }
        local.push(d);
        force.push(s);
        N[a] = (s[6] - s[0]) / 2;
      });

      let largest = 0;
      for (let a = 0; a < n; a++)
        if (a % 6 < 3) largest = Math.max(largest, Math.abs(u[a]));
      if (largest > collapseAt) {
        stable = false;
        break;
      }
      if (opt.plastic) {
        this.ground.forEach((g, a) => {
          const mx = Math.abs(g.k[3] * u[6 * g.node + 3]);
          const mz = Math.abs(g.k[5] * u[6 * g.node + 5]);
          scale[a][0] = Math.min(1, g.yieldX / Math.max(mx, 1e-9));
          scale[a][1] = Math.min(1, g.yieldZ / Math.max(mz, 1e-9));
          if (scale[a][0] < 1 || scale[a][1] < 1) yielded = true;
        });
      }
      if (round > 2 && Math.abs(largest - last) < 1e-3 * largest + 1e-6) break;
      last = largest;
    }
    return { u, N, local, force, stable, yielded };
  }

  /** Bending moment about the local y (strong) and z axes, at `t` ∈ [0, 1] [kNm]. */
  moment(s: Solution, load: LoadCase, a: number, t: number): [number, number] {
    const e = this.elements[a];
    const f = s.force[a];
    const x = t * e.L;
    const qy = dot(e.R[1], load.line[a]);
    const qz = dot(e.R[2], load.line[a]);
    return [
      -f[4] - f[2] * x - (qz * x * x) / 2,
      -f[5] + f[1] * x + (qy * x * x) / 2,
    ];
  }

  /** Displacement of a point on an element, in global directions [m]. */
  displacement(s: Solution, load: LoadCase, a: number, t: number): Vec3 {
    const e = this.elements[a];
    const d = s.local[a];
    if (!d) return [0, 0, 0];
    const L = e.L;
    const h1 = 1 - 3 * t * t + 2 * t ** 3;
    const h2 = L * (t - 2 * t * t + t ** 3);
    const h3 = 3 * t * t - 2 * t ** 3;
    const h4 = L * (t ** 3 - t * t);
    const bow = (q: number, EI: number) =>
      EI ? (q * L ** 4 * t * t * (1 - t) ** 2) / (24 * EI) : 0;
    const ax = d[0] * (1 - t) + d[6] * t;
    let ay: number;
    let az: number;
    if (e.truss) {
      ay = d[1] * (1 - t) + d[7] * t;
      az = d[2] * (1 - t) + d[8] * t;
    } else {
      ay =
        h1 * d[1] + h2 * d[5] + h3 * d[7] + h4 * d[11] +
        bow(dot(e.R[1], load.line[a]), e.EIz);
      az =
        h1 * d[2] - h2 * d[4] + h3 * d[8] - h4 * d[10] +
        bow(dot(e.R[2], load.line[a]), e.EIy);
    }
    return [0, 1, 2].map(
      (g) => e.R[0][g] * ax + e.R[1][g] * ay + e.R[2][g] * az,
    ) as Vec3;
  }
}

/** Inverse of a small matrix (up to 4 × 4) by Gauss-Jordan elimination. */
function invert(m: number[][]): number[][] {
  const n = m.length;
  const a = m.map((r, i) => [...r, ...r.map((_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++)
      if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    [a[c], a[p]] = [a[p], a[c]];
    const v = a[c][c] || 1e-12;
    for (let k = 0; k < 2 * n; k++) a[c][k] /= v;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const w = a[r][c];
      if (w) for (let k = 0; k < 2 * n; k++) a[r][k] -= w * a[c][k];
    }
  }
  return a.map((r) => r.slice(n));
}

/** Turn an element's local system to global directions and add it to K and F. */
function assemble(
  e: Element,
  k: Float64Array,
  f: Float64Array,
  eq: Int32Array,
  K: Float64Array,
  F: Float64Array,
  at: (r: number, c: number) => number,
): void {
  const base = [6 * e.i, 6 * e.i + 3, 6 * e.j, 6 * e.j + 3];
  for (let p = 0; p < 4; p++) {
    for (let g = 0; g < 3; g++) {
      let sum = 0;
      for (let r = 0; r < 3; r++) sum += e.R[r][g] * f[3 * p + r];
      F[eq[base[p] + g]] += sum;
    }
    for (let q = 0; q < 4; q++) {
      for (let g = 0; g < 3; g++) {
        const row = eq[base[p] + g];
        for (let c = 0; c < 3; c++) {
          const col = eq[base[q] + c];
          if (col > row) continue;
          let sum = 0;
          for (let r = 0; r < 3; r++)
            for (let o = 0; o < 3; o++)
              sum += e.R[r][g] * k[(3 * p + r) * 12 + 3 * q + o] * e.R[o][c];
          K[at(row, col)] += sum;
        }
      }
    }
  }
}

/** Skyline L·D·Lᵀ in place. Returns false if the frame has no stiffness left. */
function factorise(
  K: Float64Array,
  ptr: Int32Array,
  first: Int32Array,
  n: number,
): boolean {
  const D = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const fi = first[i];
    const pi = ptr[i] - fi;
    for (let j = fi; j < i; j++) {
      const lo = Math.max(fi, first[j]);
      const pj = ptr[j] - first[j];
      let sum = K[pi + j];
      for (let k = lo; k < j; k++) sum -= K[pi + k] * K[pj + k];
      K[pi + j] = sum;
    }
    let d = K[pi + i];
    for (let j = fi; j < i; j++) {
      const v = K[pi + j];
      const l = v / D[j];
      d -= v * l;
      K[pi + j] = l;
    }
    if (!(d > 1e-9)) return false;
    D[i] = d;
    K[pi + i] = d;
    // The inner loop above needs L·D in row i but plain L in the rows before it.
  }
  return true;
}

/** Solve with the factors from `factorise`; F becomes the solution. */
function back(
  K: Float64Array,
  F: Float64Array,
  ptr: Int32Array,
  first: Int32Array,
  n: number,
): void {
  for (let i = 0; i < n; i++) {
    const p = ptr[i] - first[i];
    let sum = F[i];
    for (let j = first[i]; j < i; j++) sum -= K[p + j] * F[j];
    F[i] = sum;
  }
  for (let i = 0; i < n; i++) F[i] /= K[ptr[i] - first[i] + i];
  for (let i = n - 1; i >= 0; i--) {
    const p = ptr[i] - first[i];
    const v = F[i];
    for (let j = first[i]; j < i; j++) F[j] -= K[p + j] * v;
  }
}
