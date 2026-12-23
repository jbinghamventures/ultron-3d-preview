// Ultron 3D interactive layer — framework-agnostic controller (Three.js r186).
// Drives the 14-bone Ultron_Rig procedurally. Works under plain Three.js (this harness)
// or React Three Fiber (call controller.update(dt) inside useFrame).
// The GLB is never modified: all motion is runtime bone rotation offsets from the rest pose.
import * as THREE from 'three';

// ---------------------------------------------------------------------------
// 1-FILE DROP-IN SWAP: change ONLY this constant to load v3 (or the Step 4 compressed master).
// Path is relative to this module's folder (/workspace/ultron-3d/interactive_scaffold/).
// ---------------------------------------------------------------------------
export const MODEL_URL = './assets/Flash_Ultron_3D_Final_Web_2026-12-22.glb';
export const CONSOLE_URL = './assets/Flash_Glass_Console_3Pane_Web_2026-12-22.glb';

export const RIG_NAME = 'Ultron_Rig';
export const BONE_CONTRACT = Object.freeze([
  'Root', 'Torso', 'Neck', 'Head',
  'Shoulder_L', 'UpperArm_L', 'Elbow_L', 'Wrist_L', 'Hand_L',
  'Shoulder_R', 'UpperArm_R', 'Elbow_R', 'Wrist_R', 'Hand_R',
]);
export const BONE_PARENT = Object.freeze({
  Root: RIG_NAME, Torso: 'Root', Neck: 'Torso', Head: 'Neck',
  Shoulder_L: 'Torso', UpperArm_L: 'Shoulder_L', Elbow_L: 'UpperArm_L', Wrist_L: 'Elbow_L', Hand_L: 'Wrist_L',
  Shoulder_R: 'Torso', UpperArm_R: 'Shoulder_R', Elbow_R: 'UpperArm_R', Wrist_R: 'Elbow_R', Hand_R: 'Wrist_R',
});
// Console panes, left to right: Boardroom, Content Factory, Results (3-pane smoked-glass console).
export const DECKS = Object.freeze(['Boardroom', 'ContentFactory', 'Results']);
export const DECK_LABELS = Object.freeze({ Boardroom: 'Boardroom', ContentFactory: 'Content Factory', Results: 'Results' });
export const LED_EYE_COLOR = '#EEF6FF';
export const LED_EYE_COUNT = 28;

const DEG = Math.PI / 180;

// ---------------------------------------------------------------------------
// Tuning (mirrored in Ultron_3D_Interactive_Layer_Spec_2026-12-22.md)
// ---------------------------------------------------------------------------
export const CONFIG = {
  look: {
    // Total yaw/pitch at pointer edge (normalized pointer +-1), degrees.
    yawMaxDeg: 26, pitchMaxDeg: 18,
    neckShare: 0.35, headShare: 0.65,
    // Hard clamps per bone (degrees), applied after all layers are summed.
    neckYawClampDeg: 10, neckPitchClampDeg: 7,
    headYawClampDeg: 18, headPitchClampDeg: 12,
    headRollClampDeg: 4,
    // Critically-damped spring (zeta = 1). omega in rad/s. Higher = snappier.
    omegaFollow: 9.0, zetaFollow: 1.0,
    omegaReturn: 5.0, zetaReturn: 1.0,   // pointer left the surface: slower, calm return to center
    deadzone: 0.02,
  },
  idle: {
    // Joshua approved subtle idle breathing ON (Dec 22, 2026, "run the next steps").
    enabledByDefault: true,
    breathHz: 0.22,             // ~13 breaths/min
    torsoPitchDeg: 0.45,        // chest rise/fall
    shoulderSwayDeg: 0.35,      // shoulders lift slightly on inhale
    armSwayDeg: 0.6,            // upper arms, slow
    armSwayHz: 0.11,
    elbowSwayDeg: 0.3,
    fadeSeconds: 0.6,
  },
  click: {
    duration: 0.9,
    cooldown: 0.25,
  },
  deck: {
    duration: 1.6,
    crossfadeSeconds: 0.18,     // interrupting one reaction with another
  },
  clamps: {
    // Generic safety clamps for arm chain (degrees, per axis offset).
    Shoulder: 6, UpperArm: 14, Elbow: 16, Wrist: 12, Hand: 10, Torso: 4, Root: 2,
  },
};

