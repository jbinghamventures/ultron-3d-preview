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
// Console panes, left to right: Your AI CEO, AutoPilot, Replace & Scale (3-pane smoked-glass console).
// Internal deck ids (Boardroom / ContentFactory / Results) are the GLB node slots and stay unchanged.
export const DECKS = Object.freeze(['Boardroom', 'ContentFactory', 'Results']);
export const DECK_LABELS = Object.freeze({ Boardroom: 'Your AI CEO', ContentFactory: 'AutoPilot', Results: 'Replace & Scale' });
export const LED_EYE_COLOR = '#EEF6FF';
export const LED_EYE_COUNT = 28;

const DEG = Math.PI / 180;

// ---------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------
export const CONFIG = {
  look: {
    // Total yaw/pitch at pointer edge (normalized pointer +-1), degrees.
    yawMaxDeg: 26, pitchMaxDeg: 18,
    neckShare: 0.35, headShare: 0.65,
    // Soft limits per bone (degrees), applied after all layers are summed.
    neckYawClampDeg: 10, neckPitchClampDeg: 7,
    headYawClampDeg: 18, headPitchClampDeg: 13,
    headRollClampDeg: 4,
    // Critically damped springs (rad/s). The head leads, the neck trails it, the torso follows last.
    omegaFollow: 11.0, omegaGlance: 13.0, omegaReturn: 5.0,
    omegaNeck: 9.0, omegaTorso: 3.2,
    targetSmoothing: 0.035,     // seconds; removes pointer-event quantization and the hard kick on fast flicks
    headRollPerYaw: 0.09,       // slight natural tilt into a turn
    torsoYawDeg: 1.5,
    deadzone: 0.02,
  },
  idle: {
    enabledByDefault: true,
    breathHz: 0.21,             // ~12-13 breaths/min, drifting by +-rateVar
    rateVar: 0.14, depthVar: 0.22,
    // One breath cycle: inhale, short top pause, longer exhale, rest.
    inhale: 0.38, top: 0.05, exhale: 0.45,
    torsoPitchDeg: 0.95,        // chest opens on inhale
    torsoRise: 0.0022,          // world units (model is 1 unit tall)
    shoulderRise: 0.0034, shoulderRollDeg: 0.75,
    neckPitchDeg: 0.35, headPitchDeg: 0.55, // head counter-rotates to stay level, slightly late
    armRollDeg: 0.45, elbowPitchDeg: 0.7,
    // Phase lag per body part (fraction of a cycle). Left / right differ on purpose.
    lagShoulderL: 0.035, lagShoulderR: 0.055, lagNeck: 0.07, lagHead: 0.12, lagArmL: 0.13, lagArmR: 0.165,
    swayRollDeg: 0.28, swayYawDeg: 0.35, armDriftDeg: 0.4,
    headDriftYawDeg: 0.9, headDriftPitchDeg: 0.6, headDriftRollDeg: 0.5,
    fingerDrift: 0.05,
    fadeSeconds: 0.6,
    // Small glances while nobody is pointing at the stage.
    glanceMin: 3.2, glanceMax: 7.5, glanceYaw: 0.26, glancePitch: 0.13,
  },
  click: { cooldown: 0.25 },
  deck: { blendOmega: 16 },     // rad/s, inertial blend out of an interrupted gesture
  armTrack: {
    enabled: true,
    omegaFollow: 7.5, omegaReturn: 4.5,
    omegaWeight: 5.0,
    omegaReady: 8,
    omegaSuppress: 17, omegaResume: 5,
    idleSeconds: 3.0,          // cursor still for this long: ease back to rest
    handoff: 0.18,             // crossfade band around center between right and left arm
    hoverAim: { Boardroom: [-0.62, -0.62], ContentFactory: [-0.05, -0.62], Results: [0.62, -0.62] },
    // Lifted, pointing pose (degrees, character space)
    shoulderRoll: 5, liftRoll: 12, liftRollUp: 4, lowerRollDown: 3,
    aimRoll: 5, aimYaw: 6,
    reachPitch: 9, reachPitchDown: 4,
    elbowLift: 15, elbowUp: 3, elbowDown: 3,
    wristRoll: -8,
  },
  clamps: {
    // Generic safety clamps for the arm chain (degrees, per axis offset).
    Shoulder: 14, UpperArm: 40, Elbow: 60, Wrist: 45, Hand: 40, Torso: 5, Root: 2,
  },
};

// ---------------------------------------------------------------------------
// Channels: every animated value lives in one flat Float64Array, so a frame allocates nothing.
//   index = bone * 3 + (0 pitch | 1 yaw | 2 roll), then the 4 staged hand-morph weights.
// Offsets are CHARACTER space degrees:
//   pitch: + = nod down / swing limb forward (toward viewer)
//   yaw:   + = turn toward the VIEWER'S RIGHT (Ultron's left, +X)
//   roll:  + = tilt top toward viewer's right; for arms + = raise outward
// ---------------------------------------------------------------------------
const PITCH = 0, YAW = 1, ROLL = 2;
const CH = { pitch: PITCH, yaw: YAW, roll: ROLL };
const B = Object.fromEntries(BONE_CONTRACT.map((n, i) => [n, i * 3]));
const N_BONES = BONE_CONTRACT.length;
const LEAD_L = N_BONES * 3, LEAD_R = LEAD_L + 1, FOLLOW_L = LEAD_L + 2, FOLLOW_R = LEAD_L + 3;
const N_CH = LEAD_L + 4;
const PARENT_INDEX = BONE_CONTRACT.map((n) => BONE_CONTRACT.indexOf(BONE_PARENT[n])); // -1 = rig node
const SIDE = BONE_CONTRACT.map((n) => (n.endsWith('_L') ? 'L' : n.endsWith('_R') ? 'R' : ''));

