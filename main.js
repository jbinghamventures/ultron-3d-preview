// Flash Ultron v3 interactive preview — plain Three.js r186.
// Loads the Draco + WebP web build of the final Ultron v3 master behind the 3-pane smoked-glass console.
// Interactions: cursor-tracking head/neck follow, subtle idle breathing (ON), arm/hand tap gesture,
// 3 deck-tap reactions (Boardroom, Content Factory, Results) with pane highlight, mode toggle
// (Flash Homepage Hero AutoPilot 1A / Herdr Side Tab). All motion is runtime bone offsets; GLBs untouched.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  MODEL_URL, CONSOLE_URL, BONE_CONTRACT, DECKS, DECK_LABELS, UltronInteractiveController,
} from './ultronInteractiveController.js';

const params = new URLSearchParams(location.search);
const canvas = document.getElementById('stage');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.9;

const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(2.5, 3.5, 4); scene.add(key);
const rim = new THREE.DirectionalLight(0xdfe9ff, 1.2); rim.position.set(-3, 2.5, -3); scene.add(rim);
const fill = new THREE.DirectionalLight(0xffffff, 0.35); fill.position.set(-2, 0.5, 3); scene.add(fill);

const camera = new THREE.PerspectiveCamera(28, 1, 0.01, 50);

// Framing presets. halfH / halfW are the half-extents (world units, model is 1 unit tall) that must fit.
const MODES = {
  'flash-hero': { label: 'Flash Homepage Hero (AutoPilot 1A)', target: new THREE.Vector3(0, 0.47, 0.05), fov: 28, halfH: 0.60, halfW: 0.60, surface: 'hero', minDist: 2.2 },
  'herdr-tab':  { label: 'Herdr Side Tab', target: new THREE.Vector3(0, 0.66, 0.08), fov: 28, halfH: 0.40, halfW: 0.50, surface: 'herdr', minDist: 1.4 },
};
function normalizeMode(v) {
  if (!v) return null;
  v = v.toLowerCase();
  if (['herdr-tab', 'herdr', 'herdr-side-tab'].includes(v)) return 'herdr-tab';
  if (['flash-hero', 'hero', 'flash', 'autopilot-1a'].includes(v)) return 'flash-hero';
  return null;
}
let mode = normalizeMode(params.get('mode')) || normalizeMode(params.get('surface')) || 'flash-hero';
const embed = params.get('embed') === '1' || params.get('embed') === 'true';
if (embed) document.body.classList.add('embed');

function resize() {
  const w = canvas.clientWidth || window.innerWidth;
  const h = canvas.clientHeight || window.innerHeight;
  if (canvas.width !== Math.floor(w * renderer.getPixelRatio()) || canvas.height !== Math.floor(h * renderer.getPixelRatio())) {
    renderer.setSize(w, h, false);
  }
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);

function frameCamera() {
  const s = MODES[mode];
  camera.fov = s.fov;
  const w = canvas.clientWidth || window.innerWidth;
  const h = canvas.clientHeight || window.innerHeight;
  const aspect = w / h;
  const t = Math.tan(THREE.MathUtils.degToRad(s.fov / 2));
  const distV = s.halfH / t;
  const distH = s.halfW / (t * aspect);
  const dist = Math.max(s.minDist, distV, distH);
  camera.position.set(s.target.x, s.target.y + 0.02, s.target.z + dist);
  camera.lookAt(s.target);
  camera.aspect = aspect;
  camera.updateProjectionMatrix();
}

let controller = null;
let modelRoot = null;
let consoleRoot = null;
const hud = document.getElementById('hud');

// ---- console panes -----------------------------------------------------------
const PANE_NODE = { Boardroom: 'Pane_Boardroom', ContentFactory: 'Pane_ContentFactory', Results: 'Pane_Results' };
const LED_NODE = { Boardroom: 'LED_Boardroom', ContentFactory: 'LED_ContentFactory', Results: 'LED_Results' };
const panes = {};   // deck -> { mesh, mat, base, led, ledBase }
const paneMeshes = [];
const highlight = {}; // deck -> weight 0..1

function setupConsole(root) {
  consoleRoot = root;
  for (const d of DECKS) {
    const mesh = root.getObjectByName(PANE_NODE[d]);
    const led = root.getObjectByName(LED_NODE[d]);
    if (!mesh) continue;
    mesh.material = mesh.material.clone();
    const entry = { mesh, mat: mesh.material, base: mesh.material.emissiveIntensity, led: null, ledBase: 1 };
    if (led) { led.material = led.material.clone(); entry.led = led.material; entry.ledBase = led.material.emissiveIntensity; }
    mesh.userData.deck = d;
    panes[d] = entry;
    paneMeshes.push(mesh);
    highlight[d] = 0;
  }
  // Glass on top should not block pane picking.
  const glass = root.getObjectByName('Console_Top_Glass');
  if (glass) glass.raycast = () => {};
}