// ---------------------------------------------------------------------------
// Easing
// ---------------------------------------------------------------------------
export const Ease = {
  linear: (t) => t,
  easeInOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  easeOutCubic: (t) => 1 - Math.pow(1 - t, 3),
  easeInCubic: (t) => t * t * t,
  easeOutQuad: (t) => 1 - (1 - t) * (1 - t),
  easeInOutSine: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
  // gentle overshoot for the "tap" accent
  easeOutBack: (t) => { const c1 = 1.2, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); },
};

// Keyframe track: [{t, v, ease}] — ease applies to the segment ENDING at this key.
function sampleTrack(keys, t) {
  if (t <= keys[0].t) return keys[0].v;
  const last = keys[keys.length - 1];
  if (t >= last.t) return last.v;
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1], b = keys[i];
    if (t <= b.t) {
      const u = (t - a.t) / (b.t - a.t);
      const e = (Ease[b.ease] || Ease.easeInOutCubic)(u);
      return a.v + (b.v - a.v) * e;
    }
  }
  return last.v;
}

// ---------------------------------------------------------------------------
// Clip definitions. Offsets are in CHARACTER space, degrees:
//   pitch: + = nod down / swing limb forward (toward viewer)
//   yaw:   + = turn toward the VIEWER'S RIGHT (Ultron's left, +X)
//   roll:  + = tilt top toward viewer's right; for arms + = raise outward
// Each entry: bone -> { pitch|yaw|roll: [[t, deg, ease], ...] }
// ---------------------------------------------------------------------------
const K = (arr) => arr.map(([t, v, ease]) => ({ t, v, ease }));

