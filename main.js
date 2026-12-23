// Flash Ultron v3 interactive preview — plain Three.js r186.
// Loads the Draco + WebP web build of the final Ultron v3 master behind the 3-pane smoked-glass console.
// Interactions: cursor-tracking head/neck follow, subtle idle breathing (ON), arm/hand tap gesture,
// 3 deck-tap reactions (Boardroom, Content Factory, Results) with pane highlight, mode toggle
// (Flash Homepage Hero AutoPilot 1A / Herdr Side Tab). All motion is runtime bone offsets; GLBs untouched.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt/meshopt_decoder.module.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import {
  MODEL_URL, CONSOLE_URL, BONE_CONTRACT, DECKS, DECK_LABELS, UltronInteractiveController,
} from './ultronInteractiveController.js';

const params = new URLSearchParams(location.search);
const canvas = document.getElementById('stage');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: params.get('capture') === '1' }); // zero-copy swaps by default; ?capture=1 only for screenshot scripts
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
// Dark studio look (matches the Flashbot master renders): deep obsidian backdrop +
// the dark-studio HDRI v3 used by the earlier approved model-viewer page. The previous bright
// RoomEnvironment + strong front key light washed the glossy black carbon into silver-gray.
const BACKDROP = 0x060709;
scene.background = new THREE.Color(BACKDROP);
renderer.setClearColor(BACKDROP, 1);
const pmrem = new THREE.PMREMGenerator(renderer);
let envReady = false;
new HDRLoader().load(new URL('./studio_obsidian_v3.hdr', import.meta.url).href, (hdr) => {
  hdr.mapping = THREE.EquirectangularReflectionMapping;
  scene.environment = pmrem.fromEquirectangular(hdr).texture;
  hdr.dispose();
  envReady = true;
});
scene.environmentIntensity = 1.0;

// Subtle lighting: soft overhead key, crisp edge rims from behind, very low front fill.
const key = new THREE.DirectionalLight(0xffffff, 0.55); key.position.set(1.5, 4.0, 2.0); scene.add(key);
const rim = new THREE.DirectionalLight(0xdfe9ff, 1.6); rim.position.set(-3, 2.5, -3); scene.add(rim);
const rimR = new THREE.DirectionalLight(0xdfe9ff, 1.1); rimR.position.set(3, 2.0, -3); scene.add(rimR);
const fill = new THREE.DirectionalLight(0xffffff, 0.08); fill.position.set(-2, 0.5, 3); scene.add(fill);

const camera = new THREE.PerspectiveCamera(28, 1, 0.01, 50);

// Framing presets. halfH / halfW are the half-extents (world units, model is 1 unit tall) that must fit.
const MODES = {
  'flash-hero': { label: 'Flash Homepage Hero (AutoPilot 1A)', target: new THREE.Vector3(0, 0.41, 0.05), fov: 28, halfH: 0.66, halfW: 0.60, surface: 'hero', minDist: 2.2 },
  'herdr-tab':  { label: 'Herdr Side Tab', target: new THREE.Vector3(0, 0.47, 0.08), fov: 28, halfH: 0.60, halfW: 0.50, surface: 'herdr', minDist: 1.4 },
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
function onViewportChange() { resize(); frameCamera(); refreshCanvasRect(); }
window.addEventListener('resize', onViewportChange);
if (window.visualViewport) window.visualViewport.addEventListener('resize', onViewportChange);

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
let consoleGroup = null;
// World-units drop applied to the console group (console root sits at y 0.265 in the GLB).
const CONSOLE_DROP_Y = Number(params.get('drop') ?? -0.19);
const hud = document.getElementById('hud');

// Console tilt toward the viewer (Joshua, Dec 22): the GLB root carries a 24 deg tilt; add CONSOLE_TILT_EXTRA_DEG
// more about the console centre (root origin), then shift the console so it sits
// slightly forward, keeping Ultron's hands clear of the raised back edge.
const CONSOLE_TILT_BASE_DEG = 24;
const CONSOLE_TILT_EXTRA_DEG = Number(params.get('tilt') ?? 24);
const CONSOLE_TILT_DZ = Number(params.get('tiltz') ?? 0.03);
const CONSOLE_TILT_DY = Number(params.get('tilty') ?? 0.0);
function applyConsoleTilt(groot) {
  const croot = groot.getObjectByName('Flash_Glass_Console_Root') || groot;
  const extra = THREE.MathUtils.degToRad(CONSOLE_TILT_EXTRA_DEG);
  croot.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), extra));
  croot.position.z += CONSOLE_TILT_DZ;
  croot.position.y += CONSOLE_TILT_DY;
  croot.updateMatrixWorld(true);
}

