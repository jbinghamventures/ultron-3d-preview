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
  MODEL_URL, CONSOLE_URL, BONE_CONTRACT, DECKS, DECK_LABELS, LED_EYE_COLOR, UltronInteractiveController,
} from './ultronInteractiveController.js';

const params = new URLSearchParams(location.search);
// ?bg=transparent: page and WebGL clear are alpha 0 so the host page (pure-white Flash hero) shows through.
const TRANSPARENT = params.get('bg') === 'transparent';
document.documentElement.classList.toggle('bg-transparent', TRANSPARENT);
const canvas = document.getElementById('stage');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance', preserveDrawingBuffer: params.get('capture') === '1' }); // zero-copy swaps by default; ?capture=1 only for screenshot scripts
const MAX_PIXEL_RATIO = 2;
let pixelRatioCap = MAX_PIXEL_RATIO; // the frame governor may lower this to 1.5 on sustained slow frames
// Standard (1x) displays render at 2x and are scaled down by the browser: calms the carbon weave and sharpens edges.
let superSample = 2;
const targetPixelRatio = () => Math.min(Math.max(window.devicePixelRatio || 1, superSample), pixelRatioCap);
renderer.setPixelRatio(targetPixelRatio());
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
// Dark studio look (matches the Flashbot master renders): deep obsidian backdrop +
// the dark-studio HDRI v3 used by the earlier approved model-viewer page. The previous bright
// RoomEnvironment + strong front key light washed the glossy black carbon into silver-gray.
const BACKDROP = 0x060709;
scene.background = TRANSPARENT ? null : new THREE.Color(BACKDROP);
if (TRANSPARENT) renderer.setClearColor(0x000000, 0); else renderer.setClearColor(BACKDROP, 1);
const pmrem = new THREE.PMREMGenerator(renderer);
let envReady = false;
const envPromise = new Promise((resolve) => {
  new HDRLoader().load(new URL('./studio_obsidian_v3.hdr', import.meta.url).href, (hdr) => {
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    scene.environment = pmrem.fromEquirectangular(hdr).texture;
    hdr.dispose(); pmrem.dispose();
    envReady = true;
    resolve();
  }, undefined, (e) => { console.error('Ultron environment failed to load', e); resolve(); });
});
scene.environmentIntensity = 1.0;

// Subtle lighting: soft overhead key, crisp edge rims from behind, very low front fill.
const key = new THREE.DirectionalLight(0xffffff, 0.55); key.position.set(1.5, 4.0, 2.0); scene.add(key);
const rim = new THREE.DirectionalLight(0xdfe9ff, 1.6); rim.position.set(-3, 2.5, -3); scene.add(rim);
const rimR = new THREE.DirectionalLight(0xdfe9ff, 1.1); rimR.position.set(3, 2.0, -3); scene.add(rimR);
const fill = new THREE.DirectionalLight(0xffffff, 0.08); fill.position.set(-2, 0.5, 3); scene.add(fill);