export const CLIPS = {
  // Generic pointer tap on the hero (not on a deck): subtle right-arm acknowledgment + brief nod.
  Click: {
    duration: 0.9,
    tracks: {
      UpperArm_R: { pitch: K([[0, 0], [0.22, 3.0, 'easeOutCubic'], [0.42, 2.2, 'easeInOutSine'], [0.9, 0, 'easeInOutCubic']]) },
      Elbow_R:    { pitch: K([[0, 0], [0.18, 5.0, 'easeOutCubic'], [0.40, 3.5, 'easeInOutSine'], [0.9, 0, 'easeInOutCubic']]) },
      Wrist_R:    { pitch: K([[0, 0], [0.14, -4.0, 'easeOutQuad'], [0.26, 2.5, 'easeOutBack'], [0.45, 0, 'easeInOutSine'], [0.9, 0, 'linear']]) },
      Hand_R:     { pitch: K([[0, 0], [0.14, -3.0, 'easeOutQuad'], [0.26, 1.5, 'easeOutBack'], [0.45, 0, 'easeInOutSine'], [0.9, 0, 'linear']]) },
      Neck:       { pitch: K([[0, 0], [0.24, 1.4, 'easeOutCubic'], [0.40, 1.2, 'linear'], [0.85, 0, 'easeInOutCubic']]) },
      Head:       { pitch: K([[0, 0], [0.24, 3.2, 'easeOutCubic'], [0.40, 2.8, 'linear'], [0.85, 0, 'easeInOutCubic']]) },
    },
  },

  // Boardroom (left pane, lowered console): glances down-left and reaches forward with the right arm
  // (viewer's left) so the hand comes down onto the Boardroom pane; tap accent at ~0.82 s. Within clamps.
  Boardroom: {
    duration: 2.0,
    tracks: {
      Neck:       { yaw: K([[0, 0], [0.50, -4.5, 'easeInOutCubic'], [1.40, -4.5, 'linear'], [2.0, 0, 'easeInOutCubic']]),
                    pitch: K([[0, 0], [0.50, 3.5, 'easeInOutCubic'], [1.40, 3.5, 'linear'], [2.0, 0, 'easeInOutCubic']]) },
      Head:       { yaw: K([[0, 0], [0.50, -8.5, 'easeInOutCubic'], [1.40, -8.5, 'linear'], [2.0, 0, 'easeInOutCubic']]),
                    pitch: K([[0, 0], [0.50, 7.0, 'easeInOutCubic'], [0.82, 8.5, 'easeInOutSine'], [1.40, 7.0, 'easeInOutSine'], [2.0, 0, 'easeInOutCubic']]),
                    roll: K([[0, 0], [0.55, -2.0, 'easeInOutCubic'], [1.40, -2.0, 'linear'], [2.0, 0, 'easeInOutCubic']]) },
      Shoulder_R: { pitch: K([[0, 0], [0.62, 6.0, 'easeInOutCubic'], [1.40, 6.0, 'linear'], [2.0, 0, 'easeInOutCubic']]) },
      UpperArm_R: { pitch: K([[0, 0], [0.62, 14.0, 'easeInOutCubic'], [0.82, 12.5, 'easeInOutSine'], [1.02, 14.0, 'easeInOutSine'], [1.40, 14.0, 'linear'], [2.0, 0, 'easeInOutCubic']]) },
      Elbow_R:    { pitch: K([[0, 0], [0.66, 16.0, 'easeInOutCubic'], [0.82, 14.0, 'easeInOutSine'], [1.02, 16.0, 'easeInOutSine'], [1.40, 16.0, 'linear'], [2.0, 0, 'easeInOutCubic']]) },
      Wrist_R:    { roll: K([[0, 0], [0.70, -12.0, 'easeInOutCubic'], [1.40, -12.0, 'linear'], [2.0, 0, 'easeInOutCubic']]) },
      Hand_R:     { pitch: K([[0, 0], [0.72, -4.0, 'easeInOutCubic'], [0.82, -9.0, 'easeOutQuad'], [1.02, -4.0, 'easeInOutSine'], [1.40, -4.0, 'linear'], [2.0, 0, 'easeInOutCubic']]) },
    },
  },

  // Content Factory (center pane, lowered console): glances down and reaches inward with the right arm so
  // the hand comes down onto the center pane; tap accent at ~0.84 s. Left arm lifts slightly for balance.
  ContentFactory: {
    duration: 2.0,
    tracks: {
      Torso:      { pitch: K([[0, 0], [0.55, 2.0, 'easeInOutCubic'], [1.40, 2.0, 'linear'], [2.0, 0, 'easeInOutCubic']]) },
      Neck:       { pitch: K([[0, 0], [0.48, 3.2, 'easeInOutCubic'], [1.40, 3.2, 'linear'], [2.0, 0, 'easeInOutCubic']]) },
      Head:       { pitch: K([[0, 0], [0.48, 7.5, 'easeInOutCubic'], [0.84, 9.0, 'easeInOutSine'], [1.40, 7.5, 'easeInOutSine'], [2.0, 0, 'easeInOutCubic']]) },
      Shoulder_R: { pitch: K([[0, 0], [0.62, 6.0, 'easeInOutCubic'], [1.40, 6.0, 'linear'], [2.0, 0, 'easeInOutCubic']]),
                    roll: K([[0, 0], [0.62, -6.0, 'easeInOutCubic'], [1.40, -6.0, 'linear'], [2.0, 0, 'easeInOutCubic']]),
                    yaw: K([[0, 0], [0.62, 6.0, 'easeInOutCubic'], [1.40, 6.0, 'linear'], [2.0, 0, 'easeInOutCubic']]) },
      UpperArm_R: { pitch: K([[0, 0], [0.62, 14.0, 'easeInOutCubic'], [0.84, 12.5, 'easeInOutSine'], [1.04, 14.0, 'easeInOutSine'], [1.40, 14.0, 'linear'], [2.0, 0, 'easeInOutCubic']]),
                    roll: K([[0, 0], [0.62, -14.0, 'easeInOutCubic'], [1.40, -14.0, 'linear'], [2.0, 0, 'easeInOutCubic']]),
                    yaw: K([[0, 0], [0.62, 14.0, 'easeInOutCubic'], [1.40, 14.0, 'linear'], [2.0, 0, 'easeInOutCubic']]) },
      Elbow_R:    { pitch: K([[0, 0], [0.66, 16.0, 'easeInOutCubic'], [0.84, 14.0, 'easeInOutSine'], [1.04, 16.0, 'easeInOutSine'], [1.40, 16.0, 'linear'], [2.0, 0, 'easeInOutCubic']]) },
      Wrist_R:    { pitch: K([[0, 0], [0.70, -6.0, 'easeInOutCubic'], [0.84, -9.0, 'easeOutQuad'], [1.04, -6.0, 'easeInOutSine'], [1.40, -6.0, 'linear'], [2.0, 0, 'easeInOutCubic']]) },
      Shoulder_L: { pitch: K([[0, 0], [0.60, 1.5, 'easeInOutCubic'], [1.40, 1.5, 'linear'], [2.0, 0, 'easeInOutCubic']]) },
      UpperArm_L: { pitch: K([[0, 0], [0.60, 3.5, 'easeInOutCubic'], [1.40, 3.5, 'linear'], [2.0, 0, 'easeInOutCubic']]),
                    roll: K([[0, 0], [0.60, 3.0, 'easeInOutCubic'], [1.40, 3.0, 'linear'], [2.0, 0, 'easeInOutCubic']]) },
      Elbow_L:    { pitch: K([[0, 0], [0.64, 5.0, 'easeInOutCubic'], [1.40, 5.0, 'linear'], [2.0, 0, 'easeInOutCubic']]) },
    },
  },

  // Results (right pane, lowered console): glances down-right and reaches forward with the left arm
  // (viewer's right) so the hand comes down onto the Results pane; tap accent at ~0.82 s.
  Results: {
    duration: 2.0,
    tracks: {
      Neck:       { yaw: K([[0, 0], [0.50, 4.5, 'easeInOutCubic'], [1.40, 4.5, 'linear'], [2.0, 0, 'easeInOutCubic']]),
                    pitch: K([[0, 0], [0.50, 3.5, 'easeInOutCubic'], [1.40, 3.5, 'linear'], [2.0, 0, 'easeInOutCubic']]) },
      Head:       { yaw: K([[0, 0], [0.50, 8.5, 'easeInOutCubic'], [1.40, 8.5, 'linear'], [2.0, 0, 'easeInOutCubic']]),
                    pitch: K([[0, 0], [0.50, 7.0, 'easeInOutCubic'], [0.82, 8.5, 'easeInOutSine'], [1.40, 7.0, 'easeInOutSine'], [2.0, 0, 'easeInOutCubic']]),
                    roll: K([[0, 0], [0.55, 2.0, 'easeInOutCubic'], [1.40, 2.0, 'linear'], [2.0, 0, 'easeInOutCubic']]) },
      Shoulder_L: { pitch: K([[0, 0], [0.62, 6.0, 'easeInOutCubic'], [1.40, 6.0, 'linear'], [2.0, 0, 'easeInOutCubic']]) },
      UpperArm_L: { pitch: K([[0, 0], [0.62, 14.0, 'easeInOutCubic'], [0.82, 12.5, 'easeInOutSine'], [1.02, 14.0, 'easeInOutSine'], [1.40, 14.0, 'linear'], [2.0, 0, 'easeInOutCubic']]) },
      Elbow_L:    { pitch: K([[0, 0], [0.66, 16.0, 'easeInOutCubic'], [0.82, 14.0, 'easeInOutSine'], [1.02, 16.0, 'easeInOutSine'], [1.40, 16.0, 'linear'], [2.0, 0, 'easeInOutCubic']]) },
      Wrist_L:    { roll: K([[0, 0], [0.70, -12.0, 'easeInOutCubic'], [1.40, -12.0, 'linear'], [2.0, 0, 'easeInOutCubic']]) },
      Hand_L:     { pitch: K([[0, 0], [0.72, -4.0, 'easeInOutCubic'], [0.82, -9.0, 'easeOutQuad'], [1.02, -4.0, 'easeInOutSine'], [1.40, -4.0, 'linear'], [2.0, 0, 'easeInOutCubic']]) },
    },
  },
};

