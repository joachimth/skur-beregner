// ============================================================================
// Roterbar 3D view of the shed frame, built with Three.js. Renders the timber
// skeleton (posts, wall plates, rafters, ridge) as boxes so the user sees the
// actual structure — not just a solid block. Orbit via pointer drag.
// ============================================================================

import * as THREE from "three";
import { deriveFrame } from "../core/geometry";
import type { ShedGeometry } from "../core/types";
import { isDuopitch, isMonoplane } from "../core/types";

export interface ThreeHandle {
  dispose: () => void;
  update: (g: ShedGeometry) => void;
  /** Render one frame at the given pixel size and return a PNG data URL, or null if unavailable. */
  snapshot: (w: number, h: number) => string | null;
  resize: () => void;
}

/** Detect WebGL availability so we can show a graceful fallback. */
function webglAvailable(): boolean {
  try {
    const c = document.createElement("canvas");
    return !!(
      window.WebGLRenderingContext &&
      (c.getContext("webgl") || c.getContext("experimental-webgl"))
    );
  } catch {
    return false;
  }
}

function fallbackHandle(container: HTMLElement): ThreeHandle {
  container.innerHTML = `<div style="display:flex;align-items:center;justify-content:center;height:100%;padding:24px;text-align:center;color:var(--ink-soft);font-size:14px;line-height:1.5">
    3D-visning kræver WebGL, som ikke er tilgængelig i denne browser.<br/>
    Brug fanerne <strong>Tværsnit</strong>, <strong>Gavl</strong>, <strong>Langside</strong> og <strong>Tagplan</strong> — de viser samme konstruktion med mål.
  </div>`;
  return { dispose() {}, update() {}, resize() {}, snapshot: () => null };
}