// Keys [[t, v], ...] -> monotone cubic (PCHIP) segments. Velocity is continuous through every key and never
// overshoots a key, so gestures have no stop-start "keyframe" feel; equal neighbours still give a true hold.
function compileKeys(index, keys) {
  const n = keys.length, t = new Float64Array(n), v = new Float64Array(n), m = new Float64Array(n);
  for (let i = 0; i < n; i++) { t[i] = keys[i][0]; v[i] = keys[i][1]; }
  for (let i = 1; i < n - 1; i++) {
    const h0 = t[i] - t[i - 1], h1 = t[i + 1] - t[i];
    const d0 = (v[i] - v[i - 1]) / h0, d1 = (v[i + 1] - v[i]) / h1;
    if (d0 * d1 > 0) { const w0 = 2 * h1 + h0, w1 = h1 + 2 * h0; m[i] = (w0 + w1) / (w0 / d0 + w1 / d1); }
  }
  return { index, t, v, m };
}
function sampleKeys(k, x) {
  const { t, v, m } = k, last = t.length - 1;
  if (x <= t[0]) return v[0];
  if (x >= t[last]) return v[last];
  let i = 1; while (x > t[i]) i++;
  const h = t[i] - t[i - 1], u = (x - t[i - 1]) / h, u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * v[i - 1] + (u3 - 2 * u2 + u) * h * m[i - 1] + (3 * u2 - 2 * u3) * v[i] + (u3 - u2) * h * m[i];
}
function makeClip({ duration, tracks, morphs, ...meta }) {
  const keys = [];
  for (const [bone, chans] of Object.entries(tracks)) for (const [ch, k] of Object.entries(chans)) keys.push(compileKeys(B[bone] + CH[ch], k));
  for (const [i, k] of morphs) keys.push(compileKeys(i, k));
  return { duration, keys, ...meta };
}

// ---- Human-like pane press ----------------------------------------------------------------------
// Joint poses were solved against the real hand mesh and the tilted console so the fingertip lands on the glass:
//   via    lifting over the console's back edge      hover  poised just above the pane, wrist cocked
//   touch  fingertip meets the glass (impact)         push   follows the pane down as it dips
//   lift   soft lift-off, wrist trailing, and `back` clears the console edge again
// Each row: [Shoulder pitch,yaw,roll, UpperArm p,y,r, Elbow p,y,r, Wrist p,y,r, Hand p,y,r] for the RIGHT arm.
const POSE_SIDE = {
  via:   [-0.9, 0.1, -1.3,  -7.7, -12.5, -0.3,  52.4, 3.7, -3.4,  14.9, 0.5, -16.2,  3.7, -5.7, -1],
  hover: [-1, 0.8, -5.6,  21.7, -8.2, -3.2,  14.8, 0.5, -4.5,  8.3, -2.3, -21.2,  0.9, -8.9, -0.6],
  touch: [-0.3, 1.3, -8.2,  32.3, -7.3, -3.3,  -4.4, -3.4, -4,  5.6, -5.7, -19.2,  4, -9.5, 0.4],
  push:  [0, 1.6, -10.4,  31.5, -9.1, -2.5,  -5.4, -5.4, -4,  10.1, -7.2, -19.9,  11.3, -9.8, 0.8],
  lift:  [-0.4, 0.7, -5.1,  21.7, -9.1, -2.9,  21.7, 2, -4.6,  -0.4, -1.5, -21.9,  -4.8, -8.7, -0.9],
  back:  [-2, 0.2, -0.9,  -8.8, -13.5, -1.3,  57.9, 2.1, -3.4,  18.1, 1.5, -16.8,  3.2, -5.6, -1.2],
};
const POSE_CENTER = {
  via:   [1.4, 0.3, -4.8,  -12.1, -2.6, -8.2,  50.6, -10.5, -8.9,  23.1, 13.8, -26.6,  -0.3, 0.4, -1.2],
  hover: [2.4, 1.5, -10.1,  18.6, -1.1, -12.9,  9, -17.3, -12,  10.7, 16, -34,  -2.7, 0.1, 0.3],
  touch: [1.8, 2.2, -13.2,  29.6, 1, -12.7,  -8.3, -17.6, -11.7,  -1.2, 9.9, -29.5,  -2.6, -0.8, 1.9],
  push:  [2, 2.3, -13.3,  27.3, 0.6, -14.2,  -9.8, -20.5, -11.9,  1.6, 2.7, -29.5,  4.8, -2.6, 1.9],
  lift:  [1.3, 1.3, -9.5,  18.1, -0.8, -14.6,  18.6, -17, -12,  1.2, 16.6, -34,  -8.4, 0.2, 0],
  back:  [1, 0.3, -5.5,  -13, -3, -10.8,  54.4, -9.3, -9.2,  26.1, 12.3, -26,  -1.1, 0.1, -1.2],
};
const ARM_BONES = ['Shoulder', 'UpperArm', 'Elbow', 'Wrist', 'Hand'];
// Motion flows from the shoulder out to the fingers: each joint starts and settles a little after its parent.
const ARM_LAG = [-0.02, -0.012, 0, 0.018, 0.03];
const PRESS = { via: 0.16, hover: 0.29, touch: 0.37, push: 0.415, hold: 0.475, lift: 0.65, back: 0.87, tuck: 1.02, end: 1.30 };

