// ============================================================================
// Reads the finished airflow around the standard shed (4 × 6 m, 2.4 m walls,
// 20° gable roof, wind blowing evenly). It was solved once, with a lattice
// Boltzmann model on 14 cm cells, for three wind directions; the app only shows
// the mean flow. It does not follow the measurements on the form.
//
// Coordinates here: x across the shed, y up, z along it, origin on the floor in
// the middle. Speeds are relative to the wind at ridge height.
// ============================================================================

const NX = 37;
const NZ = 41;
const NY = 14;
const STEP = 0.45;
const X0 = -8.1;
const Z0 = -9;
const Y0 = STEP / 2;
const CELLS = NX * NZ * NY;
/** Points on the six outer faces: two slopes, two long walls, two gables. */
export const FACES = [
  { name: "roof", side: 1, nu: 16, nv: 30 },
  { name: "roof", side: -1, nu: 16, nv: 30 },
  { name: "wall", side: 1, nu: 30, nv: 12 },
  { name: "wall", side: -1, nu: 30, nv: 12 },
  { name: "gable", side: -1, nu: 24, nv: 14 },
  { name: "gable", side: 1, nu: 24, nv: 14 },
] as const;
const FACE_POINTS = FACES.reduce((n, f) => n + f.nu * f.nv, 0);

export type FlowDirection = "long" | "gable" | "corner";
const ORDER: FlowDirection[] = ["long", "gable", "corner"];

/** Where the wind blows towards, in x and z. */
export const FLOW_TOWARDS: Record<FlowDirection, [number, number]> = {
  long: [-1, 0],
  gable: [0, 1],
  corner: [-Math.SQRT1_2, Math.SQRT1_2],
};

export class Airflow {
  private readonly data: Int8Array;

  constructor(buffer: ArrayBuffer) {
    this.data = new Int8Array(buffer);
    if (this.data.length !== 3 * (3 * CELLS + FACE_POINTS))
      throw new Error("Luftdata har forkert længde");
  }

  /** Speed at a point, relative to the wind at ridge height. Zero outside the box. */
  velocity(dir: FlowDirection, x: number, y: number, z: number): [number, number, number] {
    const base = ORDER.indexOf(dir) * 3 * CELLS;
    const gx = (x - X0) / STEP;
    const gz = (z - Z0) / STEP;
    const gy = Math.max(0, (y - Y0) / STEP);
    if (gx < 0 || gz < 0 || gx >= NX - 1 || gz >= NZ - 1 || gy >= NY - 1)
      return [0, 0, 0];
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const iy = Math.floor(gy);
    const fx = gx - ix;
    const fz = gz - iz;
    const fy = gy - iy;
    const out: [number, number, number] = [0, 0, 0];
    for (let a = 0; a < 8; a++) {
      const px = a & 1;
      const pz = (a >> 1) & 1;
      const py = a >> 2;
      const weight =
        (px ? fx : 1 - fx) * (pz ? fz : 1 - fz) * (py ? fy : 1 - fy);
      const at = base + 3 * (((ix + px) * NZ + iz + pz) * NY + iy + py);
      out[0] += weight * this.data[at];
      out[2] += weight * this.data[at + 1];
      out[1] += weight * this.data[at + 2];
    }
    // Slow the wind down close to the ground, below the lowest cell centre.
    const low = y < Y0 ? Math.max(0.2, y / Y0) : 1;
    return [(out[0] * low) / 60, (out[1] * low) / 60, (out[2] * low) / 60];
  }

  /** Pressure coefficients at the points of one face, row by row. */
  pressure(dir: FlowDirection, face: number): number[] {
    let at = 9 * CELLS + ORDER.indexOf(dir) * FACE_POINTS;
    for (let k = 0; k < face; k++) at += FACES[k].nu * FACES[k].nv;
    const n = FACES[face].nu * FACES[face].nv;
    return Array.from(this.data.subarray(at, at + n), (v) => v / 50);
  }
}