// ---------------------------------------------------------------------------
class Spring {
  constructor(omega, zeta) { this.x = 0; this.v = 0; this.omega = omega; this.zeta = zeta; }
  step(target, dt) {
    // semi-implicit Euler with substeps for stability
    const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      const a = -2 * this.zeta * this.omega * this.v - this.omega * this.omega * (this.x - target);
      this.v += a * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}

const AX = {
  pitch: new THREE.Vector3(1, 0, 0),
  yaw: new THREE.Vector3(0, 1, 0),
  // roll + = top toward viewer's right = negative rotation about +Z
  roll: new THREE.Vector3(0, 0, -1),
};
// For arms, roll + = raise outward. Left arm (+X side) outward = rotation about -Z; right arm outward = rotation about +Z.
const ARM_ROLL_SIGN = { L: -1, R: 1 };

export class UltronInteractiveController {
  constructor(root, opts = {}) {
    this.root = root;
    this.bones = {};
    this.rest = {};
    this.bind = this._bindBones(root);
    this.look = { x: 0, y: 0, inside: false, enabled: opts.lookEnabled !== false };
    this.sx = new Spring(CONFIG.look.omegaFollow, CONFIG.look.zetaFollow);
    this.sy = new Spring(CONFIG.look.omegaFollow, CONFIG.look.zetaFollow);
    this.time = 0;
    this.idleEnabled = opts.idleEnabled ?? CONFIG.idle.enabledByDefault;
    this.idleWeight = this.idleEnabled ? 1 : 0;
    this.reducedMotion = !!opts.reducedMotion;
    this.active = null;         // { name, t, clip }
    this.fadeOut = null;        // { offsets, t, dur } crossfade snapshot
    this.lastClickAt = -10;
    this.listeners = {};
    this.eyes = this._inspectEyes(root);
    this.surface = opts.surface || 'hero';
  }