// Hovering a pane: the hand waits, poised above the console's edge, one short reach away from that pane.
const READY = [
  { deck: 'Boardroom', base: B.Shoulder_R, yaw: 1, pose: POSE_SIDE.back, lead: LEAD_R, follow: FOLLOW_R },
  { deck: 'ContentFactory', base: B.Shoulder_R, yaw: 1, pose: POSE_CENTER.back, lead: LEAD_R, follow: FOLLOW_R },
  { deck: 'Results', base: B.Shoulder_L, yaw: -1, pose: POSE_SIDE.back, lead: LEAD_L, follow: FOLLOW_L },
];

function pressClip(side, pose, extra = {}) {
  const P = PRESS, tracks = { ...extra };
  ARM_BONES.forEach((bone, b) => {
    const chans = {}, lag = ARM_LAG[b];
    for (const [ch, c] of Object.entries(CH)) {
      const j = b * 3 + c, s = side === 'L' && ch === 'yaw' ? -1 : 1; // mirror the solved right arm
      if (!['via', 'hover', 'touch', 'push', 'lift', 'back'].some((k) => pose[k][j])) continue;
      chans[ch] = [[0, 0], [P.via + lag, s * pose.via[j]], [P.hover + lag, s * pose.hover[j]], [P.touch, s * pose.touch[j]],
        [P.push, s * pose.push[j]], [P.hold, s * pose.push[j]], [P.lift + lag, s * pose.lift[j]],
        [P.back + lag, s * pose.back[j]], [P.end + lag, 0]];
      // On the way down the elbow stays tucked back and the wrist relaxes early, so the fingers clear the console edge.
      if (ch === 'pitch' && bone === 'UpperArm') chans[ch].splice(-1, 0, [P.tuck, pose.back[j] - 9]);
      if (ch === 'pitch' && bone === 'Wrist') chans[ch].splice(-1, 0, [P.tuck, pose.back[j] * 0.1]);
    }
    tracks[bone + '_' + side] = chans;
  });
  // A small nod into the press; where the head points is handled by the gaze layer.
  tracks.Neck = { pitch: [[0, 0], [0.37, 0.8], [0.49, 0.8], [1.05, 0]] };
  tracks.Head = { pitch: [[0, 0], [0.22, 0.4], [0.40, 2.2], [0.50, 2.0], [1.1, 0]] };
  return makeClip({
    duration: P.end + 0.04, impactAt: P.touch, resumeAt: P.lift - 0.06, glanceUntil: 0.68, deck: true, arm: side, tracks,
    morphs: [
      // Index + thumb shape the tap first; middle / ring / pinky curl ~75 ms behind and relax first.
      [side === 'L' ? LEAD_L : LEAD_R, [[0, 0], [0.26, 0.55], [P.touch, 0.94], [P.push, 1], [P.hold, 1], [0.74, 0.34], [1.2, 0]]],
      [side === 'L' ? FOLLOW_L : FOLLOW_R, [[0, 0], [0.11, 0], [0.335, 0.6], [P.push + 0.03, 1], [P.hold, 1], [0.66, 0.42], [1.08, 0]]],
    ],
  });
}

export const CLIPS = {
  // Generic pointer tap on the hero (not on a pane): right-hand acknowledgment and a brief nod.
  Click: makeClip({
    duration: 1.1,
    tracks: {
      UpperArm_R: { pitch: [[0, 0], [0.24, 3.0], [0.42, 2.4], [1.02, 0]] },
      Elbow_R: { pitch: [[0, 0], [0.22, 5.4], [0.42, 3.8], [1.05, 0]] },
      Wrist_R: { pitch: [[0, 0], [0.18, -4.2], [0.33, 2.4], [0.55, 0.6], [1.08, 0]] },
      Hand_R: { pitch: [[0, 0], [0.20, -3.2], [0.35, 1.6], [0.58, 0.4], [1.1, 0]] },
      Neck: { pitch: [[0, 0], [0.28, 1.4], [0.42, 1.2], [1.0, 0]] },
      Head: { pitch: [[0, 0], [0.30, 3.2], [0.44, 2.7], [1.05, 0]], roll: [[0, 0], [0.34, 0.8], [1.05, 0]] },
    },
    morphs: [
      [LEAD_R, [[0, 0], [0.15, 0.45], [0.31, 1], [0.42, 1], [0.95, 0]]],
      [FOLLOW_R, [[0, 0], [0.075, 0], [0.36, 1], [0.44, 1], [0.70, 0.35], [1.02, 0]]],
    ],
  }),
  Boardroom: pressClip('R', POSE_SIDE),
  ContentFactory: pressClip('R', POSE_CENTER, {
    Torso: { yaw: [[0, 0], [0.29, 2.1], [0.37, 2.4], [0.475, 2.4], [1.2, 0]], pitch: [[0, 0], [0.29, 1.3], [0.37, 1.5], [0.475, 1.5], [1.2, 0]] },
  }),
  Results: pressClip('L', POSE_SIDE),
};

