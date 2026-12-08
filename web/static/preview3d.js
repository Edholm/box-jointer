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
  bottom: 0xe8d3a8,
  edge: 0x3a2a1a,
};

// spansOf lists the runs as height ranges, clipped to yMin..yMax.
function spansOf(runs, pitch, fingerOn, yMin = 0, yMax = Infinity) {
  let y = 0;
  const spans = [];
  runs.forEach((r, i) => {
    const s = { y0: Math.max(y, yMin), y1: Math.min(y + r * pitch, yMax), finger: fingerOn(i) };
    if (s.y1 > s.y0) spans.push(s);
    y += r * pitch;
  });
  return spans;
}

// boardShape returns the board's outline between heights yMin and yMax: a
// rectangle whose two ends have fingers of depth t on the runs where the
// board has fingers. Null if nothing is left.
function boardShape(runs, pitch, length, t, fingerOn, yMin = 0, yMax = Infinity) {
  const half = length / 2;
  const pts = [];
  const spans = spansOf(runs, pitch, fingerOn, yMin, yMax);
  if (!spans.length) return null;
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

const rect = (x0, y0, x1, y1) =>
  new THREE.Shape([new THREE.Vector2(x0, y0), new THREE.Vector2(x1, y0), new THREE.Vector2(x1, y1), new THREE.Vector2(x0, y1)]);

function extrude(shape, z0, depth) {
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  geo.translate(0, 0, z0);
  return geo;
}

// boardMesh builds one board, thickness t, with its inside face at z = -t/2.
// With a groove ({ y0, y1, depth, stop }) the board is built in two layers:
// the outer t - depth at full outline, and the inner depth without the
// groove strip. stop is how far from the centre a stopped groove reaches;
// Infinity means it runs through.
function boardMesh({ runs, pitch, length, t, fingerOn, groove }, color) {
  const material = new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0 });
  const g = new THREE.Group();
  const full = boardShape(runs, pitch, length, t, fingerOn);
  const geos = [];
  if (!groove) {
    geos.push(extrude(full, -t / 2, t));
  } else {
    const d = groove.depth;
    geos.push(extrude(full, -t / 2 + d, t - d));
    // The inner layer: below the groove, above it, and for a stopped groove
    // the wood left at each end beside it.
    const inner = [
      boardShape(runs, pitch, length, t, fingerOn, 0, groove.y0),
      boardShape(runs, pitch, length, t, fingerOn, groove.y1),
    ];
    for (const s of spansOf(runs, pitch, fingerOn, groove.y0, groove.y1)) {
      const w = s.finger ? length / 2 : length / 2 - t;
      if (groove.stop < w) inner.push(rect(groove.stop, s.y0, w, s.y1), rect(-w, s.y0, -groove.stop, s.y1));
    }
    for (const s of inner) if (s) geos.push(extrude(s, -t / 2, d));
  }
  for (const geo of geos) g.add(new THREE.Mesh(geo, material));
  // Outline the whole board once, so the two layers don't show a seam.
  const outline = extrude(full, -t / 2, t);
  g.add(
    new THREE.LineSegments(
      new THREE.EdgesGeometry(outline, 20),
      new THREE.LineBasicMaterial({ color: COLORS.edge, transparent: true, opacity: 0.45 }),
    ),
  );
  outline.dispose();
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
  // bottom, if set, is a panel in a groove: { y0, groove, thickness, depth,
  // gap, stoppedOn }: the groove's distance from the bottom edge, its width,
  // the panel thickness (if thicker than the groove, its edges are rabbeted
  // on top to a tongue), the groove depth, the panel's clearance on each side
  // and which board ("a" or "b") has a finger there and so gets a stopped
  // groove.
  function update({ layout, pitch, length, depth, thickness, explode = 0, bottom = null }) {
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
    const groove = bottom && { y0: bottom.y0, y1: bottom.y0 + bottom.groove, depth: bottom.depth };
    // The board with a socket at the groove runs it through, ending inside
    // the joint; the one with a finger stops it where the bottom panel ends,
    // short of the finger's end grain.
    const stop = (board, len) => (bottom.stoppedOn === board ? len / 2 - t + bottom.depth : Infinity);
    const a = { runs: layout, pitch, length, t, fingerOn: (i) => i % 2 === 0, groove: groove && { ...groove, stop: stop("a", length) } };
    const b = { runs: layout, pitch, length: depth, t, fingerOn: (i) => i % 2 === 1, groove: groove && { ...groove, stop: stop("b", depth) } };

    box = new THREE.Group();
    for (const side of [1, -1]) {
      // Each board's inside face is at local z = -t/2; turn the far ones
      // round so it faces the middle.
      const front = boardMesh(a, COLORS.a);
      front.rotation.y = side === 1 ? 0 : Math.PI;
      front.position.z = side * (depth / 2 - t / 2 + gap);
      box.add(front);

      const end = boardMesh(b, COLORS.b);
      end.rotation.y = side === 1 ? Math.PI / 2 : -Math.PI / 2;
      end.position.x = side * (length / 2 - t / 2 + gap);
      box.add(end);
    }
    if (bottom) {
      const material = new THREE.MeshStandardMaterial({ color: COLORS.bottom, roughness: 0.85, metalness: 0 });
      const lines = new THREE.LineBasicMaterial({ color: COLORS.edge, transparent: true, opacity: 0.45 });
      const slab = (inset, h, lift = 0) => {
        const geo = new THREE.BoxGeometry(length - 2 * inset, h - lift, depth - 2 * inset);
        geo.translate(0, bottom.y0 + lift + (h - lift) / 2, 0);
        box.add(new THREE.Mesh(geo, material), new THREE.LineSegments(new THREE.EdgesGeometry(geo), lines));
      };
      // The tongue (or the whole panel) reaches into the grooves; a thicker
      // panel's full thickness stops at the boards' inside faces.
      slab(t - bottom.depth + bottom.gap, bottom.groove);
      // (Lifted a hair so the two don't share a bottom face and flicker.)
      if (bottom.thickness > bottom.groove) slab(t + bottom.gap, bottom.thickness, 0.02);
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