  on(evt, fn) { (this.listeners[evt] ||= []).push(fn); }
  _emit(evt, data) { (this.listeners[evt] || []).forEach((f) => f(data)); }

  _bindBones(root) {
    const found = {};
    let rigNode = null;
    const skinned = [];
    root.traverse((o) => {
      if (o.name === RIG_NAME) rigNode = o;
      if (o.isBone && BONE_CONTRACT.includes(o.name)) found[o.name] = o;
      if (o.isSkinnedMesh) skinned.push(o);
    });
    const missing = BONE_CONTRACT.filter((n) => !found[n]);
    const duplicates = [];
    const counts = {};
    root.traverse((o) => { if (o.isBone) counts[o.name] = (counts[o.name] || 0) + 1; });
    for (const n of BONE_CONTRACT) if ((counts[n] || 0) > 1) duplicates.push(n);
    const wrongParent = [];
    for (const n of BONE_CONTRACT) {
      const b = found[n];
      if (b && (!b.parent || b.parent.name !== BONE_PARENT[n])) wrongParent.push(n + ' -> ' + (b.parent ? b.parent.name : 'none'));
    }
    const skinJoints = skinned.length ? skinned[0].skeleton.bones.map((b) => b.name) : [];
    const skinMatches = skinJoints.length === 14 && BONE_CONTRACT.every((n) => skinJoints.includes(n));
    let animations = 0, morphs = 0;
    root.traverse((o) => { if (o.morphTargetInfluences) morphs += o.morphTargetInfluences.length; });
    this.bones = found;
    for (const n of BONE_CONTRACT) if (found[n]) this.rest[n] = found[n].quaternion.clone();
    this.bind = {
      rigFound: !!rigNode,
      bound: BONE_CONTRACT.length - missing.length,
      total: BONE_CONTRACT.length,
      missing, duplicates, wrongParent,
      skinJoints, skinMatches,
      morphTargets: morphs,
      ok: !!rigNode && missing.length === 0 && duplicates.length === 0 && wrongParent.length === 0 && skinMatches,
    };
    return this.bind;
  }