// ---------------------------------------------------------------------------
// Critically damped spring, exact solution: stable and identical at any frame rate.
class Spring {
  constructor(omega) { this.x = 0; this.v = 0; this.omega = omega; }
  step(target, dt) {
    const w = this.omega, d = this.x - target, c = this.v + w * d, e = Math.exp(-w * dt);
    this.x = target + (d + c * dt) * e;
    this.v = (this.v - w * c * dt) * e;
    return this.x;
  }
}
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
// Linear up to 80% of the limit, then eases into it: no hard stop when look, nod and idle add up.
function softLimit(v, c) {
  const a = Math.abs(v), k = 0.8 * c;
  return a <= k ? v : Math.sign(v) * (k + (c - k) * Math.tanh((a - k) / (c - k)));
}
// Smooth aperiodic drift in about [-1, 1] (incommensurate sines), so sway never visibly loops.
const drift = (t, s) => (Math.sin(t * 0.37 + s) + 0.6 * Math.sin(t * 0.83 + s * 2.1) + 0.3 * Math.sin(t * 1.51 + s * 3.7)) / 1.9;

const AX_X = new THREE.Vector3(1, 0, 0), AX_Y = new THREE.Vector3(0, 1, 0), AX_Z = new THREE.Vector3(0, 0, 1);
const _D = new THREE.Quaternion(), _q = new THREE.Quaternion(), _inv = new THREE.Quaternion(), _rigQ = new THREE.Quaternion();

export class UltronInteractiveController {
  constructor(root, opts = {}) {
    this.root = root;
    this.bones = {};
    this.rest = {};
    this.bind = this._bindBones(root);
    this.look = { x: 0, y: 0, inside: false, enabled: opts.lookEnabled !== false };
    const L = CONFIG.look, A = CONFIG.armTrack;
    this.gaze = { tx: 0, ty: 0 };                 // smoothed target
    this.sx = new Spring(L.omegaFollow); this.sy = new Spring(L.omegaFollow);
    this.nx = new Spring(L.omegaNeck); this.ny = new Spring(L.omegaNeck);
    this.torsoYaw = new Spring(L.omegaTorso);
    this.time = 0;
    this.idleEnabled = opts.idleEnabled ?? CONFIG.idle.enabledByDefault;
    this.idleWeight = this.idleEnabled ? 1 : 0;
    this.reducedMotion = !!opts.reducedMotion;
    this.breathPhase = 0; this.breathDepth = 1; this.breathPrevDepth = 1;
    this.glance = { x: 0, y: 0, next: 2.5 };
    this.active = null;                            // { name, t, clip, impacted }
    // Clip layer: current value, previous value (for velocity) and the inertial residue of an interrupted gesture.
    this.clipNow = new Float64Array(N_CH); this.clipPrev = new Float64Array(N_CH);
    this.inP = new Float64Array(N_CH); this.inV = new Float64Array(N_CH);
    this.inT = -1; this.lastDt = 1 / 60;
    this.offsets = new Float64Array(N_CH);
    this.lastClickAt = -10;
    this.listeners = {};
    this.eyes = this._inspectEyes(root);
    this.surface = opts.surface || 'hero';
    this.arm = {
      px: new Spring(A.omegaFollow), py: new Spring(A.omegaFollow),
      wR: new Spring(A.omegaWeight), wL: new Spring(A.omegaWeight),
      free: new Spring(A.omegaResume),             // 1 = tracking owns the arms, 0 = a press owns them
      ready: READY.map(() => new Spring(A.omegaReady)),
      hover: null, lastMove: -10, lx: 0, ly: 0,
    };
    this.arm.free.x = 1;
  }

  // Hovered pane (or null). While hovering a pane the tracking arm aims at that pane.
  setHoverDeck(d) { this.arm.hover = DECKS.includes(d) ? d : null; }

  on(evt, fn) { (this.listeners[evt] ||= []).push(fn); }
  _emit(evt, data) { const l = this.listeners[evt]; if (l) for (let i = 0; i < l.length; i++) l[i](data); }