// Ultron on the white page is lit like a black product on a white sweep: his own studio of large softboxes, so every
// highlight is a long, clean strip set inside the silhouette, and black "flags" everywhere else, so edges stay black
// against #FFFFFF instead of fading to grey. Only his materials reflect it; the console keeps the lighting above.
// Each softbox: azimuth, elevation (degrees; 0,0 = the viewer), width, height (degrees), brightness, color, edge softness.
const STUDIO = [
  [-80, 14, 20, 100, 9.0, '#eef6ff', 0.8],  // side strips: separate head, torso and arm panels
  [80, 14, 20, 100, 9.0, '#eef6ff', 0.8],
  [0, 82, 60, 30, 5.0, '#ffffff', 0.9],     // overhead: crown and shoulders
  [24, 34, 60, 44, 1.1, '#f4f8ff', 1.0],    // soft key and fill: chest form and the carbon weave
  [-30, 5, 60, 60, 0.45, '#eef6ff', 1.0],
];
const STUDIO_FINISH = { // per material: how strongly it reflects the studio
  Armor_CarbonFiber: { envMapIntensity: 1.0, normal: 0.8 },
  Head_Glass: { envMapIntensity: 0.5 },     // calm visor, so the LED eyes stay the brightest thing on the face
  Hardware_DarkMetal: { envMapIntensity: 1.9 },
  Ear_Cup: { envMapIntensity: 1.3 },
};
function buildStudioEnvironment() {
  const studio = new THREE.Scene(), plane = new THREE.PlaneGeometry(1, 1), D = 5, rad = THREE.MathUtils.degToRad;
  studio.background = new THREE.Color(0x000000);
  for (const [az, el, w, h, power, color, soft] of STUDIO) {
    const m = new THREE.Mesh(plane, new THREE.ShaderMaterial({
      side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { c: { value: new THREE.Color(color).multiplyScalar(power) }, soft: { value: soft } },
      vertexShader: 'varying vec2 p; void main() { p = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
      fragmentShader: 'uniform vec3 c; uniform float soft; varying vec2 p; void main() { vec2 a = 1.0 - smoothstep( vec2( 1.0 - soft ), vec2( 1.0 ), abs( p ) ); gl_FragColor = vec4( c * a.x * a.y, 1.0 ); }',
    }));
    m.position.setFromSphericalCoords(D, rad(90 - el), rad(az));
    m.scale.set(2 * D * Math.tan(rad(w / 2)), 2 * D * Math.tan(rad(h / 2)), 1);
    m.lookAt(0, 0, 0);
    studio.add(m);
  }
  const gen = new THREE.PMREMGenerator(renderer), texture = gen.fromScene(studio, 0, 0.1, 20).texture;
  gen.dispose(); plane.dispose(); for (const m of studio.children) m.material.dispose();
  return texture;
}
// The directional lights are points: on a clearcoat they show up as pin-prick dots. In the studio Ultron skips them.
const SOFT_LIGHTS = THREE.ShaderChunk.lights_fragment_begin.replace('#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )', '#if 0');
function softLightsOnly(sh) {
  if (TRANSPARENT) sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_begin>', SOFT_LIGHTS);
}

const camera = new THREE.PerspectiveCamera(28, 1, 0.01, 50);