// Texture sharpness (Dec 23, 2026): Ultron's 4K maps were left at anisotropy 1, which blurs the carbon weave and
// armor detail at grazing angles. Raise every material texture on the model to the GPU max (capped at 16).
function applyUltronAnisotropy(root) {
  const max = Math.min(16, renderer.capabilities.getMaxAnisotropy());
  const slots = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'clearcoatMap', 'clearcoatRoughnessMap', 'clearcoatNormalMap', 'emissiveMap', 'aoMap'];
  let n = 0;
  root.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    for (const m of (Array.isArray(o.material) ? o.material : [o.material])) {
      for (const k of slots) { const t = m[k]; if (t && t.isTexture && t.anisotropy !== max) { t.anisotropy = max; t.needsUpdate = true; n++; } }
    }
  });
  window.__ULTRON_ANISO__ = { max, applied: n };
}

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
    addCheckOverlay(d);
    addRipple(d);
    applyPaneLabel(d);
  }
  // Glass on top should not block pane picking.
  const glass = root.getObjectByName('Console_Top_Glass');
  if (glass) glass.raycast = () => {};
}


// ---- hero pane labels (Dec 22, 2026): Your AI CEO | AutoPilot | Replace & Scale ----------
// Flow render graphics (YOUR AI CEO / AUTOPILOT / REPLACE & SCALE) rectified to 2048x1280.
// The old Boardroom / Content Factory / Results dashboards were baked into each pane's base-color +
// emissive texture inside the console GLB. We swap BOTH maps for the new minimalist label texture,
// so the old text is fully replaced (no overlay, no double text). Console GLB file stays untouched.
const PANE_LABEL_TEX = {
  Boardroom: './assets/pane_flow_your_ai_ceo.webp',
  ContentFactory: './assets/pane_flow_autopilot.webp',
  Results: './assets/pane_flow_replace_scale.webp',
};
const paneLabelState = { loaded: 0, error: null };
const texLoader = new THREE.TextureLoader();
function applyPaneLabel(d) {
  const p = panes[d]; if (!p) return;
  texLoader.load(new URL(PANE_LABEL_TEX[d], import.meta.url).href, (tex) => {
    const old = p.mat.map;
    tex.flipY = false; // glTF UV convention, same as the baked pane textures
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping; tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = Math.min(16, renderer.capabilities.getMaxAnisotropy());
    tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    p.mat.map = tex;
    if (p.mat.emissiveMap) p.mat.emissiveMap = tex;
    p.mat.needsUpdate = true;
    p.labelTex = tex;
    if (old && old !== tex) old.dispose();
    paneLabelState.loaded++;
  }, undefined, (e) => { paneLabelState.error = String(e && e.message || e); });
}

// ---- green checkmark completion state per pane ----------------------------------
const CHECK_COLOR = '#3BE89B';
const checked = { Boardroom: false, ContentFactory: false, Results: false };
const checkAnim = {};   // deck -> { t, on }
let allPulse = null;    // { t } confirmation pulse when all 3 are checked

function makeCheckTexture() {
  const S = 512;
  const c = document.createElement('canvas'); c.width = S; c.height = S;
  const g = c.getContext('2d');
  g.clearRect(0, 0, S, S);
  // soft emerald completion wash across the pane
  const wash = g.createRadialGradient(S / 2, S / 2, 30, S / 2, S / 2, S * 0.52);
  wash.addColorStop(0, 'rgba(59,232,155,0.30)');
  wash.addColorStop(0.7, 'rgba(59,232,155,0.12)');
  wash.addColorStop(1, 'rgba(59,232,155,0.04)');
  g.fillStyle = wash; g.fillRect(0, 0, S, S);
  // sleek circular badge
  const cx = S / 2, cy = S / 2, R = 118;
  g.save();
  g.shadowColor = 'rgba(59,232,155,0.95)'; g.shadowBlur = 42;
  g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2);
  g.fillStyle = 'rgba(6, 18, 13, 0.82)'; g.fill();
  g.lineWidth = 9; g.strokeStyle = CHECK_COLOR; g.stroke();
  g.restore();
  // crisp checkmark
  g.save();
  g.shadowColor = 'rgba(59,232,155,0.9)'; g.shadowBlur = 18;
  g.lineWidth = 24; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#7CFFC4';
  g.beginPath(); g.moveTo(cx - 56, cy + 4); g.lineTo(cx - 14, cy + 46); g.lineTo(cx + 62, cy - 44); g.stroke();
  g.restore();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return tex;
}
let checkTexture = null;

