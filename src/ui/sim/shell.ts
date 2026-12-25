// ============================================================================
// The shed with walls and roof on, for the simulations where the cladding
// matters: sun, wind, rain and soil. Centred on the floor like the 3D view.
// ============================================================================

import * as THREE from "three";
import { deriveFrame, type ShedFrame } from "../../core/geometry";
import { isMonoplane, type ShedGeometry } from "../../core/types";

export interface ShellOptions {
  /** Leave the roof out of the picture, but let it throw shade. */
  hideRoof?: boolean;
  /** Draw the walls see-through. */
  glassWalls?: boolean;
  /** Window in the long wall at x = +width/2. */
  window?: { width: number; height: number; sill: number };
  /** Angle the two gable doors stand open [rad]. */
  doorsOpen?: number;
  roofColor?: number;
  overhang?: number;
}

export interface Shell {
  group: THREE.Group;
  shape: ShedFrame;
  roof: THREE.Group;
  /** Height of the roof surface above the floor at a point (0 outside). */
  roofY: (x: number, z: number) => number;
}

const quad = (...p: THREE.Vector3[]) => {
  const g = new THREE.BufferGeometry();
  const at = p.length === 4 ? [0, 1, 2, 0, 2, 3] : [0, 1, 2];
  g.setFromPoints(at.map((i) => p[i]));
  g.computeVertexNormals();
  return g;
};
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Ground that fades out, so there is no edge to see. */
export function groundPlane(size: number, color = 0xb9b58f): THREE.Mesh {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const x = c.getContext("2d")!;
  const fade = x.createRadialGradient(128, 128, 0, 128, 128, 128);
  fade.addColorStop(0, "rgba(255,255,255,1)");
  fade.addColorStop(0.45, "rgba(255,255,255,1)");
  fade.addColorStop(1, "rgba(255,255,255,0)");
  x.fillStyle = fade;
  x.fillRect(0, 0, 256, 256);
  const m = new THREE.Mesh(
    new THREE.CircleGeometry(size, 64),
    new THREE.MeshLambertMaterial({
      color,
      map: new THREE.CanvasTexture(c),
      transparent: true,
      depthWrite: false,
    }),
  );
  m.renderOrder = -1;
  m.rotation.x = -Math.PI / 2;
  m.position.y = -0.02;
  m.receiveShadow = true;
  return m;
}