function updateHighlights(dt) {
  for (const d of DECKS) {
    const p = panes[d]; if (!p) continue;
    const active = controller && controller.active && controller.active.name === d;
    const target = active ? 1 : (hoverDeck === d ? 0.35 : 0);
    highlight[d] += (target - highlight[d]) * (1 - Math.exp(-dt / 0.12));
    const w = highlight[d];
    p.mat.emissiveIntensity = p.base * (1 + 0.55 * w);
    if (p.led) p.led.emissiveIntensity = p.ledBase * (1 + 1.2 * w);
  }
}

// ---- loading -------------------------------------------------------------------
const draco = new DRACOLoader();
draco.setDecoderPath(new URL('./vendor/jsm/libs/draco/gltf/', import.meta.url).href);
const loader = new GLTFLoader();
loader.setDRACOLoader(draco);
function loadModel(url) {
  return new Promise((resolve, reject) => loader.load(new URL(url, import.meta.url).href, resolve, undefined, reject));
}

function renderHud(extra) {
  const b = controller.bind;
  const rows = BONE_CONTRACT.map((n) => {
    const ok = !!controller.bones[n] && !b.wrongParent.some((w) => w.startsWith(n + ' '));
    return '<div class="' + (ok ? 'ok' : 'bad') + '">' + (ok ? '● ' : '○ ') + n + '</div>';
  }).join('');
  hud.innerHTML =
    '<div class="title">Ultron v3 rig contract</div>' +
    '<div>Model: <code>' + MODEL_URL.replace('./', '') + '</code></div>' +
    '<div>Console: <code>' + CONSOLE_URL.replace('./', '') + '</code> — panes ' + Object.keys(panes).length + ' / 3</div>' +
    '<div>Rig <b>' + (b.rigFound ? 'Ultron_Rig' : 'missing') + '</b> · Bones bound: <b class="' + (b.ok ? 'ok' : 'bad') + '">' + b.bound + ' / ' + b.total + '</b>' +
    (b.ok ? ' <span class="ok">contract OK</span>' : ' <span class="bad">contract mismatch</span>') + '</div>' +
    '<div>Animations in file: ' + extra.animationsInFile + ' · Morph targets: ' + extra.morphMeshes + '</div>' +
    '<div>Eyes: ' + (controller.eyes.material || '?') + ', emissive ' + (controller.eyes.emissive || '?') + ', intensity ' + controller.eyes.emissiveIntensity + ' — 28 LED dots, always on</div>' +
    '<div class="bones">' + rows + '</div>' +
    '<div id="live"></div>';
}

async function boot() {
  const url = params.get('model') || MODEL_URL;
  const t0 = performance.now();
  let gltf, cgltf;
  try {
    [gltf, cgltf] = await Promise.all([loadModel(url), loadModel(params.get('console') || CONSOLE_URL)]);
  } catch (e) {
    hud.innerHTML = '<b class="bad">Model failed to load:</b> ' + (e && e.message ? e.message : e);
    document.getElementById('loader').textContent = 'Failed to load model';
    window.__ULTRON__ = { ready: false, error: String(e), modelUrl: url };
    return;
  }
  modelRoot = gltf.scene;
  scene.add(modelRoot);
  scene.add(cgltf.scene);
  setupConsole(cgltf.scene);

  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const idleParam = params.get('idle');
  controller = new UltronInteractiveController(modelRoot, {
    reducedMotion: reduced,
    surface: MODES[mode].surface,
    idleEnabled: idleParam === null ? true : !(idleParam === '0' || idleParam === 'off'),
  });
  document.getElementById('toggle-idle').checked = controller.idleEnabled;
  controller.on('state', (s) => {
    for (const d of DECKS) document.getElementById('deck-' + d).classList.toggle('active', s === d);
  });

  let morphMeshes = 0;
  modelRoot.traverse((o) => { if (o.morphTargetInfluences && o.morphTargetInfluences.length) morphMeshes++; });
  renderHud({ animationsInFile: gltf.animations.length, morphMeshes });
  document.getElementById('loader').classList.add('done');

  window.__ULTRON__ = {
    ready: true,
    modelUrl: url,
    loadMs: Math.round(performance.now() - t0),
    bind: controller.bind,
    eyes: controller.eyes,
    animationsInFile: gltf.animations.length,
    morphMeshes,
    panes: Object.keys(panes),
    controller,
    THREE,
    getMode: () => mode,
    setMode,
    triggerDeck,
    highlight: () => ({ ...highlight }),
    boneWorld: (n) => { const b = controller.bones[n]; if (!b) return null; const v = new THREE.Vector3(); b.getWorldPosition(v); return v.toArray(); },
    paneScreen: (d) => {
      const p = panes[d]; if (!p) return null;
      const box = new THREE.Box3().setFromObject(p.mesh); const c = box.getCenter(new THREE.Vector3());
      c.project(camera); const r = canvas.getBoundingClientRect();
      return [r.left + (c.x + 1) / 2 * r.width, r.top + (1 - c.y) / 2 * r.height];
    },
    ultronScreen: () => {
      const b = controller.bones.Torso; const v = new THREE.Vector3(); b.getWorldPosition(v); v.y += 0.2;
      v.project(camera); const r = canvas.getBoundingClientRect();
      return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height];
    },
  };
  window.dispatchEvent(new Event('ultron-ready'));
}

