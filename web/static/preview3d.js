// 3D preview of the finished box, built with three.js. Loaded on demand by
// app.js. All scene units are millimetres.
//
// The box is four boards joined at the corners. The front and back are board
// A (fingers on the runs that face you), the sides are board B. Both are
// referenced from the bottom edge, as on the jig.

import * as THREE from "three";
import { OrbitControls } from "three/addons/OrbitControls.js";

const COLORS = {
  a: 0xd9a86c,
  b: 0xb07a45,
  edge: 0x3a2a1a,
};

// boardShape returns the board's outline: a rectangle whose two ends have
// fingers of depth t on the runs where the board has fingers.
function boardShape(runs, pitch, length, t, fingerOn) {
  const half = length / 2;
  const pts = [];
  let y = 0;
  const spans = runs.map((r, i) => {
    const s = { y0: y, y1: y + r * pitch, finger: fingerOn(i) };
    y = s.y1;
    return s;
  });
  for (const s of spans) {
    const x = s.finger ? half : half - t;
    pts.push(new THREE.Vector2(x, s.y0), new THREE.Vector2(x, s.y1));
  }
  for (const s of [...spans].reverse()) {
    const x = s.finger ? -half : -half + t;
    pts.push(new THREE.Vector2(x, s.y1), new THREE.Vector2(x, s.y0));
  }
  return new THREE.Shape(pts);
}

function boardMesh(shape, t, color) {
  const geo = new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false });
  geo.translate(0, 0, -t / 2);
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0 }));
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(geo, 20),
    new THREE.LineBasicMaterial({ color: COLORS.edge, transparent: true, opacity: 0.45 }),
  );
  const g = new THREE.Group();
  g.add(mesh, edges);
  return g;
}

function disposeTree(obj) {
  obj.traverse((o) => {
    o.geometry?.dispose();
    o.material?.dispose();
  });
}

export function createPreview(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  container.append(renderer.domElement);

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x6b5a48, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(1, 2, 1.4);
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0xffffff, 0.6);
  fill.position.set(-1.5, 0.5, -1);
  scene.add(fill);

  const camera = new THREE.PerspectiveCamera(35, 1, 1, 10000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.screenSpacePanning = true;

  let box = null;
  let fitted = false;
  let frame = 0;

  const render = () => {
    frame = 0;
    if (controls.update()) requestRender(); // keep damping going
    renderer.render(scene, camera);
  };
  const requestRender = () => {
    if (!frame) frame = requestAnimationFrame(render);
  };
  controls.addEventListener("change", requestRender);

  const resize = () => {
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    requestRender();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(container);

  function fitCamera(size) {
    const r = Math.hypot(size.x, size.y, size.z) / 2;
    const dist = r / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2));
    camera.position.set(dist * 0.62, dist * 0.55, dist * 0.56);
    controls.target.set(0, size.y / 2, 0);
    camera.near = dist / 100;
    camera.far = dist * 10;
    camera.updateProjectionMatrix();
    controls.update();
  }

  // update rebuilds the box. layout: runs in keys; pitch: mm per key;
  // length/depth: outside dimensions; thickness: board thickness; explode: 0..1.
  function update({ layout, pitch, length, depth, thickness, explode = 0 }) {
    if (box) {
      scene.remove(box);
      disposeTree(box);
      box = null;
    }
    const t = thickness;
    if (!layout.length || length <= 2 * t || depth <= 2 * t) {
      requestRender();
      return;
    }
    const height = layout.reduce((a, b) => a + b, 0) * pitch;
    const gap = explode * t * 2;
    const aShape = boardShape(layout, pitch, length, t, (i) => i % 2 === 0);
    const bShape = boardShape(layout, pitch, depth, t, (i) => i % 2 === 1);

    box = new THREE.Group();
    for (const side of [1, -1]) {
      const front = boardMesh(aShape, t, COLORS.a);
      front.position.z = side * (depth / 2 - t / 2 + gap);
      box.add(front);

      const end = boardMesh(bShape, t, COLORS.b);
      end.rotation.y = Math.PI / 2;
      end.position.x = side * (length / 2 - t / 2 + gap);
      box.add(end);
    }
    scene.add(box);

    if (!fitted) {
      fitCamera(new THREE.Vector3(length, height, depth));
      fitted = true;
    }
    requestRender();
  }

  function resetView() {
    fitted = false;
  }

  function dispose() {
    ro.disconnect();
    controls.dispose();
    if (box) disposeTree(box);
    renderer.dispose();
    renderer.domElement.remove();
  }

  resize();
  return { update, resetView, dispose };
}