  _bindBones(root) {
    const found = {}, counts = {}, skinned = [];
    let rigNode = null, morphs = 0;
    root.updateWorldMatrix(true, true);
    root.traverse((o) => {
      if (o.name === RIG_NAME) rigNode = o;
      if (o.isBone) { counts[o.name] = (counts[o.name] || 0) + 1; if (BONE_CONTRACT.includes(o.name)) found[o.name] = o; }
      if (o.isSkinnedMesh) skinned.push(o);
      if (o.morphTargetInfluences) morphs += o.morphTargetInfluences.length;
    });
    const missing = BONE_CONTRACT.filter((n) => !found[n]);
    const duplicates = BONE_CONTRACT.filter((n) => counts[n] > 1);
    const wrongParent = [];
    for (const n of BONE_CONTRACT) {
      const b = found[n];
      if (b && (!b.parent || b.parent.name !== BONE_PARENT[n])) wrongParent.push(n + ' -> ' + (b.parent ? b.parent.name : 'none'));
    }
    const skinJoints = skinned.length ? skinned[0].skeleton.bones.map((b) => b.name) : [];
    const skinMatches = skinJoints.length === N_BONES && BONE_CONTRACT.every((n) => skinJoints.includes(n));
    this.bones = found;
    this.boneList = BONE_CONTRACT.map((n) => found[n] || null);
    this.restQ = this.boneList.map((b) => (b ? b.quaternion.clone() : new THREE.Quaternion()));
    this.restP = this.boneList.map((b) => (b ? b.position.clone() : new THREE.Vector3()));
    this.worldQ = this.boneList.map(() => new THREE.Quaternion());
    // World "up" expressed in each bone's parent frame (rest pose), for the small breathing lift.
    this.upLocal = this.boneList.map((b) => (b && b.parent
      ? new THREE.Vector3(0, 1, 0).applyMatrix3(new THREE.Matrix3().setFromMatrix4(b.parent.matrixWorld).invert()) : new THREE.Vector3()));
    this.limit = BONE_CONTRACT.map((n) => CONFIG.clamps[n.replace(/_[LR]$/, '')] ?? 10);
    BONE_CONTRACT.forEach((n, i) => { if (found[n]) this.rest[n] = this.restQ[i]; });
    this.bind = {
      rigFound: !!rigNode,
      bound: N_BONES - missing.length,
      total: N_BONES,
      missing, duplicates, wrongParent,
      skinJoints, skinMatches,
      morphTargets: morphs,
      ok: !!rigNode && missing.length === 0 && duplicates.length === 0 && wrongParent.length === 0 && skinMatches,
    };
    this._bindHandMorphs(root);
    return this.bind;
  }

  // Staged hand click morphs: HandLead_L/R (index + thumb lead into the tap shape) and HandFollow_L/R
  // (middle/ring/pinky curl, driven ~75 ms behind). lead=1 & follow=1 is the closed-hand contact pose.
  // Falls back to the older single HandClose_L/R targets if an older web GLB is loaded.
  _bindHandMorphs(root) {
    this.handMorphs = []; // { inf, ch } or, for old GLBs, { inf, closeL, closeR }
    let names = [], meshes = 0;
    root.traverse((o) => {
      const d = o.isMesh && o.morphTargetDictionary, inf = o.morphTargetInfluences;
      if (!d || !inf) return;
      const staged = [d.HandLead_L, d.HandLead_R, d.HandFollow_L, d.HandFollow_R];
      const isStaged = staged.some((i) => i !== undefined);
      if (!isStaged && d.HandClose_L === undefined && d.HandClose_R === undefined) return;
      this.handMorphs.push({ inf, isStaged, staged, L: d.HandClose_L, R: d.HandClose_R });
      if (!meshes++) names = Object.keys(d);
    });
    this.hand = new Float64Array(4); // leadL, leadR, followL, followR
    this.bind.handMorphMeshes = meshes;
    this.bind.handMorphNames = names;
  }

  _applyHands(o) {
    const h = this.hand;
    for (let i = 0; i < 4; i++) h[i] = clamp(o[LEAD_L + i], 0, 1);
    for (let k = 0; k < this.handMorphs.length; k++) {
      const m = this.handMorphs[k];
      if (m.isStaged) { for (let i = 0; i < 4; i++) if (m.staged[i] !== undefined) m.inf[m.staged[i]] = h[i]; }
      else { if (m.L !== undefined) m.inf[m.L] = Math.max(h[0], h[2]); if (m.R !== undefined) m.inf[m.R] = Math.max(h[1], h[3]); }
    }
  }