// ---- picking -------------------------------------------------------------------
const raycaster = new THREE.Raycaster();
let hoverDeck = null;
function pick(e) {
  const r = canvas.getBoundingClientRect();
  const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1));
  raycaster.setFromCamera(ndc, camera);
  const paneHits = raycaster.intersectObjects(paneMeshes, false);
  if (paneHits.length) return { deck: paneHits[0].object.userData.deck };
  if (modelRoot) {
    const hits = raycaster.intersectObject(modelRoot, true);
    if (hits.length) return { ultron: true };
  }
  return null;
}
function triggerDeck(d) {
  if (!controller) return;
  controller.triggerDeck(d);
}

function normFromEvent(e) {
  const r = canvas.getBoundingClientRect();
  const nx = ((e.clientX - r.left) / r.width) * 2 - 1;
  const ny = -(((e.clientY - r.top) / r.height) * 2 - 1);
  return [nx, ny];
}
let downAt = null;
canvas.addEventListener('pointermove', (e) => {
  if (!controller) return;
  const [x, y] = normFromEvent(e); controller.setPointer(x, y, true);
  const p = pick(e); hoverDeck = p && p.deck ? p.deck : null;
  canvas.style.cursor = 'pointer';
});
canvas.addEventListener('pointerleave', () => { if (controller) controller.pointerLeave(); hoverDeck = null; });
canvas.addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY, performance.now()]; });
canvas.addEventListener('pointerup', (e) => {
  if (!controller || !downAt) return;
  const moved = Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]);
  const dt = performance.now() - downAt[2];
  downAt = null;
  if (moved >= 6 || dt >= 500) return;
  const p = pick(e);
  if (p && p.deck) triggerDeck(p.deck);
  else if (p && p.ultron) controller.triggerClick();
});

// ---- UI ------------------------------------------------------------------------
function setMode(m, updateUrl = true) {
  if (!MODES[m]) return;
  mode = m;
  document.body.dataset.mode = m;
  for (const b of document.querySelectorAll('.modes button')) b.setAttribute('aria-pressed', String(b.dataset.mode === m));
  document.getElementById('modeTag').textContent = MODES[m].label;
  if (controller) controller.setSurface(MODES[m].surface);
  if (updateUrl && !embed) {
    const u = new URL(location.href); u.searchParams.set('mode', m); history.replaceState(null, '', u);
  }
  resize(); frameCamera();
}
for (const b of document.querySelectorAll('.modes button')) b.addEventListener('click', () => setMode(b.dataset.mode));
for (const d of DECKS) document.getElementById('deck-' + d).addEventListener('click', () => triggerDeck(d));
document.getElementById('btn-click').addEventListener('click', () => controller && controller.triggerClick());
document.getElementById('toggle-idle').addEventListener('change', (e) => controller && controller.setIdleEnabled(e.target.checked));
document.getElementById('toggle-look').addEventListener('change', (e) => controller && controller.setLookEnabled(e.target.checked));

// Allow the host page (Flash / Herdr) to drive the embed via postMessage.
window.addEventListener('message', (ev) => {
  const m = ev.data; if (!m || typeof m !== 'object' || !controller) return;
  if (m.type === 'ultron:deck' && DECKS.includes(m.deck)) triggerDeck(m.deck);
  if (m.type === 'ultron:tap') controller.triggerClick();
  if (m.type === 'ultron:mode') setMode(normalizeMode(m.mode), false);
  if (m.type === 'ultron:idle') controller.setIdleEnabled(!!m.enabled);
});

// ---- loop ----------------------------------------------------------------------
let lastT = performance.now();
let frames = 0, fpsT = 0, fps = 0;
function loop() {
  requestAnimationFrame(loop);
  const nowT = performance.now(); const dt = (nowT - lastT) / 1000; lastT = nowT;
  resize();
  frameCamera();
  if (controller) {
    controller.update(dt);
    updateHighlights(dt);
    frames++; fpsT += dt;
    if (fpsT > 0.5) { fps = Math.round(frames / fpsT); frames = 0; fpsT = 0; }
    const live = document.getElementById('live');
    if (live) {
      const s = controller.getState();
      const a = controller.boneAnglesDeg();
      live.innerHTML = '<div>Mode: <b>' + MODES[mode].label + '</b></div><div>State: <b>' + (DECK_LABELS[s.state] || s.state) + '</b> t=' + s.clipTime.toFixed(2) + 's · look x=' + s.look.x.toFixed(2) +
        ' y=' + s.look.y.toFixed(2) + (s.look.inside ? '' : ' (returned)') + ' · idle ' + (s.idleEnabled ? 'on' : 'off') +
        ' · ' + fps + ' fps</div><div class="angles">' +
        BONE_CONTRACT.map((n) => n + ' ' + (a[n] ?? '-').toFixed(1) + '°').join(' · ') + '</div>';
    }
  }
  renderer.render(scene, camera);
}
setMode(mode, false);
boot();
loop();