function addCheckOverlay(d) {
  const p = panes[d]; if (!p) return;
  if (!checkTexture) checkTexture = makeCheckTexture();
  // Pane local frame: flat in XZ, 0.30 wide (x) by 0.1875 deep (z). Overlay sits just above the smoked glass.
  const geo = new THREE.PlaneGeometry(0.30, 0.1875);
  const mat = new THREE.MeshBasicMaterial({
    map: checkTexture, transparent: true, opacity: 0, depthWrite: false, toneMapped: false,
    side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'Check_' + d;
  mesh.rotation.x = -Math.PI / 2;
  p.mesh.geometry.computeBoundingBox();
  const pc = p.mesh.geometry.boundingBox.getCenter(new THREE.Vector3());
  mesh.position.set(pc.x, pc.y + 0.0045, pc.z); // pane geometry is offset from its node origin
  mesh.renderOrder = 5;
  mesh.visible = false;
  mesh.raycast = () => {};
  p.mesh.add(mesh);
  p.check = mesh;
  checkAnim[d] = { t: 0, on: false };
}

function setChecked(d, on) {
  if (!(d in checked)) return;
  checked[d] = !!on;
  if (checkAnim[d]) { checkAnim[d].on = !!on; checkAnim[d].t = 0; }
  const btn = document.getElementById('deck-' + d);
  if (btn) btn.classList.toggle('checked', !!on);
}

function resetChecks() {
  for (const d of DECKS) setChecked(d, false);
  allPulse = null;
}

function updateChecks(dt) {
  const all = DECKS.every((d) => checked[d]);
  if (all && !allPulse) allPulse = { t: 0 };
  if (!all) allPulse = null;
  if (allPulse) allPulse.t += dt;
  for (const d of DECKS) {
    const p = panes[d]; if (!p || !p.check) continue;
    const a = checkAnim[d];
    a.t += dt;
    const cur = p.check.material.opacity;
    const target = a.on ? 1 : 0;
    const k = 1 - Math.exp(-dt / (a.on ? 0.10 : 0.18));
    let op = cur + (target - cur) * k;
    // pop-in scale with slight overshoot
    let sc = 1;
    if (a.on) {
      const u = Math.min(1, a.t / 0.38);
      const c1 = 1.4, c3 = c1 + 1;
      sc = 0.55 + 0.45 * (1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2));
    }
    if (allPulse && a.on) {
      const u = allPulse.t;
      const pulse = u < 1.2 ? Math.sin(Math.PI * Math.min(1, u / 1.2)) : 0;
      sc *= 1 + 0.08 * pulse;
      op = Math.min(1, op + 0.0);
      p.check.material.color.setRGB(1 + 0.35 * pulse, 1 + 0.35 * pulse, 1 + 0.35 * pulse);
    } else {
      p.check.material.color.setRGB(1, 1, 1);
    }
    p.check.material.opacity = op;
    p.check.scale.set(sc, sc, 1);
    p.check.visible = op > 0.01;
    // subtle completion tint on the pane surface itself
    if (a.on) {
      p.mat.emissive.lerp(CHECK_EMISSIVE, 0.0);
    }
  }
}
const CHECK_EMISSIVE = new THREE.Color(CHECK_COLOR);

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

// ---- pane press reaction: depression + spring-back bounce + contact ripple -----------
const press = {};   // deck -> { t, active }
const ripples = {}; // deck -> mesh
const PRESS_DEPTH = 0.02; // world units along -Y (pane normal is near-vertical)

function addRipple(d) {
  const p = panes[d]; if (!p) return;
  const geo = new THREE.RingGeometry(0.02, 0.03, 48);
  const mat = new THREE.MeshBasicMaterial({ color: CHECK_COLOR, transparent: true, opacity: 0, depthWrite: false,
    toneMapped: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
  const m = new THREE.Mesh(geo, mat);
  m.rotation.x = -Math.PI / 2;
  m.position.copy(p.check ? p.check.position : new THREE.Vector3()).add(new THREE.Vector3(0, 0.002, 0));
  m.renderOrder = 6;
  m.visible = false;
  m.raycast = () => {};
  p.mesh.add(m);
  ripples[d] = m;
}

const pendingImpact = {}; // deck -> true while waiting for the hand to make contact
function onImpact(d) {
  if (!DECKS.includes(d)) return;
  pendingImpact[d] = false;
  setChecked(d, true);
  const p = panes[d]; if (!p) return;
  if (p.basePosY === undefined) p.basePosY = p.mesh.position.y;
  press[d] = { t: 0, active: true };
  if (ripples[d]) { ripples[d].userData.t = 0; ripples[d].visible = true; }
  scheduleBreakdown(d);
}
// The pane sits only ~0.001 above the obsidian body / carbon frame surfaces, so lowering the pane alone
// buries it under them (display + checkmark vanish). Move the console shell down by the same offset so the
// pressed pane stays visible and the whole deck reads as depressing under the hand.
const shellNodes = [];
let sharedDip = 0;
function captureShell() {
  if (shellNodes.length || !consoleRoot) return;
  for (const n of ['Console_Obsidian_Body', 'Console_Carbon_Frame', 'Console_Top_Glass', 'LED_Boardroom', 'LED_ContentFactory', 'LED_Results']) {
    const m = consoleRoot.getObjectByName(n);
    if (m) shellNodes.push({ m, base: m.position.y });
  }
}
function updatePress(dt) {
  captureShell();
  sharedDip = 0;
  for (const d of DECKS) {
    const p = panes[d]; if (!p) continue;
    const pr = press[d];
    if (pr && pr.active) {
      pr.t += dt;
      const t = pr.t;
      // fast plunge down (~45 ms), then damped spring-back with a subtle bounce
      let off;
      if (t < 0.045) { const u = t / 0.045; off = -PRESS_DEPTH * (1 - (1 - u) * (1 - u)); }
      else { const u = t - 0.045; off = -PRESS_DEPTH * Math.exp(-u * 14) * Math.cos(u * 26); }
      if (t > 0.6) { pr.active = false; off = 0; }
      p.mesh.position.y = p.basePosY + off;
      p.pressOffset = off;
    }
    sharedDip = Math.min(sharedDip, (pr && pr.active) ? (p.pressOffset || 0) : 0);
    const rp = ripples[d];
    if (rp && rp.visible) {
      rp.userData.t = (rp.userData.t || 0) + dt;
      const u = Math.min(1, rp.userData.t / 0.45);
      const r = 1 + u * 3.2;
      rp.scale.set(r, r, 1);
      rp.material.opacity = 0.85 * (1 - u);
      if (u >= 1) rp.visible = false;
    }
  }
  for (const s of shellNodes) s.m.position.y = s.base + sharedDip;
}


// ---- hero pane breakdown view ---------------------------------------------------
const BREAKDOWN = {
  Boardroom: {
    kicker: '01 · FLASH CORE', title: 'Your AI CEO',
    sub: 'Executive Management Across Your Entire Business',
    hook: 'One executive brain managing every moving part — with guardrails built in so nothing slips.',
    pillars: [
      ['Unified Command', 'Manages Content Factory, CRM, project management software, marketing, sales, and daily ops from one place.'],
      ['Guardrails & Oversight', 'Enforces approvals, brand rules, and operating standards automatically across every workflow.'],
      ['Decision Clarity', 'Cuts through noise with clear priorities, daily status, and exact next moves.'],
      ['Founder Freedom', 'Pulls you out of daily firefighting so you stay on vision, deals, and leadership.'],
    ],
  },
  ContentFactory: {
    kicker: '02 · FLASH AUTOPILOT', title: 'AutoPilot',
    sub: 'Autonomous Execution & Recursive Intelligence',
    hook: "Flash doesn't wait to be prompted — it learns, builds, and executes tasks end to end on its own.",
    pillars: [
      ['Recursive Learning', 'Continuously improves from every output, correction, and workflow without re-explaining your business.'],
      ['Software Factory', 'Turns specs and ideas directly into working systems, tools, and structured deliverables.'],
      ['Autonomous Specialist Rooms', 'Routes work across dedicated rooms (strategy, content, marketing, ops) and ships in hours, not weeks.'],
      ['24/7 Task Execution', 'Runs routines, follow-through, and multi-step execution around the clock without you as the bottleneck.'],
    ],
  },
  Results: {
    kicker: '03 · ROI', title: 'Replace & Scale',
    sub: 'First-Dollar ROI, Time Back & AI-Native Velocity',
    hook: 'Why Flash is the first dollar a CEO should spend before any other tool, agency, or hire.',
    pillars: [
      ['Replace Agencies & Tool Bloat', 'Consolidates fragmented SaaS subscriptions and $5k–$15k/mo retainers into one system you own.'],
      ['Reclaim Executive Time', 'Eliminates hours of coordination, manual handoffs, and managing contractors.'],
      ['Scale Faster With Raw AI Mastery', 'Built with deep native understanding of how AI actually works so output compounds without adding payroll.'],
      ['Measurable Traction', 'Connects daily execution directly to pipeline, output velocity, and real business growth.'],
    ],
  },
};
const BREAKDOWN_DELAY_MS = 400; // after the hand impact (checkmark + dip + ripple)
const bdEl = document.getElementById('breakdown');
const bdBody = document.getElementById('bd-body');
let bdDeck = null, bdTimer = null;
const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

function renderBreakdown(d) {
  const b = BREAKDOWN[d]; if (!b || !bdBody) return;
  bdDeck = d;
  bdBody.innerHTML =
    '<div class="bd-kicker">' + esc(b.kicker) + '</div>' +
    '<h2 id="bd-title">' + esc(b.title) + '</h2>' +
    '<p class="bd-sub">' + esc(b.sub) + '</p>' +
    '<p class="bd-hook">' + esc(b.hook) + '</p>' +
    '<ol class="bd-pillars">' + b.pillars.map((p, i) =>
      '<li><span class="n">0' + (i + 1) + '</span><div><b>' + esc(p[0]) + '</b><span>' + esc(p[1]) + '</span></div></li>').join('') +
    '</ol>';
  for (const t of bdEl.querySelectorAll('.bd-tabs button')) t.setAttribute('aria-selected', String(t.dataset.deck === d));
}
function openBreakdown(d) {
  if (!BREAKDOWN[d] || !bdEl) return;
  renderBreakdown(d);
  bdEl.classList.add('open');
  bdEl.setAttribute('aria-hidden', 'false');
}
function closeBreakdown() {
  if (!bdEl) return;
  clearTimeout(bdTimer); bdTimer = null;
  bdEl.classList.remove('open');
  bdEl.setAttribute('aria-hidden', 'true');
}
function scheduleBreakdown(d) {
  if (!BREAKDOWN[d]) return;
  clearTimeout(bdTimer);
  bdTimer = setTimeout(() => { bdTimer = null; openBreakdown(d); }, BREAKDOWN_DELAY_MS);
}
if (bdEl) {
  document.getElementById('bd-close').addEventListener('click', closeBreakdown);
  for (const t of bdEl.querySelectorAll('.bd-tabs button')) t.addEventListener('click', (e) => { e.stopPropagation(); openBreakdown(t.dataset.deck); });
  bdEl.addEventListener('pointerdown', (e) => { if (e.target === bdEl) closeBreakdown(); });
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeBreakdown(); });
}

// ---- loading -------------------------------------------------------------------
const draco = new DRACOLoader();
draco.setDecoderPath(new URL('./vendor/jsm/libs/draco/gltf/', import.meta.url).href);
const loader = new GLTFLoader();
loader.setDRACOLoader(draco);
loader.setMeshoptDecoder(MeshoptDecoder); // web GLB uses EXT_meshopt_compression so the HandClose morph targets survive compression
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
  applyUltronAnisotropy(modelRoot);
  scene.add(modelRoot);
  // Lower the console substantially (Joshua, Dec 22): arms and hands rest above the panes.
  consoleGroup = new THREE.Group();
  consoleGroup.name = 'Console_Lowered_Group';
  consoleGroup.add(cgltf.scene);
  consoleGroup.position.y = CONSOLE_DROP_Y;
  applyConsoleTilt(cgltf.scene);
  scene.add(consoleGroup);
  setupConsole(cgltf.scene);

  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const idleParam = params.get('idle');
  controller = new UltronInteractiveController(modelRoot, {
    reducedMotion: reduced,
    surface: MODES[mode].surface,
    idleEnabled: idleParam === null ? true : !(idleParam === '0' || idleParam === 'off'),
  });
  document.getElementById('toggle-idle').checked = controller.idleEnabled;
  controller.on('impact', (d) => onImpact(d));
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
    checked: () => ({ ...checked }),
    resetChecks,
    consoleDrop: () => CONSOLE_DROP_Y,
    handClose: () => controller.handCloseState(),
    consoleTiltDeg: () => { const r = consoleRoot && (consoleRoot.getObjectByName('Flash_Glass_Console_Root') || consoleRoot); if (!r) return null; const p = panes.Boardroom; const n = new THREE.Vector3(0, 1, 0).transformDirection(p.mesh.matrixWorld); return +(Math.acos(n.y) * 180 / Math.PI).toFixed(1); },
    stepFx: (dt) => { updateHighlights(dt); updateChecks(dt); updatePress(dt); },
    checkOpacity: (d) => (panes[d] && panes[d].check ? panes[d].check.material.opacity : null),
    envReady: () => envReady,
    boneWorld: (n) => { const b = controller.bones[n]; if (!b) return null; const v = new THREE.Vector3(); b.getWorldPosition(v); return v.toArray(); },
    pressOffset: (d) => (panes[d] ? (panes[d].pressOffset || 0) : null),
    paneLabels: () => ({ ...paneLabelState, labels: { ...DECK_LABELS }, maps: Object.fromEntries(DECKS.map((d) => [d, panes[d] && panes[d].labelTex ? panes[d].labelTex.image && (panes[d].labelTex.image.width + 'x' + panes[d].labelTex.image.height) : null])) }),
    breakdown: () => ({ open: !!bdEl && bdEl.classList.contains('open'), deck: bdDeck, title: bdDeck ? BREAKDOWN[bdDeck].title : null }),
    openBreakdown, closeBreakdown,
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
// Cached canvas rect: refreshed on resize / scroll / mode change instead of forcing layout on every pointer event.
let canvasRect = null;
function refreshCanvasRect() { canvasRect = canvas.getBoundingClientRect(); }
function getCanvasRect() { if (!canvasRect || !canvasRect.width || !canvasRect.height) refreshCanvasRect(); return canvasRect; }
window.addEventListener('scroll', refreshCanvasRect, { passive: true, capture: true });

function setRayFromEvent(e) {
  const r = getCanvasRect();
  const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1));
  raycaster.setFromCamera(ndc, camera);
}
// Panes only (3 small meshes). Never raycast the 462k-triangle skinned Ultron mesh on pointer events:
// that forced CPU skinning + morph evaluation on every mouse move and stalled clicks.
function pickPaneOnly(e) {
  setRayFromEvent(e);
  const paneHits = raycaster.intersectObjects(paneMeshes, false);
  return paneHits.length ? { deck: paneHits[0].object.userData.deck } : null;
}
// Lightweight bounding-box test for "clicked on Ultron" (generic tap gesture), no triangle tests.
const ultronBox = new THREE.Box3();
function pickUltronBox(e) {
  if (!modelRoot) return null;
  setRayFromEvent(e);
  ultronBox.setFromObject(modelRoot);
  return raycaster.ray.intersectsBox(ultronBox) ? { ultron: true } : null;
}
function pick(e) { return pickPaneOnly(e) || pickUltronBox(e); }
function triggerDeck(d) {
  if (!controller) return;
  pendingImpact[d] = true;
  controller.triggerDeck(d); // checkmark + pane dip fire on the 'impact' event (hand contact)
  // safety: if no impact event arrives, apply the completion state anyway
  setTimeout(() => { if (pendingImpact[d]) onImpact(d); }, 3000);
}

