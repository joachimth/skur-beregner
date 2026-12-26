import * as THREE from "three";

/** Rain as short falling streaks inside a box around the shed. */
export class Rain {
  readonly mesh: THREE.LineSegments;
  private readonly pos: Float32Array;
  private readonly drop: Float32Array;
  constructor(
    private readonly count: number,
    private readonly size: { x: number; y: number; z: number },
  ) {
    this.pos = new Float32Array(count * 6);
    this.drop = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      this.drop[3 * i] = (Math.random() * 2 - 1) * size.x;
      this.drop[3 * i + 1] = Math.random() * size.y;
      this.drop[3 * i + 2] = (Math.random() * 2 - 1) * size.z;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    this.mesh = new THREE.LineSegments(
      g,
      new THREE.LineBasicMaterial({ color: 0x2370cd, transparent: true, opacity: 0.55 }),
    );
    this.mesh.frustumCulled = false;
  }
  /** Move by `dt` seconds. `share` of the drops are shown; `floor` stops them. */
  step(
    dt: number,
    share: number,
    wind: [number, number],
    floor: (x: number, z: number) => number,
  ): void {
    const shown = Math.round(this.count * share);
    const v = 7;
    for (let i = 0; i < shown; i++) {
      const a = 3 * i;
      this.drop[a] += wind[0] * dt;
      this.drop[a + 1] -= v * dt;
      this.drop[a + 2] += wind[1] * dt;
      if (this.drop[a + 1] < floor(this.drop[a], this.drop[a + 2])) {
        this.drop[a] = (Math.random() * 2 - 1) * this.size.x - wind[0] * 0.35;
        this.drop[a + 1] = this.size.y * (0.85 + Math.random() * 0.3);
        this.drop[a + 2] = (Math.random() * 2 - 1) * this.size.z - wind[1] * 0.35;
      }
      const s = 0.03;
      const b = 6 * i;
      this.pos[b] = this.drop[a];
      this.pos[b + 1] = this.drop[a + 1];
      this.pos[b + 2] = this.drop[a + 2];
      this.pos[b + 3] = this.drop[a] - wind[0] * s;
      this.pos[b + 4] = this.drop[a + 1] + v * s;
      this.pos[b + 5] = this.drop[a + 2] - wind[1] * s;
    }
    this.mesh.geometry.setDrawRange(0, shown * 2);
    this.mesh.geometry.attributes.position.needsUpdate = true;
  }
}

/** Snowflakes that drift down. */
export class Flakes {
  readonly mesh: THREE.Points;
  private readonly pos: Float32Array;
  constructor(
    private readonly count: number,
    private readonly size: { x: number; y: number; z: number },
  ) {
    this.pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      this.pos[3 * i] = (Math.random() * 2 - 1) * size.x;
      this.pos[3 * i + 1] = Math.random() * size.y;
      this.pos[3 * i + 2] = (Math.random() * 2 - 1) * size.z;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    this.mesh = new THREE.Points(
      g,
      new THREE.PointsMaterial({ color: 0x8fa6b8, size: 0.085, map: dot(), transparent: true, depthWrite: false }),
    );
    this.mesh.frustumCulled = false;
  }
  step(
    time: number,
    dt: number,
    share: number,
    wind: [number, number],
    floor: (x: number, z: number) => number,
  ): void {
    const shown = Math.round(this.count * share);
    for (let i = 0; i < shown; i++) {
      const a = 3 * i;
      this.pos[a] += (wind[0] + Math.sin(time * 1.3 + i) * 0.35) * dt;
      this.pos[a + 1] -= (0.9 + (i % 7) * 0.08) * dt;
      this.pos[a + 2] += (wind[1] + Math.cos(time * 1.1 + i * 2) * 0.35) * dt;
      if (this.pos[a + 1] < floor(this.pos[a], this.pos[a + 2])) {
        this.pos[a] = (Math.random() * 2 - 1) * this.size.x - wind[0];
        this.pos[a + 1] = this.size.y * (0.9 + Math.random() * 0.2);
        this.pos[a + 2] = (Math.random() * 2 - 1) * this.size.z - wind[1];
      }
    }
    this.mesh.geometry.setDrawRange(0, shown);
    this.mesh.geometry.attributes.position.needsUpdate = true;
  }
}

/** Soft round dot, so points do not show as squares. */
function dot(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 32;
  const x = c.getContext("2d")!;
  const g = x.createRadialGradient(16, 16, 2, 16, 16, 16);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  x.fillStyle = g;
  x.fillRect(0, 0, 32, 32);
  return new THREE.CanvasTexture(c);
}