export function buildShell(g: ShedGeometry, o: ShellOptions = {}): Shell {
  const shape = deriveFrame(g);
  const group = new THREE.Group();
  const roof = new THREE.Group();
  const w = g.width / 2;
  const l = g.length / 2;
  const mono = isMonoplane(g.roofType);
  const hip = g.roofType === "hip";
  const top = shape.ridgeHeight;
  const slope = Math.tan((g.roofPitch * Math.PI) / 180);
  const wood = () =>
    new THREE.MeshLambertMaterial({
      color: 0xc79a5b,
      side: THREE.DoubleSide,
      transparent: o.glassWalls ?? false,
      opacity: o.glassWalls ? 0.22 : 1,
      depthWrite: !o.glassWalls,
    });
  const wall = (geometry: THREE.BufferGeometry) => {
    const m = new THREE.Mesh(geometry, wood());
    m.castShadow = m.receiveShadow = true;
    group.add(m);
    return m;
  };

  // Long walls: x = -w is the high side of a mono roof.
  const high = mono ? top : g.wallHeight;
  wall(quad(V(-w, 0, -l), V(-w, 0, l), V(-w, high, l), V(-w, high, -l)));
  const win = o.window;
  if (win) {
    const a = win.width / 2;
    const y0 = win.sill;
    const y1 = win.sill + win.height;
    const h = g.wallHeight;
    wall(quad(V(w, 0, -l), V(w, 0, -a), V(w, h, -a), V(w, h, -l)));
    wall(quad(V(w, 0, a), V(w, 0, l), V(w, h, l), V(w, h, a)));
    wall(quad(V(w, 0, -a), V(w, 0, a), V(w, y0, a), V(w, y0, -a)));
    wall(quad(V(w, y1, -a), V(w, y1, a), V(w, h, a), V(w, h, -a)));
    const glass = new THREE.Mesh(
      quad(V(w, y0, -a), V(w, y0, a), V(w, y1, a), V(w, y1, -a)),
      new THREE.MeshBasicMaterial({
        color: 0xbfe0f5,
        transparent: true,
        opacity: 0.4,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    group.add(glass);
  } else
    wall(quad(V(w, 0, -l), V(w, 0, l), V(w, g.wallHeight, l), V(w, g.wallHeight, -l)));

  // Gables. The one at z = -l has the doors.
  const doorHalf = Math.min(0.8, w * 0.7);
  const doorTop = Math.min(2.0, g.wallHeight - 0.15);
  const gable = (z: number, door: boolean) => {
    const s = new THREE.Shape();
    s.moveTo(-w, 0);
    s.lineTo(-w, high);
    if (!mono && !hip) s.lineTo(0, top);
    s.lineTo(w, g.wallHeight);
    s.lineTo(w, 0);
    s.closePath();
    if (door) {
      const d = new THREE.Path();
      d.moveTo(-doorHalf, 0.02);
      d.lineTo(doorHalf, 0.02);
      d.lineTo(doorHalf, doorTop);
      d.lineTo(-doorHalf, doorTop);
      d.closePath();
      s.holes.push(d);
    }
    wall(new THREE.ShapeGeometry(s)).position.z = z;
  };
  gable(-l, true);
  gable(l, false);
  for (const side of [-1, 1]) {
    const hinge = new THREE.Group();
    hinge.position.set(side * doorHalf, 0, -l - 0.02);
    const leaf = new THREE.Mesh(
      new THREE.BoxGeometry(doorHalf - 0.01, doorTop - 0.04, 0.04),
      new THREE.MeshLambertMaterial({
        color: 0x9c7439,
        transparent: o.glassWalls ?? false,
        opacity: o.glassWalls ? 0.45 : 1,
      }),
    );
    leaf.position.set((-side * doorHalf) / 2, doorTop / 2, 0);
    leaf.castShadow = true;
    hinge.add(leaf);
    hinge.rotation.y = -side * (o.doorsOpen ?? 0);
    group.add(hinge);
  }

  // Roof, with a little overhang all round.
  const e = o.overhang ?? 0.2;
  const drop = e * slope;
  const roofMat = () =>
    new THREE.MeshLambertMaterial({
      color: o.roofColor ?? 0x5b5148,
      side: THREE.DoubleSide,
      colorWrite: !o.hideRoof,
      depthWrite: !o.hideRoof,
    });
  const slab = (...p: THREE.Vector3[]) => {
    p.forEach((q) => (q.y += 0.06));
    const m = new THREE.Mesh(quad(...p), roofMat());
    m.castShadow = true;
    m.receiveShadow = !o.hideRoof;
    roof.add(m);
  };
  if (mono)
    slab(
      V(-w - e, top + drop, -l - e),
      V(-w - e, top + drop, l + e),
      V(w + e, g.wallHeight - drop, l + e),
      V(w + e, g.wallHeight - drop, -l - e),
    );
  else {
    const r = hip ? shape.ridgeLength / 2 : l + e;
    const low = g.wallHeight - drop;
    for (const s of [-1, 1])
      slab(V(s * (w + e), low, -l - e), V(s * (w + e), low, l + e), V(0, top, r), V(0, top, -r));
    if (hip)
      for (const s of [-1, 1])
        slab(V(-w - e, low, s * (l + e)), V(w + e, low, s * (l + e)), V(0, top, s * r));
  }
  group.add(roof);

  const roofY = (x: number, z: number) => {
    if (Math.abs(x) > w + e || Math.abs(z) > l + e) return 0;
    if (mono) return g.wallHeight + (w - x) * slope + 0.06;
    let y = top - Math.abs(x) * slope;
    if (hip) {
      const inset = l - shape.ridgeLength / 2;
      const past = Math.abs(z) - shape.ridgeLength / 2;
      if (past > 0) y = Math.min(y, top - (past / inset) * shape.rise);
    }
    return y + 0.06;
  };
  return { group, shape, roof, roofY };
}

/** Straight arrow with a cone head, `length` metres long, pointing along +y. */
export function arrow(length: number, color: string, thick = 0.035): THREE.Group {
  const mat = new THREE.MeshLambertMaterial({ color });
  const head = Math.min(0.28, length * 0.4);
  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(thick, thick, length - head, 10),
    mat,
  );
  shaft.position.y = (length - head) / 2;
  const tip = new THREE.Mesh(new THREE.ConeGeometry(thick * 3, head, 14), mat.clone());
  tip.position.y = length - head / 2;
  const g = new THREE.Group();
  g.add(shaft, tip);
  return g;
}

/** Turn an arrow (built along +y) to point along `d`. */
export function pointAlong(o: THREE.Object3D, d: THREE.Vector3): void {
  o.quaternion.setFromUnitVectors(V(0, 1, 0), d.clone().normalize());
}