  handCloseState() {
    const h = this.hand, r = (v) => +v.toFixed(3);
    return { L: r(Math.max(h[0], h[2])), R: r(Math.max(h[1], h[3])), lead: { L: r(h[0]), R: r(h[1]) }, follow: { L: r(h[2]), R: r(h[3]) },
      meshes: this.handMorphs.length, names: this.bind.handMorphNames };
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
    this.look.x = clamp(Math.abs(nx) < dz ? 0 : (nx - Math.sign(nx) * dz) / (1 - dz), -1, 1);
    this.look.y = clamp(Math.abs(ny) < dz ? 0 : (ny - Math.sign(ny) * dz) / (1 - dz), -1, 1);
    this.look.inside = inside;
    if (Math.abs(nx - (this._pnx ?? 9)) > 0.002 || Math.abs(ny - (this._pny ?? 9)) > 0.002) this.arm.lastMove = this.time;
    this._pnx = nx; this._pny = ny;
  }
  pointerLeave() { this.look.inside = false; this.arm.hover = null; }
  setLookEnabled(v) { this.look.enabled = !!v; }
  setIdleEnabled(v) { this.idleEnabled = !!v; }
  setReducedMotion(v) { this.reducedMotion = !!v; }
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
    const a = this.active;
    if (a && a.clip.impactAt != null && !a.impacted) { a.impacted = true; this._emit('impact', a.name); }
    // Inertial handover: carry the pose AND its velocity out of whatever was playing, then decay it.
    if (a || this.inT >= 0) {
      for (let i = 0; i < N_CH; i++) { this.inP[i] = this.clipNow[i]; this.inV[i] = (this.clipNow[i] - this.clipPrev[i]) / this.lastDt; }
      this.inT = 0;
    }
    this.active = { name, t: 0, clip: CLIPS[name], impacted: false };
    this._emit('state', name);
  }

  // ---- per-frame (allocation-free) -----------------------------------------
  update(dt) {
    dt = clamp(dt, 0, 0.5); // the springs are exact, so slow frames stay stable
    if (dt === 0) return;
    this.time += dt;
    const o = this.offsets; o.fill(0);
    const deck = this.active !== null && this.active.clip.deck === true;
    const A = CONFIG.armTrack, free = this.arm.free;
    const handBack = !deck || this.active.t > this.active.clip.resumeAt; // tracking resumes during the soft release
    free.omega = handBack ? A.omegaResume : A.omegaSuppress;
    free.step(handBack ? 1 : 0, dt);

    this._idle(o, dt);
    this._gaze(o, dt, deck);
    this._armTrack(o, dt);
    this._clip(o, dt);

    this._applyHands(o);
    this._apply(o);
    // Always-on eyes: guard against any accidental change.
    if (this._eyeMat && this._eyeMat.emissiveIntensity !== this._eyeIntensity0) this._eyeMat.emissiveIntensity = this._eyeIntensity0;
  }

  // 0 (empty) .. 1 (full) at `lag` cycles behind the chest.
  _breath(lag) {
    const I = CONFIG.idle;
    let p = this.breathPhase - lag, depth = this.breathDepth;
    if (p < 0) { p += 1; depth = this.breathPrevDepth; }
    let v;
    if (p < I.inhale) v = 0.5 - 0.5 * Math.cos(Math.PI * p / I.inhale);
    else if ((p -= I.inhale) < I.top) v = 1;
    else if ((p -= I.top) < I.exhale) v = 0.5 + 0.5 * Math.cos(Math.PI * Math.pow(p / I.exhale, 0.85)); // quicker let-go, long tail
    else v = 0;
    return v * depth;
  }

  // 1) Idle: breathing plus slow, aperiodic weight shift.
  _idle(o, dt) {
    const I = CONFIG.idle, t = this.time;
    this.idleWeight += ((this.idleEnabled && !this.reducedMotion ? 1 : 0) - this.idleWeight) * (1 - Math.exp(-dt / (I.fadeSeconds / 3)));
    const w = this.idleWeight;
    this.lift = this.liftL = this.liftR = 0;
    if (w < 0.001) return;
    this.breathPhase += dt * I.breathHz * (1 + I.rateVar * drift(t * 0.6, 4.2));
    if (this.breathPhase >= 1) { // new breath: a slightly different depth, chosen while the chest is at rest
      this.breathPhase -= 1; this.breathPrevDepth = this.breathDepth;
      this.breathDepth = 1 - I.depthVar * Math.random();
    }
    const still = 0.25 + 0.75 * this.arm.free.x; // calmer body while the hand is aiming at a pane
    const c = this._breath(0) * w, sL = this._breath(I.lagShoulderL) * w, sR = this._breath(I.lagShoulderR) * w;
    const aL = this._breath(I.lagArmL) * w, aR = this._breath(I.lagArmR) * w;
    o[B.Torso + PITCH] -= I.torsoPitchDeg * c * still;
    o[B.Torso + ROLL] += I.swayRollDeg * drift(t, 0.7) * w * still;
    o[B.Torso + YAW] += I.swayYawDeg * drift(t * 0.8, 2.9) * w * still;
    this.lift = I.torsoRise * c * still; this.liftL = I.shoulderRise * sL * still; this.liftR = I.shoulderRise * 0.93 * sR * still;
    o[B.Shoulder_L + ROLL] += I.shoulderRollDeg * sL * still;
    o[B.Shoulder_R + ROLL] += I.shoulderRollDeg * 0.9 * sR * still;
    o[B.UpperArm_L + ROLL] += (I.armRollDeg * aL + I.armDriftDeg * drift(t, 5.1)) * still * w;
    o[B.UpperArm_R + ROLL] += (I.armRollDeg * aR + I.armDriftDeg * drift(t, 8.3)) * still * w;
    o[B.Elbow_L + PITCH] += (I.elbowPitchDeg * aL + I.armDriftDeg * drift(t, 6.6)) * still * w;
    o[B.Elbow_R + PITCH] += (I.elbowPitchDeg * aR + I.armDriftDeg * drift(t, 9.7)) * still * w;
    o[B.Neck + PITCH] += I.neckPitchDeg * this._breath(I.lagNeck) * w;
    o[B.Head + PITCH] += (I.headPitchDeg * this._breath(I.lagHead) + I.headDriftPitchDeg * drift(t * 1.1, 1.3)) * w;
    o[B.Head + YAW] += I.headDriftYawDeg * drift(t * 0.9, 3.4) * w;
    o[B.Head + ROLL] += I.headDriftRollDeg * drift(t * 0.7, 7.9) * w;
    o[LEAD_L] += I.fingerDrift * (0.5 + 0.5 * drift(t * 1.3, 1.9)) * w;
    o[LEAD_R] += I.fingerDrift * (0.5 + 0.5 * drift(t * 1.3, 4.8)) * w;
    o[FOLLOW_L] += I.fingerDrift * (0.5 + 0.5 * drift(t * 1.1, 6.2)) * w;
    o[FOLLOW_R] += I.fingerDrift * (0.5 + 0.5 * drift(t * 1.1, 0.4)) * w;
  }

  // 2) One gaze target drives the whole head: pressed pane > cursor > small idle glances.
  _gaze(o, dt, deck) {
    const L = CONFIG.look, I = CONFIG.idle, g = this.glance;
    let tx = 0, ty = 0, omega = L.omegaReturn;
    if (this.reducedMotion || !this.look.enabled) { /* centered */ }
    else if (deck && this.active.t < this.active.clip.glanceUntil) {
      const aim = CONFIG.armTrack.hoverAim[this.active.name]; tx = aim[0]; ty = aim[1]; omega = L.omegaGlance;
    } else if (this.look.inside) { tx = this.look.x; ty = this.look.y; omega = L.omegaFollow; }
    else if (this.idleWeight > 0.5) {
      if (this.time > g.next) {
        const home = Math.random() < 0.4; // often just come back to the viewer
        g.x = home ? 0 : (Math.random() * 2 - 1) * I.glanceYaw; g.y = home ? 0 : (Math.random() * 2 - 1) * I.glancePitch;
        g.next = this.time + I.glanceMin + Math.random() * (I.glanceMax - I.glanceMin);
      }
      tx = g.x; ty = g.y;
    }
    const k = 1 - Math.exp(-dt / L.targetSmoothing);
    this.gaze.tx += (tx - this.gaze.tx) * k; this.gaze.ty += (ty - this.gaze.ty) * k;
    this.sx.omega = this.sy.omega = omega;
    const hx = this.sx.step(this.gaze.tx, dt), hy = this.sy.step(this.gaze.ty, dt);
    const nx = this.nx.step(hx, dt), ny = this.ny.step(hy, dt); // the neck trails the head
    const s = this.surface === 'herdr' ? 0.7 : 1, yaw = L.yawMaxDeg * s, pitch = L.pitchMaxDeg * s;
    o[B.Neck + YAW] += nx * yaw * L.neckShare; o[B.Neck + PITCH] -= ny * pitch * L.neckShare;
    o[B.Head + YAW] += hx * yaw * L.headShare; o[B.Head + PITCH] -= hy * pitch * L.headShare;
    o[B.Head + ROLL] += nx * yaw * L.headRollPerYaw;
    o[B.Torso + YAW] += this.torsoYaw.step(deck ? 0 : hx, dt) * L.torsoYawDeg * s * this.arm.free.x;
  }

  // 3) The arm on the cursor's side lifts and aims at it (or at the hovered pane).
  _armTrack(o, dt) {
    const A = CONFIG.armTrack, a = this.arm;
    const on = A.enabled && this.look.enabled && !this.reducedMotion && this.look.inside && (this.time - a.lastMove) <= A.idleSeconds;
    let tx = 0, ty = 0;
    if (on) { const aim = a.hover ? A.hoverAim[a.hover] : null; tx = aim ? aim[0] : this.look.x; ty = aim ? aim[1] : this.look.y; }
    a.px.omega = a.py.omega = on ? A.omegaFollow : A.omegaReturn;
    const x = a.lx = a.px.step(tx, dt), y = a.ly = a.py.step(ty, dt);
    const u = clamp((A.handoff - x) / (2 * A.handoff), 0, 1), right = u * u * (3 - 2 * u); // smooth crossfade across the center
    let freeR = 1, freeL = 1;
    for (let i = 0; i < READY.length; i++) {
      const R = READY[i], w = a.ready[i].step(on && a.hover === R.deck ? 1 : 0, dt);
      if (R.base === B.Shoulder_R) freeR -= w; else freeL -= w;
      if (i === 1) freeL -= w; // the right hand takes the center pane; the left rests
      const k = w * a.free.x;
      if (k < 0.0005) continue;
      for (let j = 0; j < 15; j++) o[R.base + j] += R.pose[j] * (j % 3 === YAW ? R.yaw : 1) * k;
      o[R.lead] += 0.3 * k; o[R.follow] += 0.22 * k; // relaxed, half-curled fingers
    }
    this._armPose(o, B.Shoulder_R, a.wR.step(on ? right : 0, dt) * Math.max(0, freeR) * a.free.x, -x, y, 1);
    this._armPose(o, B.Shoulder_L, a.wL.step(on ? 1 - right : 0, dt) * Math.max(0, freeL) * a.free.x, x, y, -1);
  }
  // `s` is the shoulder's channel base; UpperArm, Elbow, Wrist follow it in the bone contract order.
  _armPose(o, s, k, outward, y, sgn) {
    if (k < 0.0005) return;
    const A = CONFIG.armTrack, up = clamp(y, 0, 1), down = clamp(-y, 0, 1);
    outward = clamp(outward, -1, 1);
    o[s + ROLL] += A.shoulderRoll * k;
    o[s + 3 + ROLL] += (A.liftRoll + A.liftRollUp * up - A.lowerRollDown * down + A.aimRoll * outward) * k;
    o[s + 3 + PITCH] += (A.reachPitch + A.reachPitchDown * down) * k;
    o[s + 3 + YAW] -= A.aimYaw * Math.min(0, outward) * sgn * k;
    o[s + 6 + PITCH] += (A.elbowLift + A.elbowUp * up - A.elbowDown * down) * k;
    o[s + 9 + ROLL] += A.wristRoll * k;
  }

  // 4) Gesture layer (tap or pane press) plus the decaying residue of anything it interrupted.
  _clip(o, dt) {
    const now = this.clipNow, a = this.active;
    this.clipPrev.set(now); this.lastDt = dt;
    if (!a && this.inT < 0) return;
    now.fill(0);
    if (a) {
      a.t += dt;
      const keys = a.clip.keys;
      for (let i = 0; i < keys.length; i++) now[keys[i].index] += sampleKeys(keys[i], a.t);
    }
    if (this.inT >= 0) {
      const w = CONFIG.deck.blendOmega, t = (this.inT += dt), e = Math.exp(-w * t);
      if (e * (1 + w * t) < 1e-4) this.inT = -1;
      else for (let i = 0; i < N_CH; i++) now[i] += (this.inP[i] + (this.inV[i] + w * this.inP[i]) * t) * e;
    }
    for (let i = 0; i < N_CH; i++) o[i] += now[i];
    if (!a) return;
    if (a.clip.impactAt != null && !a.impacted && a.t >= a.clip.impactAt) { a.impacted = true; this._emit('impact', a.name); }
    if (this.active === a && a.t >= a.clip.duration) { this.active = null; this._emit('state', 'Idle'); }
  }

  // 5) Limit and write bone transforms, parents first, tracking world rotations without touching matrices.
  _apply(o) {
    const L = CONFIG.look, rig = this.boneList[0] && this.boneList[0].parent;
    if (!rig) return;
    rig.getWorldQuaternion(_rigQ);
    for (let i = 0; i < N_BONES; i++) {
      const bone = this.boneList[i]; if (!bone) continue;
      const c = i * 3, side = SIDE[i];
      let p = o[c], y = o[c + 1], r = o[c + 2];
      if (i === 3) { p = softLimit(p, L.headPitchClampDeg); y = softLimit(y, L.headYawClampDeg); r = softLimit(r, L.headRollClampDeg); }
      else if (i === 2) { p = softLimit(p, L.neckPitchClampDeg); y = softLimit(y, L.neckYawClampDeg); r = softLimit(r, 3); }
      else { const m = this.limit[i]; p = clamp(p, -m, m); y = clamp(y, -m, m); r = clamp(r, -m, m); }
      // Hanging arms swing forward with a NEGATIVE rotation about world X; roll + raises each arm outward.
      if (side) { p = -p; if (side === 'R') r = -r; } else r = -r;
      _D.setFromAxisAngle(AX_Y, y * DEG)
        .multiply(_q.setFromAxisAngle(AX_X, p * DEG))
        .multiply(_q.setFromAxisAngle(AX_Z, r * DEG));
      const P = PARENT_INDEX[i] < 0 ? _rigQ : this.worldQ[PARENT_INDEX[i]];
      // local offset = P^-1 * D * P (P = parent world rotation), applied on top of the rest pose
      bone.quaternion.copy(_inv.copy(P).invert()).multiply(_D).multiply(P).multiply(this.restQ[i]);
      this.worldQ[i].multiplyQuaternions(P, bone.quaternion);
    }
    this._rise(1, this.lift); this._rise(4, this.liftL); this._rise(9, this.liftR);
  }
  _rise(i, h) { const b = this.boneList[i]; if (b) b.position.copy(this.restP[i]).addScaledVector(this.upLocal[i], h); }

  getState() {
    return {
      state: this.active ? this.active.name : 'Idle',
      clipTime: this.active ? +this.active.t.toFixed(3) : 0,
      look: { x: +this.sx.x.toFixed(3), y: +this.sy.x.toFixed(3), inside: this.look.inside, enabled: this.look.enabled },
      idleEnabled: this.idleEnabled,
      idleWeight: +this.idleWeight.toFixed(3),
      surface: this.surface,
      arm: { x: +this.arm.lx.toFixed(3), y: +this.arm.ly.toFixed(3), wR: +this.arm.wR.x.toFixed(3), wL: +this.arm.wL.x.toFixed(3), hover: this.arm.hover },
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