// Framing presets. halfH / halfW are the half-extents (world units, model is 1 unit tall) that must fit.
const MODES = {
  'flash-hero': { label: 'Flash Homepage Hero (AutoPilot 1A)', target: new THREE.Vector3(0, 0.41, 0.05), fov: 28, halfH: 0.66, halfW: 0.63, surface: 'hero', minDist: 2.2 },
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
const HERO_EMBED = embed && TRANSPARENT; // sits inside a page hero: tighter, top-aligned framing

// Canvas size and page rect, measured only when they can actually change (ResizeObserver / scroll / mode switch).
// Nothing in the animation loop or the pointer handlers ever reads layout.
const view = { left: 0, top: 0, w: 1, h: 1 };
function refreshCanvasRect() {
  const r = canvas.getBoundingClientRect();
  view.left = r.left; view.top = r.top;
  view.w = r.width || window.innerWidth || 1; view.h = r.height || window.innerHeight || 1;
}
function resize() {
  refreshCanvasRect();
  const pr = targetPixelRatio();
  if (renderer.getPixelRatio() !== pr) renderer.setPixelRatio(pr);
  if (canvas.width !== Math.floor(view.w * pr) || canvas.height !== Math.floor(view.h * pr)) renderer.setSize(view.w, view.h, false);
  frameCamera();
}
// Resizing clears the drawing buffer, so repaint in the same frame: no blank flash while the window is dragged.
function onViewportChange() { resize(); if (ready) renderer.render(scene, camera); }
new ResizeObserver(onViewportChange).observe(canvas);
window.addEventListener('resize', onViewportChange); // also covers a devicePixelRatio change (zoom, other display)

function frameCamera() {
  const s = MODES[mode];
  const aspect = view.w / view.h;
  const t = Math.tan(THREE.MathUtils.degToRad(s.fov / 2));
  const dist = Math.max(s.minDist, (HERO_EMBED && mode === 'flash-hero' ? 0.62 : s.halfH) / t, s.halfW / (t * aspect));
  camera.fov = s.fov;
  camera.aspect = aspect;
  camera.position.set(s.target.x, s.target.y + 0.02, s.target.z + dist);
  camera.lookAt(s.target);
  if (HERO_EMBED && mode === 'flash-hero') {
    // Page hero: seat Ultron just below the host's copy; spare height (tall phones) goes under the console, not above
    // the head. A lens shift, so perspective, picking and motion are identical. 0.645 = head top (0.585) + breathing room.
    const halfView = dist * t;
    camera.setViewOffset(view.w, view.h, 0, (halfView - 0.645) / (2 * halfView) * view.h, view.w, view.h);
  } else camera.clearViewOffset();
  camera.updateProjectionMatrix();
}

let ready = false; // set once everything is loaded, compiled and uploaded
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

// The 28 LED dots: exact brand color #EEF6FF (written after tone mapping, which would clip them to plain white),
// plus a soft halo on the visor, gathered from the same LED map (no post-processing pass, no extra draw call).
function applyLedGlow(m) {
  m.onBeforeCompile = (sh) => {
    softLightsOnly(sh);
    sh.uniforms.uLed = { value: new THREE.Color(LED_EYE_COLOR) };
    sh.fragmentShader = 'uniform vec3 uLed;\n' + sh.fragmentShader
      .replace('#include <emissivemap_fragment>', `
        vec2 ledUv = vEmissiveMapUv;
        float ledCore = texture2D( emissiveMap, ledUv ).g;
        float ledHalo = 0.0;
        if ( ledUv.y > 0.32 && ledUv.y < 0.68 ) {
          for ( int i = 0; i < 24; i ++ ) { // Gaussian-weighted golden-angle disc over a pre-blurred mip
            float r = sqrt( ( float( i ) + 0.5 ) / 24.0 ), a = float( i ) * 2.39996;
            ledHalo += exp( -3.6 * r * r ) * textureLod( emissiveMap, ledUv + 0.056 * r * vec2( cos( a ), sin( a ) ), 6.0 ).g;
          }
          ledHalo *= smoothstep( 0.0, 0.04, ledUv.x ) * smoothstep( 1.0, 0.96, ledUv.x ) / 7.2; // fade out at the visor's UV seam
        }
        totalEmissiveRadiance = uLed * ( totalEmissiveRadiance * ledCore + vec3( 0.36, 0.60, 1.0 ) * ledHalo * 0.62 );`)
      .replace('#include <colorspace_fragment>', `#include <colorspace_fragment>
        gl_FragColor.rgb = mix( gl_FragColor.rgb, sRGBTransferOETF( vec4( uLed, 1.0 ) ).rgb, smoothstep( 0.25, 0.75, ledCore ) );`);
  };
}
// Flat joint brackets can mirror a studio softbox head-on and flash near-white, which reads as a hole in the arm on a
// white page. Roll off only the hottest reflections of the dark metal; everything below the knee is untouched.
function applyMetalRolloff(m) {
  m.onBeforeCompile = (sh) => {
    softLightsOnly(sh);
    sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `
      float hot = max( outgoingLight.r, max( outgoingLight.g, outgoingLight.b ) );
      if ( hot > 0.10 ) outgoingLight *= ( 0.10 + 0.16 * ( 1.0 - exp( ( 0.10 - hot ) / 0.16 ) ) ) / hot;
      #include <opaque_fragment>`);
  };
}
function applyMaterialFinish(root) {
  const studio = TRANSPARENT ? buildStudioEnvironment() : null;
  root.traverse((o) => {
    const m = o.isMesh && o.material;
    if (!m) return;
    const finish = studio && STUDIO_FINISH[m.name];
    if (finish) {
      m.envMap = studio; m.envMapIntensity = finish.envMapIntensity;
      if (finish.normal && m.normalScale) m.normalScale.multiplyScalar(finish.normal); // slightly calmer weave relief
      m.onBeforeCompile = softLightsOnly; // extended below for the visor and the metal
    }
    if (m.name === 'Head_Glass' && m.emissiveMap) applyLedGlow(m);
    if (m.name === 'Hardware_DarkMetal') applyMetalRolloff(m);
  });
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
  Results: './assets/pane_flow_replace_scale_v2.webp',
};
const paneLabelState = { loaded: 0, error: null };
const texLoader = new THREE.TextureLoader();
const labelPromises = [];
function applyPaneLabel(d) {
  const p = panes[d]; if (!p) return;
  labelPromises.push(new Promise((resolve) => texLoader.load(new URL(PANE_LABEL_TEX[d], import.meta.url).href, (tex) => {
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
    resolve();
  }, undefined, (e) => { paneLabelState.error = String(e && e.message || e); resolve(); })));
}

// ---- pressed-pane record (no visual): which panes have been pressed since the last reset -----------
const pressed = { Boardroom: false, ContentFactory: false, Results: false };
function resetChecks() { for (const d of DECKS) pressed[d] = false; }

