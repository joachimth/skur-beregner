// ============================================================================
// One 3D picture shared by all simulations: camera, light, drag to turn, and a
// render loop that only runs while something moves and the picture is on screen.
// ============================================================================

import * as THREE from "three";

export class Stage {
  readonly scene = new THREE.Scene();
  /** What the running simulation draws. Emptied when another one starts. */
  readonly root = new THREE.Group();
  readonly sun = new THREE.DirectionalLight(0xffffff, 1.5);
  readonly sky = new THREE.HemisphereLight(0xffffff, 0x8a7a60, 1.3);
  private readonly renderer: THREE.WebGLRenderer;
  private readonly camera = new THREE.PerspectiveCamera(38, 1, 0.1, 300);
  private readonly target = new THREE.Vector3();
  private theta = 0.9;
  private phi = 1.12;
  private radius = 14;
  private visible = true;
  private request = 0;
  private last = 0;
  private time = 0;
  private playing = false;
  private onFrame: ((time: number, dt: number) => void) | null = null;
  private readonly cleanup: Array<() => void> = [];

  constructor(private readonly host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const canvas = this.renderer.domElement;
    canvas.setAttribute("role", "img");
    host.appendChild(canvas);
    this.scene.add(this.root, this.sun, this.sun.target, this.sky);
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.08;
    this.resetLight();

    let drag: { x: number; y: number } | null = null;
    const listen = <K extends keyof HTMLElementEventMap>(
      type: K,
      f: (e: HTMLElementEventMap[K]) => void,
      options?: AddEventListenerOptions,
    ) => {
      canvas.addEventListener(type, f, options);
      this.cleanup.push(() => canvas.removeEventListener(type, f));
    };
    listen("pointerdown", (e) => {
      drag = { x: e.clientX, y: e.clientY };
      canvas.setPointerCapture(e.pointerId);
    });
    listen("pointermove", (e) => {
      if (!drag) return;
      this.turn((e.clientX - drag.x) * 0.008, (e.clientY - drag.y) * 0.008);
      drag = { x: e.clientX, y: e.clientY };
    });
    const release = () => (drag = null);
    listen("pointerup", release);
    listen("pointercancel", release);
    // A plain wheel scrolls the page; pinch or Ctrl + wheel zooms.
    listen(
      "wheel",
      (e) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        this.zoom(Math.exp(e.deltaY * 0.004));
      },
      { passive: false },
    );

    const size = new ResizeObserver(() => this.resize());
    size.observe(host);
    const seen = new IntersectionObserver(([e]) => {
      this.visible = e.isIntersecting;
      this.redraw();
    });
    seen.observe(host);
    this.cleanup.push(
      () => size.disconnect(),
      () => seen.disconnect(),
    );
    this.resize();
  }

  turn(dTheta: number, dPhi: number): void {
    this.theta += dTheta;
    this.phi = Math.max(0.12, Math.min(1.54, this.phi - dPhi));
    this.redraw();
  }

  zoom(factor: number): void {
    this.radius = Math.max(4, Math.min(70, this.radius * factor));
    this.redraw();
  }

  /** Point the camera at a box of this size, standing on the ground. */
  frameShed(width: number, height: number, length: number, theta?: number, phi = 1.12): void {
    this.target.set(0, height * 0.42, 0);
    const ball = Math.hypot(width, height, length) / 2 + 0.6;
    const narrow = Math.min(1, this.camera.aspect);
    this.radius = (ball / Math.sin((this.camera.fov * Math.PI) / 360) / narrow) * 0.84;
    if (theta !== undefined) this.theta = theta;
    this.phi = phi;
    this.redraw();
  }

  resetLight(): void {
    this.sun.position.set(3, 14, 6);
    this.sun.color.set(0xffffff);
    this.sun.intensity = 2;
    this.sky.color.set(0xffffff);
    this.sky.intensity = 2.3;
    this.sun.castShadow = false;
  }

  /** Let the sun throw shadows over an area of this radius. */
  shadows(radius: number): void {
    this.sun.castShadow = true;
    const c = this.sun.shadow.camera;
    c.left = c.bottom = -radius;
    c.right = c.top = radius;
    c.near = 0.5;
    c.far = 90;
    c.updateProjectionMatrix();
  }

  describe(text: string): void {
    this.renderer.domElement.setAttribute("aria-label", text);
  }

  animate(f: ((time: number, dt: number) => void) | null, playing: boolean): void {
    this.onFrame = f;
    this.playing = playing;
    this.redraw();
  }

  /** Remove everything a simulation has drawn. */
  clear(): void {
    this.onFrame = null;
    empty(this.root);
    this.resetLight();
  }

  redraw(): void {
    if (!this.request) this.request = requestAnimationFrame((t) => this.draw(t));
  }

  private draw(now: number): void {
    this.request = 0;
    if (!this.visible) {
      this.last = 0;
      return;
    }
    const moving = this.playing && this.onFrame !== null;
    if (moving) {
      const dt = this.last ? Math.min(0.05, (now - this.last) / 1000) : 0;
      this.time += dt;
      this.onFrame!(this.time, dt);
      this.last = now;
    } else this.last = 0;
    const s = Math.sin(this.phi);
    this.camera.position.set(
      this.target.x + this.radius * s * Math.cos(this.theta),
      this.target.y + this.radius * Math.cos(this.phi),
      this.target.z + this.radius * s * Math.sin(this.theta),
    );
    this.camera.lookAt(this.target);
    this.renderer.render(this.scene, this.camera);
    if (moving) this.redraw();
  }

  private resize(): void {
    const w = this.host.clientWidth || 600;
    const h = this.host.clientHeight || 400;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.redraw();
  }

  dispose(): void {
    cancelAnimationFrame(this.request);
    this.clear();
    this.cleanup.forEach((f) => f());
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

/** Take all children out of a group and free their geometry and materials. */
export function empty(group: THREE.Object3D): void {
  group.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
    else if (mat) {
      (mat as THREE.MeshLambertMaterial).map?.dispose();
      mat.dispose();
    }
  });
  group.clear();
}