  _inspectEyes(root) {
    const info = { material: null, emissive: null, emissiveIntensity: null, map: null, locked: false };
    root.traverse((o) => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (m && m.name === 'Head_Glass') {
          info.material = m.name;
          info.emissive = '#' + m.emissive.getHexString().toUpperCase();
          info.emissiveIntensity = m.emissiveIntensity;
          info.map = m.emissiveMap ? (m.emissiveMap.name || 'embedded') : null;
          // Always-on: never animate. Just record.
          info.locked = true;
          this._eyeMat = m;
          this._eyeIntensity0 = m.emissiveIntensity;
        }
      }
    });
    return info;
  }

  // ---- inputs -------------------------------------------------------------
  setPointer(nx, ny, inside = true) {
    const dz = CONFIG.look.deadzone;
    const f = (v) => (Math.abs(v) < dz ? 0 : (v - Math.sign(v) * dz) / (1 - dz));
    this.look.x = THREE.MathUtils.clamp(f(nx), -1, 1);
    this.look.y = THREE.MathUtils.clamp(f(ny), -1, 1);
    this.look.inside = inside;
  }
  pointerLeave() { this.look.inside = false; }
  setLookEnabled(v) { this.look.enabled = !!v; }
  setIdleEnabled(v) { this.idleEnabled = !!v; }
  setSurface(s) { this.surface = s; }

  triggerClick() {
    if (this.active && this.active.name !== 'Click') return false; // deck reactions win
    if (this.time - this.lastClickAt < CONFIG.click.cooldown) return false;
    this.lastClickAt = this.time;
    this._start('Click');
    return true;
  }

  triggerDeck(name) {
    if (!DECKS.includes(name)) throw new Error('Unknown deck ' + name);
    this._start(name);
    this._emit('deck', name);
    return true;
  }

  _start(name) {
    if (this.active) {
      this.fadeOut = { offsets: this._sampleClip(this.active.clip, this.active.t), t: 0, dur: CONFIG.deck.crossfadeSeconds };
    }
    this.active = { name, t: 0, clip: CLIPS[name] };
    this._emit('state', name);
  }

  _sampleClip(clip, t) {
    const out = {};
    for (const [bone, chans] of Object.entries(clip.tracks)) {
      out[bone] = {};
      for (const [ch, keys] of Object.entries(chans)) out[bone][ch] = sampleTrack(keys, t);
    }
    return out;
  }

  // ---- per-frame ----------------------------------------------------------
  update(dt) {
    dt = Math.min(Math.max(dt, 0), 0.5); // tolerate slow frames (software GL); springs sub-step internally
    this.time += dt;
    const offsets = {}; // bone -> {pitch, yaw, roll} degrees
    const add = (bone, ch, v) => { (offsets[bone] ||= { pitch: 0, yaw: 0, roll: 0 })[ch] += v; };

    // 1) Idle breathing + micro-sway (optional; PRD default is still)
    const idleTarget = this.idleEnabled && !this.reducedMotion ? 1 : 0;
    this.idleWeight += (idleTarget - this.idleWeight) * (1 - Math.exp(-dt / (CONFIG.idle.fadeSeconds / 3)));
    if (this.idleWeight > 0.001) {
      const I = CONFIG.idle, w = this.idleWeight;
      const breath = Math.sin(2 * Math.PI * I.breathHz * this.time);
      const sway = Math.sin(2 * Math.PI * I.armSwayHz * this.time);
      add('Torso', 'pitch', -I.torsoPitchDeg * breath * w * 0.5 - I.torsoPitchDeg * 0.5 * w); // rise on inhale
      add('Shoulder_L', 'roll', I.shoulderSwayDeg * breath * w);
      add('Shoulder_R', 'roll', I.shoulderSwayDeg * breath * w);
      add('UpperArm_L', 'roll', I.armSwayDeg * sway * w);
      add('UpperArm_R', 'roll', -I.armSwayDeg * sway * w * 0.9);
      add('Elbow_L', 'pitch', I.elbowSwayDeg * Math.sin(2 * Math.PI * I.armSwayHz * this.time + 0.8) * w);
      add('Elbow_R', 'pitch', I.elbowSwayDeg * Math.sin(2 * Math.PI * I.armSwayHz * this.time + 1.9) * w);
    }

    // 2) Cursor-tracking head + neck follow (suppressed while a deck reaction plays, blended)
    const L = CONFIG.look;
    const deckBusy = this.active && this.active.name !== 'Click';
    const lookOn = this.look.enabled && !this.reducedMotion && this.look.inside && !deckBusy;
    const tx = lookOn ? this.look.x : 0;
    const ty = lookOn ? this.look.y : 0;
    const returning = !lookOn;
    this.sx.omega = returning ? L.omegaReturn : L.omegaFollow;
    this.sy.omega = returning ? L.omegaReturn : L.omegaFollow;
    const lx = this.sx.step(tx, dt);
    const ly = this.sy.step(ty, dt);
    // pointer right (+x) -> turn toward viewer's right (+yaw); pointer up (+y) -> look up (-pitch)
    const yawTotal = lx * L.yawMaxDeg * this._surfaceLookScale();
    const pitchTotal = -ly * L.pitchMaxDeg * this._surfaceLookScale();
    add('Neck', 'yaw', yawTotal * L.neckShare);
    add('Head', 'yaw', yawTotal * L.headShare);
    add('Neck', 'pitch', pitchTotal * L.neckShare);
    add('Head', 'pitch', pitchTotal * L.headShare);

    // 3) Active clip (click gesture or deck reaction), including its own return-to-idle tail
    if (this.active) {
      this.active.t += dt;
      const cur = this._sampleClip(this.active.clip, this.active.t);
      let fade = null;
      if (this.fadeOut) {
        this.fadeOut.t += dt;
        const w = 1 - Ease.easeInOutCubic(Math.min(1, this.fadeOut.t / this.fadeOut.dur));
        fade = { offsets: this.fadeOut.offsets, w };
        if (w <= 0) this.fadeOut = null;
      }
      for (const [bone, chans] of Object.entries(cur)) for (const [ch, v] of Object.entries(chans)) add(bone, ch, v);
      if (fade) for (const [bone, chans] of Object.entries(fade.offsets)) for (const [ch, v] of Object.entries(chans)) add(bone, ch, v * fade.w);
      if (this.active.t >= this.active.clip.duration) {
        this.active = null;
        this.fadeOut = null;
        this._emit('state', 'Idle');
      }
    } else if (this.fadeOut) {
      this.fadeOut = null;
    }

    // 4) Clamp and apply in hierarchy order
    this._apply(offsets);
    this.currentOffsets = offsets;
    // Always-on eyes: guard against any accidental change.
    if (this._eyeMat && this._eyeMat.emissiveIntensity !== this._eyeIntensity0) this._eyeMat.emissiveIntensity = this._eyeIntensity0;
  }

  _surfaceLookScale() { return this.surface === 'herdr' ? 0.7 : 1.0; }

  _clampFor(bone, ch, v) {
    const L = CONFIG.look;
    if (bone === 'Head') {
      const c = ch === 'yaw' ? L.headYawClampDeg : ch === 'pitch' ? L.headPitchClampDeg : L.headRollClampDeg;
      return THREE.MathUtils.clamp(v, -c, c);
    }
    if (bone === 'Neck') {
      const c = ch === 'yaw' ? L.neckYawClampDeg : ch === 'pitch' ? L.neckPitchClampDeg : 3;
      return THREE.MathUtils.clamp(v, -c, c);
    }
    const key = bone.replace(/_[LR]$/, '');
    const c = CONFIG.clamps[key] ?? 10;
    return THREE.MathUtils.clamp(v, -c, c);
  }

  _apply(offsets) {
    const order = ['Root', 'Torso', 'Neck', 'Head', 'Shoulder_L', 'UpperArm_L', 'Elbow_L', 'Wrist_L', 'Hand_L',
      'Shoulder_R', 'UpperArm_R', 'Elbow_R', 'Wrist_R', 'Hand_R'];
    const pq = new THREE.Quaternion(), inv = new THREE.Quaternion(), D = new THREE.Quaternion();
    const q = new THREE.Quaternion();
    for (const name of order) {
      const bone = this.bones[name];
      if (!bone) continue;
      const o = offsets[name] || { pitch: 0, yaw: 0, roll: 0 };
      // Rig check (Dec 22): on this rig a +rotation about world X swings the hanging arms BACKWARD (-Z),
      // and the authored arm roll came out inward. Character-space convention for arms:
      // pitch + = swing forward toward viewer, roll + = raise outward. So arm pitch/roll are negated here.
      const isArm = /^(Shoulder|UpperArm|Elbow|Wrist|Hand)_[LR]$/.test(name);
      const armSign = isArm ? -1 : 1;
      const pitch = this._clampFor(name, 'pitch', o.pitch) * armSign;
      const yaw = this._clampFor(name, 'yaw', o.yaw);
      let roll = this._clampFor(name, 'roll', o.roll) * armSign;
      // Build character-space delta D = yaw * pitch * roll
      D.identity();
      q.setFromAxisAngle(AX.yaw, yaw * DEG); D.multiply(q);
      q.setFromAxisAngle(AX.pitch, pitch * DEG); D.multiply(q);
      let rollSign = -1; // default AX.roll already negated
      const m = name.match(/_([LR])$/);
      if (m && /Shoulder|UpperArm|Elbow|Wrist|Hand/.test(name)) rollSign = ARM_ROLL_SIGN[m[1]] * -1;
      q.setFromAxisAngle(AX.roll, roll * rollSign * DEG); D.multiply(q);
      // local offset = P^-1 * D * P, where P = parent world rotation (parents already updated)
      bone.parent.updateWorldMatrix(true, false);
      bone.parent.getWorldQuaternion(pq);
      inv.copy(pq).invert();
      const local = inv.multiply(D).multiply(pq);
      bone.quaternion.copy(local).multiply(this.rest[name]);
      bone.updateWorldMatrix(false, false);
    }
  }

  getState() {
    return {
      state: this.active ? this.active.name : 'Idle',
      clipTime: this.active ? +this.active.t.toFixed(3) : 0,
      look: { x: +this.sx.x.toFixed(3), y: +this.sy.x.toFixed(3), inside: this.look.inside, enabled: this.look.enabled },
      idleEnabled: this.idleEnabled,
      idleWeight: +this.idleWeight.toFixed(3),
      surface: this.surface,
    };
  }

  boneAnglesDeg() {
    const out = {};
    for (const n of BONE_CONTRACT) {
      const b = this.bones[n];
      if (!b) continue;
      out[n] = +(THREE.MathUtils.radToDeg(this.rest[n].angleTo(b.quaternion))).toFixed(2);
    }
    return out;
  }
}