function updateHighlights(dt) {
  for (const d of DECKS) {
    const p = panes[d]; if (!p) continue;
    const active = controller && controller.active && controller.active.name === d;
    const target = active ? 1 : (hoverDeck === d && !controller.busy ? 0.35 : 0);
    highlight[d] += (target - highlight[d]) * (1 - Math.exp(-dt / 0.12));
    const w = highlight[d];
    p.mat.emissiveIntensity = p.base * (1 + 0.55 * w);
    if (p.led) p.led.emissiveIntensity = p.ledBase * (1 + 1.2 * w);
  }
}

// ---- pane press reaction: depression + spring-back + blue ripple from the fingertip -----------
const press = {};   // deck -> { t, active }
const ripples = {}; // deck -> mesh
const PRESS_DEPTH = 0.014; // console-local units along -Y (into the glass)
// Seconds after contact. Matches the fingertip's push / hold / lift keys in ultronInteractiveController.js, so the
// pane travels with the finger instead of springing back up through it.
const PRESS_PLUNGE = 0.045, PRESS_HOLD = 0.11, PRESS_END = 0.8;


// Ripple: one transparent quad per pane, drawn entirely in its fragment shader. Three fine rings leave the real
// contact point one after another; the leading one also echoes off the pane's edges (mirrored origins), so the wave
// reverberates through the glass, with a faint shimmer trailing the front. The quad is the pane's own rectangle and
// the shader masks it to rounded corners, so nothing can reach a neighboring pane or the bezel.
const RIPPLE_SECONDS = 1.35;
const RIPPLE_MATERIAL = {
  transparent: true, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending,
  polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  vertexShader: `
    uniform vec2 uHalf; varying vec2 vP;
    void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }`,
  fragmentShader: `
    uniform vec2 uHalf, uOrigin; uniform float uTime; uniform vec3 uLine, uCore; varying vec2 vP;
    // x: hairline, y: soft halo of a ring of radius r seen at distance d
    vec2 ring( float d, float r, float px ) {
      float e = abs( d - r );
      return vec2( 1.0 - smoothstep( 0.00025, 0.00025 + 1.4 * px, e ), exp( - e * e / 0.000010 ) );
    }
    float radius( float t ) { return 0.34 * ( 1.0 - exp( - 2.1 * t ) ); }
    void main() {
      vec2 q = abs( vP ) - uHalf + 0.012;
      float edge = length( max( q, 0.0 ) ) + min( max( q.x, q.y ), 0.0 ) - 0.012; // rounded-rectangle distance
      float mask = 1.0 - smoothstep( -0.0035, -0.0015, edge );
      if ( mask <= 0.0 ) discard;
      float d = length( vP - uOrigin ), px = max( length( vec2( dFdx( d ), dFdy( d ) ) ), 1e-5 );
      float line = 0.0, halo = 0.0;
      for ( int i = 0; i < 3; i ++ ) {
        float t = uTime - 0.15 * float( i ); if ( t <= 0.0 ) continue;
        float r = radius( t ), fade = exp( - 2.3 * t ) * ( 1.0 - 0.24 * float( i ) ) * smoothstep( 0.0, 0.05, t );
        vec2 a = ring( d, r, px ); line += a.x * fade; halo += a.y * fade;
        if ( i > 0 ) continue;
        for ( int k = 0; k < 4; k ++ ) { // echoes off the four edges
          vec2 o = uOrigin;
          if ( k == 0 ) o.x = 2.0 * uHalf.x - o.x; else if ( k == 1 ) o.x = -2.0 * uHalf.x - o.x;
          else if ( k == 2 ) o.y = 2.0 * uHalf.y - o.y; else o.y = -2.0 * uHalf.y - o.y;
          float dk = length( vP - o ); a = ring( dk, r, px );
          line += a.x * fade * 0.34; halo += a.y * fade * 0.22;
        }
      }
      float behind = radius( uTime ) - d; // shimmer riding just behind the leading ring
      float shimmer = behind > 0.0 ? ( 0.5 + 0.5 * cos( behind * 420.0 ) ) * exp( - behind * 26.0 ) * exp( - 2.3 * uTime ) : 0.0;
      float touch = exp( - d * d / 0.00006 ) * exp( - 9.0 * uTime ); // brief glint under the fingertip
      float out_ = 1.0 - smoothstep( 0.75, 1.0, uTime / ${RIPPLE_SECONDS.toFixed(2)} );
      vec3 c = uLine * ( line * 0.50 + halo * 0.15 + shimmer * 0.035 ) + uCore * ( line * 0.34 + touch * 0.4 );
      gl_FragColor = vec4( c * mask * out_, 1.0 );
      #include <colorspace_fragment>
    }`,
};
const RIPPLE_LINE = new THREE.Color('#47E5FF'), RIPPLE_CORE = new THREE.Color('#EEF6FF');