function normFromEvent(e) {
  const r = getCanvasRect();
  const nx = ((e.clientX - r.left) / r.width) * 2 - 1;
  const ny = -(((e.clientY - r.top) / r.height) * 2 - 1);
  return [nx, ny];
}
let downAt = null;
const CLICK_MOVE_PX = 9;          // forgiving drag threshold: tiny mouse movement never swallows a click
canvas.addEventListener('pointermove', (e) => {
  if (!controller) return;
  const [x, y] = normFromEvent(e); controller.setPointer(x, y, true);
  const p = pickPaneOnly(e); hoverDeck = p && p.deck ? p.deck : null;
  controller.setHoverDeck(hoverDeck);
  const cur = hoverDeck ? 'pointer' : 'default';
  if (canvas.style.cursor !== cur) canvas.style.cursor = cur;
});
canvas.addEventListener('pointerleave', () => { if (controller) controller.pointerLeave(); hoverDeck = null; });
canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== undefined && e.button !== 0) { downAt = null; return; }
  downAt = [e.clientX, e.clientY, e.timeStamp, e.pointerId];
  try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
});
canvas.addEventListener('pointercancel', () => { downAt = null; });
canvas.addEventListener('pointerup', (e) => {
  if (!controller || !downAt) return;
  const moved = Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]);
  downAt = null;
  if (moved > CLICK_MOVE_PX) return;
  const p = pickPaneOnly(e);
  if (p && p.deck) { triggerDeck(p.deck); return; }
  // Released just off a pane edge after pressing on it? Use the press location as a fallback.
  const pd = pickPaneOnly({ clientX: downAtFallbackX(e), clientY: downAtFallbackY(e) });
  if (pd && pd.deck) { triggerDeck(pd.deck); return; }
  if (pickUltronBox(e)) controller.triggerClick();
});
// The open breakdown card sits over the right pane (Replace & Scale) on desktop and over the panes on small screens.
// A click/tap on the card that lands on a pane still reaches that pane; taps on the card's tabs / close button stay UI.
let bdDown = null;
if (bdEl) {
  bdEl.addEventListener('pointerdown', (e) => {
    bdDown = (e.target.closest && e.target.closest('button')) ? null : [e.clientX, e.clientY, e.timeStamp];
  });
  bdEl.addEventListener('pointerup', (e) => {
    if (!controller || !bdDown || (e.target.closest && e.target.closest('button'))) { bdDown = null; return; }
    const moved = Math.hypot(e.clientX - bdDown[0], e.clientY - bdDown[1]);
    bdDown = null;
    if (moved > CLICK_MOVE_PX) return; // no hold-time limit: under load pointerup timestamps lag seconds behind pointerdown
    const p = pickPaneOnly(e);
    if (p && p.deck) triggerDeck(p.deck);
  });
}
let lastDownXY = [0, 0];
canvas.addEventListener('pointerdown', (e) => { lastDownXY = [e.clientX, e.clientY]; }, true);
function downAtFallbackX() { return lastDownXY[0]; }
function downAtFallbackY() { return lastDownXY[1]; }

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
  resize(); frameCamera(); refreshCanvasRect();
}
for (const b of document.querySelectorAll('.modes button')) b.addEventListener('click', () => setMode(b.dataset.mode));
for (const d of DECKS) document.getElementById('deck-' + d).addEventListener('click', () => triggerDeck(d));
document.getElementById('btn-reset').addEventListener('click', () => resetChecks());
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
  if (m.type === 'ultron:reset') resetChecks();
});

// ---- loop ----------------------------------------------------------------------
let lastT = performance.now();
let frames = 0, fpsT = 0, fps = 0;
let lastHudT = -1e9;
function loop() {
  requestAnimationFrame(loop);
  const nowT = performance.now(); const dt = Math.min((nowT - lastT) / 1000, 0.05); lastT = nowT;
  if (controller) {
    if (!window.__FREEZE_SIM__) controller.update(dt);
    if (!window.__FREEZE_SIM__) { updateHighlights(dt); updateChecks(dt); updatePress(dt); }
    frames++; fpsT += dt;
    if (fpsT > 0.5) { fps = Math.round(frames / fpsT); frames = 0; fpsT = 0; }
    const live = embed ? null : document.getElementById('live');
    if (live && nowT - lastHudT >= 250) { // HUD text at 4 Hz, never in embed mode
      lastHudT = nowT;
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
refreshCanvasRect();
boot();
loop();