export function createThreeView(
  container: HTMLElement,
  initial: ShedGeometry,
): ThreeHandle {
  if (!webglAvailable()) return fallbackHandle(container);

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true, // required so snapshot()/toDataURL returns pixels
    });
  } catch {
    return fallbackHandle(container);
  }

  const scene = new THREE.Scene();
  scene.background = null;

  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 200);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  container.appendChild(renderer.domElement);
  renderer.domElement.style.width = "100%";
  renderer.domElement.style.height = "100%";
  renderer.domElement.style.display = "block";
  renderer.domElement.style.cursor = "grab";
  renderer.domElement.style.touchAction = "none";

  // Lighting
  const hemi = new THREE.HemisphereLight(0xffffff, 0x554433, 0.9);
  scene.add(hemi);
  const dir = new THREE.DirectionalLight(0xffffff, 1.1);
  dir.position.set(6, 12, 8);
  scene.add(dir);

  const group = new THREE.Group();
  scene.add(group);

  // Ground grid
  const grid = new THREE.GridHelper(24, 24, 0xbfae96, 0xe3dccb);
  (grid.material as THREE.Material).transparent = true;
  (grid.material as THREE.Material).opacity = 0.5;
  scene.add(grid);

  const timberMat = new THREE.MeshStandardMaterial({
    color: 0xc79a5b,
    roughness: 0.85,
    metalness: 0.0,
  });
  const roofMat = new THREE.MeshStandardMaterial({
    color: 0x8a5a3b,
    roughness: 0.7,
    metalness: 0.0,
    transparent: true,
    opacity: 0.55,
    side: THREE.DoubleSide,
  });

  // --- Orbit state (lightweight custom controls, no extra dep) ---
  let theta = Math.PI * 0.25; // azimuth
  let phi = Math.PI * 0.32; // polar
  let radius = 14;
  let target = new THREE.Vector3(0, 1, 0);

  function applyCamera() {
    const x = target.x + radius * Math.sin(phi) * Math.cos(theta);
    const y = target.y + radius * Math.cos(phi);
    const z = target.z + radius * Math.sin(phi) * Math.sin(theta);
    camera.position.set(x, y, z);
    camera.lookAt(target);
  }

  // Pointer drag to orbit
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  const onDown = (e: PointerEvent) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    renderer.domElement.style.cursor = "grabbing";
    renderer.domElement.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    theta -= dx * 0.008;
    phi = Math.max(0.15, Math.min(Math.PI / 2 - 0.02, phi - dy * 0.008));
    applyCamera();
  };
  const onUp = (e: PointerEvent) => {
    dragging = false;
    renderer.domElement.style.cursor = "grab";
    try {
      renderer.domElement.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    radius = Math.max(5, Math.min(40, radius + e.deltaY * 0.01));
    applyCamera();
  };
  renderer.domElement.addEventListener("pointerdown", onDown);
  renderer.domElement.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  renderer.domElement.addEventListener("wheel", onWheel, { passive: false });

  // --- Box helper between two points with a square-ish section ---
  function beam(a: THREE.Vector3, b: THREE.Vector3, sec = 0.06): THREE.Mesh {
    const dirv = new THREE.Vector3().subVectors(b, a);
    const len = dirv.length();
    const geo = new THREE.BoxGeometry(sec, sec, len);
    const mesh = new THREE.Mesh(geo, timberMat);
    mesh.position.copy(a).addScaledVector(dirv, 0.5);
    mesh.lookAt(b);
    return mesh;
  }

  function build(g: ShedGeometry) {
    group.clear();
    const f = deriveFrame(g);
    // centre the model at origin: shift by -width/2, -length/2
    const cx = g.width / 2;
    const cz = g.length / 2;
    const shift = (p: { x: number; y: number; z: number }) =>
      new THREE.Vector3(p.x - cx, p.y, p.z - cz);

    const mono = isMonoplane(g.roofType); // mono + flat: single slope, high side x=0
    const duo = isDuopitch(g.roofType); // saddle + hip: ridge, two slopes
    const hip = g.roofType === "hip";
    // Wall-top height at a given wall x. Monoplane: high side (x=0) rises to
    // ridgeHeight. Duopitch: both walls at eave height.
    const wallTop = (wx: number) =>
      mono ? (wx === 0 ? f.ridgeHeight : g.wallHeight) : g.wallHeight;

    // Posts at each corner + intermediate along both long walls
    for (const z of f.postXs) {
      for (const wx of [0, g.width]) {
        group.add(
          beam(shift({ x: wx, y: 0, z }), shift({ x: wx, y: wallTop(wx), z }), 0.09),
        );
      }
    }

    // Wall plates (rem) along the length on both walls
    for (const wx of [0, g.width]) {
      group.add(
        beam(
          shift({ x: wx, y: wallTop(wx), z: 0 }),
          shift({ x: wx, y: wallTop(wx), z: g.length }),
          0.08,
        ),
      );
    }

    // Ridge beam for duopitch roofs. Hip: shortened, centred on the length.
    const ridgeZ0 = hip ? (g.length - f.ridgeLength) / 2 : 0;
    const ridgeZ1 = hip ? ridgeZ0 + f.ridgeLength : g.length;
    if (duo) {
      group.add(
        beam(
          shift({ x: cx, y: f.ridgeHeight, z: ridgeZ0 }),
          shift({ x: cx, y: f.ridgeHeight, z: ridgeZ1 }),
          0.08,
        ),
      );
    }

    // Common rafters at each rafterX. For hip, rafters that fall in the hipped
    // end zones stop at the ridge line ends (kept simple: full rafters only
    // where the ridge exists; the hips carry the ends).
    for (const z of f.rafterXs) {
      if (duo) {
        // clamp the apex z into the ridge span so end rafters lean onto the hip
        const az = hip ? Math.min(Math.max(z, ridgeZ0), ridgeZ1) : z;
        const apex = shift({ x: cx, y: f.ridgeHeight, z: az });
        group.add(beam(shift({ x: 0, y: g.wallHeight, z }), apex, 0.06));
        group.add(beam(shift({ x: g.width, y: g.wallHeight, z }), apex, 0.06));
        // tie beam (bindbjælke) between the rafter feet
        group.add(
          beam(shift({ x: 0, y: g.wallHeight, z }), shift({ x: g.width, y: g.wallHeight, z }), 0.05),
        );
      } else {
        group.add(
          beam(
            shift({ x: 0, y: f.ridgeHeight, z }),
            shift({ x: g.width, y: g.wallHeight, z }),
            0.06,
          ),
        );
      }
    }

    // Hip rafters: from each ridge end down to the two corners at that end.
    if (hip) {
      const ends: Array<[number, number]> = [
        [ridgeZ0, 0],
        [ridgeZ1, g.length],
      ];
      for (const [rz, cornerZ] of ends) {
        const ridgeEnd = shift({ x: cx, y: f.ridgeHeight, z: rz });
        group.add(beam(shift({ x: 0, y: g.wallHeight, z: cornerZ }), ridgeEnd, 0.06));
        group.add(beam(shift({ x: g.width, y: g.wallHeight, z: cornerZ }), ridgeEnd, 0.06));
      }
    }

    // Translucent roof planes
    if (duo) {
      // Two main slopes. For a hip the ridge is inset, so the top edge runs
      // ridgeZ0..ridgeZ1 while the eaves run the full length → trapezoids.
      addRoofPlane(
        shift({ x: 0, y: g.wallHeight, z: 0 }),
        shift({ x: 0, y: g.wallHeight, z: g.length }),
        shift({ x: cx, y: f.ridgeHeight, z: ridgeZ1 }),
        shift({ x: cx, y: f.ridgeHeight, z: ridgeZ0 }),
      );
      addRoofPlane(
        shift({ x: g.width, y: g.wallHeight, z: 0 }),
        shift({ x: g.width, y: g.wallHeight, z: g.length }),
        shift({ x: cx, y: f.ridgeHeight, z: ridgeZ1 }),
        shift({ x: cx, y: f.ridgeHeight, z: ridgeZ0 }),
      );
      // Hip end planes: triangles from the two eave corners up to the ridge end.
      if (hip) {
        addTriangle(
          shift({ x: 0, y: g.wallHeight, z: 0 }),
          shift({ x: g.width, y: g.wallHeight, z: 0 }),
          shift({ x: cx, y: f.ridgeHeight, z: ridgeZ0 }),
        );
        addTriangle(
          shift({ x: 0, y: g.wallHeight, z: g.length }),
          shift({ x: g.width, y: g.wallHeight, z: g.length }),
          shift({ x: cx, y: f.ridgeHeight, z: ridgeZ1 }),
        );
      }
    } else {
      addRoofPlane(
        shift({ x: 0, y: f.ridgeHeight, z: 0 }),
        shift({ x: 0, y: f.ridgeHeight, z: g.length }),
        shift({ x: g.width, y: g.wallHeight, z: g.length }),
        shift({ x: g.width, y: g.wallHeight, z: 0 }),
      );
    }

    target = new THREE.Vector3(0, f.ridgeHeight / 2, 0);
    radius = Math.max(g.width, g.length, f.ridgeHeight) * 2.1;
    applyCamera();
  }

  function addRoofPlane(
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    d: THREE.Vector3,
  ) {
    const geo = new THREE.BufferGeometry();
    const verts = new Float32Array([
      a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z,
      a.x, a.y, a.z, c.x, c.y, c.z, d.x, d.y, d.z,
    ]);
    geo.setAttribute("position", new THREE.BufferAttribute(verts, 3));
    geo.computeVertexNormals();
    group.add(new THREE.Mesh(geo, roofMat));
  }

  function addTriangle(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) {
    const geo = new THREE.BufferGeometry();
    const verts = new Float32Array([a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z]);
    geo.setAttribute("position", new THREE.BufferAttribute(verts, 3));
    geo.computeVertexNormals();
    group.add(new THREE.Mesh(geo, roofMat));
  }

  function resize() {
    const w = container.clientWidth || 400;
    const h = container.clientHeight || 300;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  let raf = 0;
  function loop() {
    raf = requestAnimationFrame(loop);
    renderer.render(scene, camera);
  }

  build(initial);
  resize();
  applyCamera();
  loop();

  const ro = new ResizeObserver(resize);
  ro.observe(container);

  return {
    dispose() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      renderer.domElement.removeEventListener("wheel", onWheel);
      renderer.dispose();
      if (renderer.domElement.parentElement === container)
        container.removeChild(renderer.domElement);
    },
    update(g) {
      build(g);
    },
    resize,
    snapshot(w, h) {
      try {
        // Render at a fixed pixel size (independent of the live viewport) so the
        // print image is crisp regardless of which tab is currently visible.
        const prevW = renderer.domElement.width;
        const prevH = renderer.domElement.height;
        const prevRatio = renderer.getPixelRatio();
        // Paint an opaque paper-coloured backdrop so the transparent WebGL
        // buffer doesn't come out black on a printed page.
        const prevBg = scene.background;
        scene.background = new THREE.Color(0xf4efe4);
        renderer.setPixelRatio(1);
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.render(scene, camera);
        const url = renderer.domElement.toDataURL("image/png");
        // Restore live state.
        scene.background = prevBg;
        renderer.setPixelRatio(prevRatio);
        renderer.setSize(prevW / prevRatio, prevH / prevRatio, false);
        resize();
        return url;
      } catch {
        return null;
      }
    },
  };
}