function addRipple(d) {
  const p = panes[d]; if (!p) return;
  p.mesh.geometry.computeBoundingBox();
  const box = p.mesh.geometry.boundingBox, w = box.max.x - box.min.x, h = box.max.z - box.min.z;
  const mat = new THREE.ShaderMaterial({ ...RIPPLE_MATERIAL, uniforms: {
    uHalf: { value: new THREE.Vector2(w / 2, h / 2) }, uOrigin: { value: new THREE.Vector2() }, uTime: { value: 0 },
    uLine: { value: RIPPLE_LINE }, uCore: { value: RIPPLE_CORE },
  } });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  m.name = 'Ripple_' + d;
  m.rotation.x = -Math.PI / 2; // the pane lies flat in its local XZ plane
  m.position.set((box.min.x + box.max.x) / 2, box.max.y + 0.0045, (box.min.z + box.max.z) / 2);
  m.renderOrder = 6;
  m.visible = false;
  m.raycast = () => {};
  p.mesh.add(m);
  ripples[d] = { mesh: m, uniforms: mat.uniforms, t: 0, active: false, fresh: false };
}
const _tip = new THREE.Vector3();
function updateRipple(d, dt) {
  const r = ripples[d]; if (!r || !r.active) return;
  const u = r.uniforms;
  if (r.fresh) { // first frame after contact: the arm is posed, so read where the fingertip really is
    r.fresh = false;
    u.uOrigin.value.set(0, 0);
    if (controller.fingertip(d, _tip)) {
      r.mesh.worldToLocal(_tip);
      const h = u.uHalf.value;
      u.uOrigin.value.set(Math.max(-h.x, Math.min(h.x, _tip.x)), Math.max(-h.y, Math.min(h.y, _tip.y)));
    }
  }
  r.t += dt;
  u.uTime.value = r.t;
  r.mesh.visible = r.active = r.t < RIPPLE_SECONDS;
}

const pendingImpact = {}; // deck -> true while waiting for the hand to make contact
function onImpact(d) {
  if (!pendingImpact[d]) return; // once per press
  pendingImpact[d] = false;
  pressed[d] = true;
  const p = panes[d]; if (!p) return;
  if (p.basePosY === undefined) p.basePosY = p.mesh.position.y;
  const pr = (press[d] ||= { t: 0, active: false }); pr.t = 0; pr.active = true;
  const rp = ripples[d]; if (rp) { rp.t = 0; rp.active = rp.fresh = true; }
  scheduleBreakdown(d);
}
// The pane sits only ~0.001 above the obsidian body / carbon frame surfaces, so lowering the pane alone
// buries it under them (the display vanishes). Move the console shell down by the same offset so the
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
      let off;
      if (t < PRESS_PLUNGE) { const u = t / PRESS_PLUNGE; off = -PRESS_DEPTH * u * (2 - u); }
      else if (t < PRESS_HOLD) off = -PRESS_DEPTH;
      else if (t < PRESS_END) { const u = t - PRESS_HOLD; off = -PRESS_DEPTH * Math.exp(-u * 13) * (Math.cos(u * 17) + 0.765 * Math.sin(u * 17)); } // soft spring-back from zero velocity
      else { pr.active = false; off = 0; }
      p.mesh.position.y = p.basePosY + off;
      p.pressOffset = off;
    }
    sharedDip = Math.min(sharedDip, (pr && pr.active) ? (p.pressOffset || 0) : 0);
    updateRipple(d, dt);
  }
  for (const s of shellNodes) s.m.position.y = s.base + sharedDip;
}


// ---- hero pane breakdown view ---------------------------------------------------
const BREAKDOWN = {
  Boardroom: {
    kicker: '01 · YOUR AI CEO', title: 'Your AI CEO',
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
    kicker: '03 · REPLACE & SCALE', title: 'Replace & Scale',
    sub: 'One System, Time Back & AI-Native Velocity',
    hook: 'Why Flash is the first move a CEO should make before adding another tool, agency, or hire.',
    pillars: [
      ['Replace Agencies & Tool Bloat', 'Consolidates scattered software subscriptions and outside agencies into one system you own.'],
      ['Reclaim Executive Time', 'Eliminates hours of coordination, manual handoffs, and managing contractors.'],
      ['Scale Faster With Raw AI Mastery', 'Built with deep native understanding of how AI actually works so output compounds without adding headcount.'],
      ['Measurable Traction', 'Connects daily execution directly to pipeline, output velocity, and real business growth.'],
    ],
  },
};
const BREAKDOWN_DELAY_MS = 480; // after the hand impact: the ripple crosses the pane first, then the card opens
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

// Compile every shader, upload every texture and do the one-off CPU bounds pass behind the loader, so the first
// click, ripple or hover never pays for it mid-animation.
async function prewarm() {
  await Promise.all([envPromise, ...labelPromises]);
  ultronBox.setFromObject(modelRoot);
  scene.traverse((o) => {
    if (!o.isMesh) return;
    for (const v of Object.values(o.material)) if (v && v.isTexture) renderer.initTexture(v);
  });
  const fx = [];
  for (const d of DECKS) if (ripples[d]) fx.push(ripples[d].mesh);
  for (const m of fx) m.visible = true; // behind the loader
  try { await renderer.compileAsync(scene, camera); } catch (_) { /* compiled on first render instead */ }
  controller.update(1 / 60);
  renderer.render(scene, camera);
  for (const m of fx) m.visible = false;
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
  applyMaterialFinish(modelRoot);
  // Always on screen; skipping culling avoids a CPU skinning pass over every vertex for bounds.
  modelRoot.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
  scene.add(modelRoot);
  // Lower the console substantially (Joshua, Dec 22): arms and hands rest above the panes.
  consoleGroup = new THREE.Group();
  consoleGroup.name = 'Console_Lowered_Group';
  consoleGroup.add(cgltf.scene);
  consoleGroup.position.y = CONSOLE_DROP_Y;
  applyConsoleTilt(cgltf.scene);
  scene.add(consoleGroup);
  setupConsole(cgltf.scene);

  const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const idleParam = params.get('idle');
  controller = new UltronInteractiveController(modelRoot, {
    reducedMotion: reducedQuery.matches,
    surface: MODES[mode].surface,
    idleEnabled: idleParam === null ? true : !(idleParam === '0' || idleParam === 'off'),
  });
  reducedQuery.addEventListener('change', (e) => controller.setReducedMotion(e.matches));
  document.getElementById('toggle-idle').checked = controller.idleEnabled;
  controller.on('impact', (d) => onImpact(d));
  controller.on('state', (s) => {
    for (const d of DECKS) document.getElementById('deck-' + d).classList.toggle('active', s === d);
    setCursor(hoverDeck && !controller.busy ? 'pointer' : 'default');
  });

  let morphMeshes = 0;
  modelRoot.traverse((o) => { if (o.morphTargetInfluences && o.morphTargetInfluences.length) morphMeshes++; });
  renderHud({ animationsInFile: gltf.animations.length, morphMeshes });
  await prewarm();
  ready = true;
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
    THREE, scene, camera, renderer,
    busy: () => controller.busy,
    getMode: () => mode,
    setMode,
    triggerDeck,
    highlight: () => ({ ...highlight }),
    checked: () => ({ ...pressed }), // panes pressed since the last reset (there is no checkmark any more)
    resetChecks,
    consoleDrop: () => CONSOLE_DROP_Y,
    handClose: () => controller.handCloseState(),
    consoleTiltDeg: () => { const r = consoleRoot && (consoleRoot.getObjectByName('Flash_Glass_Console_Root') || consoleRoot); if (!r) return null; const p = panes.Boardroom; const n = new THREE.Vector3(0, 1, 0).transformDirection(p.mesh.matrixWorld); return +(Math.acos(n.y) * 180 / Math.PI).toFixed(1); },
    stepFx: (dt) => { updateHighlights(dt); updatePress(dt); },
    checkOpacity: () => 0, // kept for older audit scripts
    ripple: (d) => { const r = ripples[d], o = r && r.uniforms.uOrigin.value, h = r && r.uniforms.uHalf.value; return r ? { active: r.active, t: r.t, origin: [o.x / (2 * h.x) + 0.5, 0.5 - o.y / (2 * h.y)] } : null; },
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
const ndc = new THREE.Vector2();
const paneHits = [];
let hoverDeck = null;
window.addEventListener('scroll', refreshCanvasRect, { passive: true, capture: true });

function setRay(clientX, clientY) {
  ndc.set(((clientX - view.left) / view.w) * 2 - 1, 1 - ((clientY - view.top) / view.h) * 2);
  raycaster.setFromCamera(ndc, camera);
}
// Panes only (3 two-triangle meshes). Never raycast the 462k-triangle skinned Ultron mesh on pointer events:
// that forces CPU skinning + morph evaluation and stalls clicks.
function pickPane(clientX, clientY) {
  setRay(clientX, clientY);
  paneHits.length = 0;
  raycaster.intersectObjects(paneMeshes, false, paneHits);
  return paneHits.length ? paneHits[0].object.userData.deck : null;
}
// Lightweight bounding-box test for "clicked on Ultron" (generic tap gesture). The box is computed once in prewarm().
const ultronBox = new THREE.Box3();
function pickUltronBox(clientX, clientY) { setRay(clientX, clientY); return raycaster.ray.intersectsBox(ultronBox); }
function triggerDeck(d) {
  // One pane per press sequence: until the hand is back, further clicks on any pane (scene, card pass-through, deck
  // buttons, postMessage) are ignored, not queued.
  if (!controller || !controller.triggerDeck(d)) return false;
  closeBreakdown(); // the previous pane's card steps aside so this press is visible; its own card opens after contact
  pendingImpact[d] = true; // ripple + pane dip fire on the 'impact' event (hand contact)
  // safety: if no impact event arrives, apply the completion state anyway
  clearTimeout(impactTimer);
  impactTimer = setTimeout(() => { if (pendingImpact[d]) onImpact(d); }, 3000);
  return true;
}
let impactTimer = 0;

// Pointer events only record the latest position; applyPointer() uses it once per frame, whatever the mouse's rate.
const pointer = { x: 0, y: 0, dirty: false };
function applyPointer() {
  if (!pointer.dirty) return;
  pointer.dirty = false;
  hoverDeck = pickPane(pointer.x, pointer.y); // leaves the normalized position in ndc
  controller.setPointer(ndc.x, ndc.y, true);
  controller.setHoverDeck(hoverDeck);
  setCursor(hoverDeck && !controller.busy ? 'pointer' : 'default');
}
let cursor = 'default';
function setCursor(c) { if (c !== cursor) { cursor = c; canvas.style.cursor = c; } }
function movePointer(x, y) { pointer.x = x; pointer.y = y; pointer.dirty = true; }
function leavePointer() { pointer.dirty = false; hoverDeck = null; if (controller) controller.pointerLeave(); }

const down = { active: false, x: 0, y: 0 };
const CLICK_MOVE_PX = 9;          // forgiving drag threshold: tiny mouse movement never swallows a click
canvas.addEventListener('pointermove', (e) => movePointer(e.clientX, e.clientY), { passive: true });
canvas.addEventListener('pointerleave', leavePointer);
canvas.addEventListener('pointerdown', (e) => {
  down.active = !e.button;
  if (!down.active) return;
  down.x = e.clientX; down.y = e.clientY;
  try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
});
canvas.addEventListener('pointercancel', () => { down.active = false; });
canvas.addEventListener('pointerup', (e) => {
  if (!ready || !down.active) return;
  down.active = false;
  if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > CLICK_MOVE_PX) return;
  // Released just off a pane edge after pressing on it? The press location still counts.
  const d = pickPane(e.clientX, e.clientY) || pickPane(down.x, down.y);
  if (d) triggerDeck(d);
  else if (pickUltronBox(e.clientX, e.clientY)) controller.triggerClick();
});
// The open breakdown card sits over the right pane (Replace & Scale) on desktop and over the panes on small screens.
// A click/tap on the card that lands on a pane still reaches that pane; taps on the card's tabs / close button stay UI.
let bdDown = null;
if (bdEl) {
  bdEl.addEventListener('pointerdown', (e) => {
    bdDown = (e.target.closest && e.target.closest('button')) ? null : [e.clientX, e.clientY, e.timeStamp];
  });
  bdEl.addEventListener('pointerup', (e) => {
    if (!ready || !bdDown || (e.target.closest && e.target.closest('button'))) { bdDown = null; return; }
    const moved = Math.hypot(e.clientX - bdDown[0], e.clientY - bdDown[1]);
    bdDown = null;
    if (moved > CLICK_MOVE_PX) return; // no hold-time limit: under load pointerup timestamps lag seconds behind pointerdown
    const d = pickPane(e.clientX, e.clientY);
    if (d) triggerDeck(d);
  });
}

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
  resize();
}
for (const b of document.querySelectorAll('.modes button')) b.addEventListener('click', () => setMode(b.dataset.mode));
for (const d of DECKS) document.getElementById('deck-' + d).addEventListener('click', () => triggerDeck(d));
document.getElementById('btn-reset').addEventListener('click', () => resetChecks());
document.getElementById('btn-click').addEventListener('click', () => controller && controller.triggerClick());
document.getElementById('toggle-idle').addEventListener('change', (e) => controller && controller.setIdleEnabled(e.target.checked));
document.getElementById('toggle-look').addEventListener('change', (e) => controller && controller.setLookEnabled(e.target.checked));

// Allow the host page (Flash / Herdr) to drive the embed via postMessage.
window.addEventListener('message', (ev) => {
  const m = ev.data; if (!m || typeof m !== 'object' || !ready) return;
  if (m.type === 'ultron:deck' && DECKS.includes(m.deck)) triggerDeck(m.deck);
  if (m.type === 'ultron:tap') controller.triggerClick();
  if (m.type === 'ultron:mode') setMode(normalizeMode(m.mode), false);
  if (m.type === 'ultron:idle') controller.setIdleEnabled(!!m.enabled);
  if (m.type === 'ultron:reset') resetChecks();
  // Cursor position over the rest of the host page (this frame's CSS px, may be outside it), so the gaze keeps following.
  if (m.type === 'ultron:pointer' && Number.isFinite(m.x) && Number.isFinite(m.y)) movePointer(m.x, m.y);
  if (m.type === 'ultron:pointerleave') leavePointer();
});

// ---- loop ----------------------------------------------------------------------
const MAX_DT = 0.05;              // a stalled or backgrounded tab resumes smoothly instead of jumping
let lastT = -1, onScreen = true;
let frames = 0, fpsT = 0, fps = 0, lastHudT = -1e9;
let liveEl = null;
new IntersectionObserver((entries) => { onScreen = entries[entries.length - 1].isIntersecting; }).observe(canvas);

// Frame governor: after ~2 s of sustained slow frames, trade a little resolution (never below 1.5x on HiDPI) for smoothness.
let slowFrames = 0;
function governResolution(raw) {
  if (raw > 0.25) return; // tab switch or debugger pause, not GPU load
  slowFrames = raw > 0.0215 ? slowFrames + 1 : Math.max(0, slowFrames - 2);
  if (slowFrames < 90) return;
  slowFrames = 0;
  if (superSample > 1 && targetPixelRatio() > (window.devicePixelRatio || 1)) { superSample = Math.max(1, superSample - 0.5); resize(); } // extra smoothing goes first
  else if (targetPixelRatio() > 1.5) { pixelRatioCap = Math.max(1.5, pixelRatioCap - 0.25); resize(); }
}

function updateHudLive(now) { // HUD text at 4 Hz, never in embed mode
  if (now - lastHudT < 250) return;
  lastHudT = now;
  if (!liveEl && !(liveEl = document.getElementById('live'))) return;
  const s = controller.getState();
  const a = controller.boneAnglesDeg();
  liveEl.innerHTML = '<div>Mode: <b>' + MODES[mode].label + '</b></div><div>State: <b>' + (DECK_LABELS[s.state] || s.state) + '</b> t=' + s.clipTime.toFixed(2) + 's · look x=' + s.look.x.toFixed(2) +
    ' y=' + s.look.y.toFixed(2) + (s.look.inside ? '' : ' (returned)') + ' · idle ' + (s.idleEnabled ? 'on' : 'off') +
    ' · ' + fps + ' fps</div><div class="angles">' +
    BONE_CONTRACT.map((n) => n + ' ' + (a[n] ?? 0).toFixed(1) + '°').join(' · ') + '</div>';
}

function loop(now) {
  requestAnimationFrame(loop);
  const raw = lastT < 0 ? 1 / 60 : (now - lastT) / 1000; // rAF timestamp: vsync-aligned, no callback jitter
  lastT = now;
  if (!ready || !onScreen) return; // the last frame stays on the canvas
  const dt = Math.min(Math.max(raw, 0), MAX_DT);
  if (!window.__FREEZE_SIM__) {
    applyPointer();
    controller.update(dt);
    updateHighlights(dt); updatePress(dt);
  }
  frames++; fpsT += raw;
  if (fpsT > 0.5) { fps = Math.round(frames / fpsT); frames = 0; fpsT = 0; }
  if (!embed) updateHudLive(now);
  governResolution(raw);
  renderer.render(scene, camera);
}
setMode(mode, false);
boot();
requestAnimationFrame(loop);
