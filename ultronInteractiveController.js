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
    omegaReady: 8,             // shoulder of the hover reach; every joint further out trails the one before it:
    followThrough: 0.034,      // seconds of lag per joint while reaching (shoulder, upper arm, elbow, wrist, hand, fingers)
    poise: { down: [0.14, 0.42], back: [0.70, 1.36] }, // seconds into a press: hover hand -> press, press -> hover hand
    omegaLeave: 8.6,           // an arm on its way back to rest is a little quicker than one that reaches
    omegaTurnBack: 16,         // how fast a reach that is called off midway changes over to the way back
    withdraw: 0.010,           // lag per joint on the way back to rest: the arm folds in nearly as one, so the hand never drags over the edge
    handoverDelay: 0.26,       // seconds the arriving hand lets the leaving one go first when the reach changes arms
    hoverGrace: 0.16,          // seconds a pane stays hovered while the cursor crosses the gap to the next one
    omegaSuppress: 17, omegaResume: 5,
    idleSeconds: 3.0,          // cursor still for this long away from the panes: ease back to rest
    handoff: 0.18,             // crossfade band around center between right and left arm
    hoverAim: { Boardroom: [-0.62, -0.62], ContentFactory: [-0.05, -0.62], Results: [0.62, -0.62] },
    // Lifted, pointing pose (degrees, character space)
    shoulderRoll: 5, liftRoll: 12, liftRollUp: 4, lowerRollDown: 3,
    aimRoll: 5, aimYaw: 6,
    reachPitch: 9, reachPitchDown: 4,
    elbowLift: 15, elbowUp: 3, elbowDown: 3,
    wristRoll: -8,
    pronate: 75,               // palm turns inward / down instead of facing up while the arm is raised
  },
  clamps: {
    // Generic safety clamps for the arm chain (degrees, per axis offset).
    Shoulder: 14, UpperArm: 48, Elbow: 95, Wrist: 45, Hand: 40, Torso: 5, Root: 2,
    twist: 125,
  },
};

// ---------------------------------------------------------------------------
// Channels: every animated value lives in one flat Float64Array, so a frame allocates nothing.
//   index = bone * 3 + (0 pitch | 1 yaw | 2 roll), then the 4 staged hand-morph weights, 6 limb twists, 2 relaxed-hand weights.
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
// Twist = rotation about a segment's own long axis (its local +Y), in degrees, + = pronate (palm turns down).
const TWIST = LEAD_L + 4; // forearm, wrist, hand for L, then the same for R
const RELAX_L = TWIST + 6, RELAX_R = RELAX_L + 1; // the soft resting hand of a hovered pane
const N_CH = TWIST + 8;
const TWIST_OF = BONE_CONTRACT.map((n) => { const k = ['Elbow', 'Wrist', 'Hand'].indexOf(n.slice(0, -2)); return k < 0 ? -1 : TWIST + k + (n.endsWith('_R') ? 3 : 0); });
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
// Joint poses were solved against the real hand mesh and the tilted console: palm down, tipped toward the
// glass, index pointing, the other fingers folded; the index fingertip is the only thing that touches it.
//   (the relaxed hand of a hovered pane is separate, see HOVER_SIDE / HOVER_CENTER)
//   tuck   elbow drawn back so the hand rises (and later drops) behind the console, never through it
//   via    over that edge, palm rolling down          hover  poised just above the pane
//   touch  index fingertip meets the glass (impact)   push   follows the pane down as it dips
//   lift   soft lift-off                              back   clears the edge again while the palm unwinds
// Each row: [Shoulder pitch,yaw,roll, UpperArm p,y,r, Elbow p,y,r, Wrist p,y,r, Hand p,y,r, pronation] for the RIGHT arm.
const POSE_SIDE = {
  tuck:  [-7.9, -9.8, 9.1,  25.1, 3.7, 5.9,  19.3, -1.9, -18.2,  -30.9, -1.3, 9.2,  -16.7, 6.4, 1.2,  62.9],
  via:   [-2.2, -4.5, 4.4,  39, 3.8, -1.2,  0.2, 2, -4.8,  -36.7, -6.5, -1.5,  -21.7, 0.9, 10.7,  116.4],
  hover: [4.4, 2.3, -0.3,  32.5, -2.2, -5.8,  -3, 3.5, -1.1,  -23.2, 0.6, -2.4,  -22.9, -0.7, 0.4,  147.6],
  touch: [3.2, 1.7, -2.4,  31.4, -4.5, -5.3,  -4.5, 3.6, -1.3,  -21, 1.5, -2.4,  -22.7, -0.1, -0.7,  147.3],
  push:  [3.1, 1.6, -2.8,  31, -5.8, -6.3,  -4.9, 3.3, -1.4,  -21.4, 0.9, -1.7,  -23.2, -0.3, -0.2,  146],
  lift:  [3.7, 1.6, -0.6,  33.5, -3.4, -5,  -7.3, 6, -4,  -24.6, -11.1, -1.9,  -2.8, 0.5, -2.2,  159.8],
  back:  [-0.9, 0.3, 3.7,  16.5, -10.6, 0.5,  31.3, 8.8, -2.5,  -32, -3.6, 1.7,  2, 1.9, -2.5,  135.3],
};
const POSE_CENTER = {
  tuck:  [-8.6, -8.9, -3.5,  23.6, 15.4, 22.4,  8, 4.6, -8.8,  -0.1, 4.5, 17.8,  -20.3, 6.8, -0.9,  100.4],
  via:   [-2.4, -3, -6.1,  30.1, 19.3, 5.3,  15.4, 9.5, -9,  -33.9, -18.2, 27.4,  7.2, -3.1, 5.8,  127],
  hover: [2.1, 3.6, -11.5,  32.2, 2.6, -12.9,  0.7, 13.6, -9.8,  -17.5, -7.2, -1.2,  -29, -5.2, 11.6,  158.1],
  touch: [3, 4, -12.9,  30.3, 2.3, -12.8,  -1.7, 13.4, -8.2,  -18.1, -8.1, 1,  -30.1, -5.4, 10.7,  156.5],
  push:  [2.5, 4.1, -13,  29.9, 2.6, -13,  -2.9, 12.2, -8.1,  -17.9, -8.6, -0.2,  -30.8, -5.6, 10.5,  156],
  lift:  [2.1, 4.2, -12.1,  33.9, 3.8, -10.5,  3.3, 13.8, -11.6,  -25.4, -9.2, -2.2,  -36, -5.6, 9.9,  153.6],
  back:  [6.5, -1.4, -7.4,  14.1, -3.1, 4.4,  23.9, 9.7, -14.8,  -18.6, 19.1, 10.2,  -6.4, 2.3, 14.3,  138],
};
// Total pronation is shared the way a human arm does it: mostly forearm roll, the rest across wrist and hand.
const PRONATION_SPLIT = [0.65, 0.22, 0.13];
const TWIST_LAG = [0, 0.018, 0.03];
const ARM_BONES = ['Shoulder', 'UpperArm', 'Elbow', 'Wrist', 'Hand'];
// Motion flows from the shoulder out to the fingers: each joint starts and settles a little after its parent.
const ARM_LAG = [-0.02, -0.012, 0, 0.018, 0.03];
const PRESS = { rise: 0.15, via: 0.28, hover: 0.39, touch: 0.48, push: 0.525, hold: 0.59, lift: 0.78, back: 1.02, drop: 1.22, end: 1.54 };

// ---- Hovering a pane --------------------------------------------------------------------------------
// A relaxed hand resting in the air just above the hovered pane: palm down and level, turned a little inward, fingers together
// and softly bent (HandRelax). Solved on the real rig so the hand is over the pane itself. Same row layout as above.
const HOVER_SIDE = [0.5, 8.3, -9.1,  20.6, 7, 15.8,  4.4, 14.8, -2.7,  -8.9, 9.4, 1.1,  13.1, 21.8, -24.8,  129.6];
const HOVER_CENTER = [1.5, 10, -9.2,  25.2, 8.1, -16.9,  -0.2, 11, 10.7,  1.4, 3.6, 4,  15.7, 18.7, -17.9,  128.5];
// The point a reach passes through halfway from rest to hover (RISE) and back (FALL): the elbow draws back and bends, so
// the hand lifts over the console's back edge. Solved in the live controller against a swept hand-versus-console test.
// No pronation column: the turn of the palm has its own timing, see TURN_BY.
const RISE_SIDE = [-1.8, 7.4, -7.5,  -27.5, 10.9, -9.9,  60.8, 3.2, -1.7,  6.3, -5.9, 4.6,  10.4, -4.3, 11.2];
const RISE_CENTER = [-2.9, 3.4, -7.7,  -28.3, 13.2, -10.1,  67.6, 6.1, -2.2,  8.1, 0.5, 10.1,  2.3, -1.6, 4];
const FALL_SIDE = [6.3, -6.5, 6.8,  -13.5, 14, -2.1,  36, 8.8, -11.9,  8.4, 8.9, -15.1,  18.6, 16.2, 14.2];
const FALL_CENTER = [6, -2.1, -1.2,  -16.2, -6.3, -10.5,  50.4, 11.3, -14.4,  7.3, 17.3, 7,  16.6, 18.3, 5.4];
// At rest the palms face the viewer. So the palm turns over and the fingers gather in the first part of a reach, while the
// hand is still low behind the console, and undo that only at the very end of the way back: only the back of the hand shows.
const TURN_BY = 0.42, GATHER_BY = 0.3;
const CARRY = { lead: 0.9, follow: 0.24 }; // while the hand is lifted over the edge it closes a little more, like any hand being carried
// torso: [pitch, yaw], the chest turns and leans into the reach.
const RIGHT = { base: B.Shoulder_R, yaw: 1, twist: TWIST + 3, relax: RELAX_R, lead: LEAD_R, follow: FOLLOW_R };
const LEFT = { base: B.Shoulder_L, yaw: -1, twist: TWIST, relax: RELAX_L, lead: LEAD_L, follow: FOLLOW_L };
const READY = [
  { deck: 'Boardroom', pose: HOVER_SIDE, rise: RISE_SIDE, fall: FALL_SIDE, torso: [0.8, -1.2], ...RIGHT },
  { deck: 'ContentFactory', pose: HOVER_CENTER, rise: RISE_CENTER, fall: FALL_CENTER, torso: [2, 4.6], ...RIGHT },
  { deck: 'Results', pose: HOVER_SIDE, rise: RISE_SIDE, fall: FALL_SIDE, torso: [0.8, 1.2], ...LEFT },
];
// Halfway between two panes on the same arm the forearm lifts and the hand hangs a touch, like a hand moving over keys.
const GLIDE = [0, 0, 0,  0, 0, 0,  7, 0, 0,  3, 0, 0,  2, 0, 0];
const JOINTS = 6; // shoulder, upper arm, elbow, wrist, hand, fingers

function pressClip(side, pose, extra = {}) {
  const P = PRESS, tracks = { ...extra };
  ARM_BONES.forEach((bone, b) => {
    const chans = {}, lag = ARM_LAG[b];
    for (const [ch, c] of Object.entries(CH)) {
      const j = b * 3 + c, s = side === 'L' && ch === 'yaw' ? -1 : 1; // mirror the solved right arm
      if (!['tuck', 'via', 'hover', 'touch', 'push', 'lift', 'back'].some((k) => pose[k][j])) continue;
      chans[ch] = [[0, 0], [P.rise + lag / 2, s * pose.tuck[j]], [P.via + lag, s * pose.via[j]], [P.hover + lag, s * pose.hover[j]], [P.touch, s * pose.touch[j]],
        [P.push, s * pose.push[j]], [P.hold, s * pose.push[j]], [P.lift + lag, s * pose.lift[j]],
        [P.back + lag, s * pose.back[j]], [P.drop + lag, s * pose.tuck[j]], [P.end + lag, 0]];
    }
    tracks[bone + '_' + side] = chans;
  });
  // The palm turns over during the reach, is fully down before the finger lands, and unwinds on the way home.
  const twist = PRONATION_SPLIT.map((share, k) => {
    const lag = TWIST_LAG[k], at = (name, scale = 1) => share * scale * pose[name][15];
    return [TWIST + (side === 'R' ? 3 : 0) + k, [[0, 0], [P.rise + lag / 2, at('tuck')], [P.via + lag, at('via')], [P.hover + lag, at('hover')], [P.touch, at('touch')],
      [P.push, at('push')], [P.hold, at('push')], [P.lift + lag, at('lift')], [P.back + lag, at('back')], [P.drop + lag, at('tuck')], [P.end + lag, 0]]];
  });
  // A small nod into the press; where the head points is handled by the gaze layer.
  tracks.Neck = { pitch: [[0, 0], [0.48, 0.8], [0.61, 0.8], [1.25, 0]] };
  tracks.Head = { pitch: [[0, 0], [0.30, 0.4], [0.51, 2.2], [0.62, 2.0], [1.35, 0]] };
  return makeClip({
    duration: P.end + 0.04, impactAt: P.touch, resumeAt: P.lift - 0.06, glanceUntil: 0.82, deck: true, arm: side, tracks,
    morphs: [
      // Index + thumb shape the point first; middle / ring / pinky fold in ~75 ms behind. The fold is complete before
      // the hand comes down over the pane and opens again only after lift-off, so the index alone meets the glass.
      [side === 'L' ? LEAD_L : LEAD_R, [[0, 0], [0.30, 0.7], [P.hover, 0.95], [P.touch, 1], [P.hold, 1], [P.lift, 0.9], [1.06, 0.55], [1.45, 0]]],
      [side === 'L' ? FOLLOW_L : FOLLOW_R, [[0, 0], [0.06, 0], [0.24, 0.55], [P.hover, 0.96], [P.touch, 1], [P.hold, 1], [P.lift, 0.95], [1.02, 0.6], [1.36, 0]]],
      ...twist,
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
    Torso: { yaw: [[0, 0], [0.39, 3.2], [0.48, 3.6], [0.59, 3.6], [1.45, 0]], pitch: [[0, 0], [0.39, 1.6], [0.48, 1.8], [0.59, 1.8], [1.45, 0]] },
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

// ---------------------------------------------------------------------------
// Staged finger curl. In the GLB the HandLead / HandFollow targets bend the fingers toward the BACK of the hand
// (hand-local +Z). That only looked right while the palm faced up. The GLB stays untouched: on load the two targets
// are rebuilt in memory as hinge chains that bend toward the real palm (hand-local -Z).
// Measured on the right hand in Hand_R space; the left hand is its exact mirror in X.
//   base, dir: finger center line   at: knuckle, middle and end joint along it   deg: flexion at each joint, morph = 1
const PALM_NORMAL = new THREE.Vector3(0.307, -0.078, -0.948).normalize();
const FINGERS = [
  { name: 'index', stage: 0, base: [-0.0177, 0.0669, 0.0030], dir: [-0.111, 0.991, -0.077], at: [0.004, 0.031, 0.0595], deg: [10, 9, 5], relax: [8, 16, 8] },
  { name: 'middle', stage: 1, base: [0.0114, 0.0676, 0.0147], dir: [0.030, 0.997, -0.071], at: [0.004, 0.035, 0.0650], deg: [66, 84, 44], relax: [12, 18, 10] },
  { name: 'ring', stage: 1, base: [0.0390, 0.0650, 0.0246], dir: [0.159, 0.987, -0.029], at: [0.004, 0.031, 0.0600], deg: [70, 86, 44], relax: [15, 20, 11] },
  { name: 'pinky', stage: 1, base: [0.0650, 0.0558, 0.0335], dir: [0.287, 0.958, -0.014], at: [0.004, 0.028, 0.0480], deg: [72, 86, 42], relax: [18, 22, 12] },
  { name: 'thumb', stage: 0, base: [-0.0440, 0.0212, -0.0060], dir: [-0.600, 0.742, -0.300], at: [0.006, 0.0240], deg: [24, 34], toward: [0.70, 0.35, -0.55], relax: [20, 20] },
].map((f) => {
  const dir = new THREE.Vector3(...f.dir).normalize();
  // Relaxed hand: the mesh rests with its fingers fanned out; letting go brings them together, nearly parallel.
  const close = new THREE.Quaternion();
  if (f.name !== 'thumb') close.setFromUnitVectors(dir, dir.clone().lerp(new THREE.Vector3(0.06, 0.995, -0.055), 1.3).normalize());
  const toward = f.toward ? new THREE.Vector3(...f.toward) : PALM_NORMAL;
  return { ...f, base: new THREE.Vector3(...f.base), dir, close, axis: new THREE.Vector3().crossVectors(dir, toward).normalize() };
});
const HINGE_HALF_WIDTH = 0.0045;
// The tapping shape: the index points, middle / ring / pinky fold into the palm (~195 deg in total), the thumb tucks.
// A morph moves vertices in straight lines, so a fold that deep would pinch the fingers thin halfway. HandFollow is
// therefore played through in-between shapes at 1/3 and 2/3 of the fold, added in memory next to the GLB's targets.
const FOLD_STEPS = ['HandFollowA_', 'HandFollowB_', 'HandFollow_'];
const RELAX = 'HandRelax_'; // every finger softly bent (a little more toward the pinky) and side by side; also in memory only
function addMorphTarget(mesh, name) {
  const g = mesh.geometry, count = g.attributes.position.count;
  for (const key of ['position', 'normal']) if (g.morphAttributes[key]) g.morphAttributes[key].push(new THREE.BufferAttribute(new Int16Array(count * 3), 3, true));
  mesh.morphTargetDictionary[name] = mesh.morphTargetInfluences.length;
  mesh.morphTargetInfluences.push(0);
}

function rebuildFingerCurl(mesh, side) {
  const g = mesh.geometry, d = mesh.morphTargetDictionary, P = g.attributes.position, N = g.attributes.normal;
  const hand = mesh.skeleton.bones.findIndex((b) => b.name === 'Hand_' + side);
  if (hand < 0 || d['HandLead_' + side] === undefined || d['HandFollow_' + side] === undefined) return;
  const source = [d['HandLead_' + side], d['HandFollow_' + side]].map((k) => g.morphAttributes.position[k]);
  const inFinger = (i) => source.some((a) => Math.abs(a.getX(i)) + Math.abs(a.getY(i)) + Math.abs(a.getZ(i)) > 1e-4);
  let any = false; for (let i = 0; i < P.count && !any; i++) any = inFinger(i);
  if (!any) return; // this part of the mesh has no fingers
  for (const step of [...FOLD_STEPS, RELAX]) if (d[step + side] === undefined) addMorphTarget(mesh, step + side);
  const shape = (name, amount, stage) => { const k = d[name + side]; return { pos: g.morphAttributes.position[k], nor: g.morphAttributes.normal && g.morphAttributes.normal[k], amount, stage }; };
  const shapes = [shape('HandLead_', 1, 0), ...FOLD_STEPS.map((name, k) => shape(name, (k + 1) / FOLD_STEPS.length, 1)), shape(RELAX, 1, -1)];
  const toHand = new THREE.Matrix4().multiplyMatrices(mesh.skeleton.boneInverses[hand], mesh.bindMatrix);
  const nToHand = new THREE.Matrix3().getNormalMatrix(toHand), toMesh = new THREE.Matrix3().setFromMatrix4(toHand).invert(), nToMesh = nToHand.clone().invert();
  const p = new THREE.Vector3(), q = new THREE.Vector3(), n = new THREE.Vector3(), m = new THREE.Vector3(), c = new THREE.Vector3(), turn = new THREE.Quaternion(), flip = side === 'L' ? -1 : 1;
  const c1 = (v) => clamp(v, -1, 1); // the targets are stored as normalized int16
  for (let i = 0; i < P.count; i++) {
    if (!inFinger(i)) continue;
    p.fromBufferAttribute(P, i).applyMatrix4(toHand); p.x *= flip;
    let best = null, bestD = Infinity, s = 0;
    for (const f of FINGERS) {
      c.copy(p).sub(f.base); const along = c.dot(f.dir), dist = c.addScaledVector(f.dir, -clamp(along, 0, 0.09)).lengthSq();
      if (dist < bestD) { bestD = dist; best = f; s = along; }
    }
    n.fromBufferAttribute(N, i).applyMatrix3(nToHand).normalize(); n.x *= flip;
    const px = p.x, py = p.y, pz = p.z, nx = n.x, ny = n.y, nz = n.z;
    for (const sh of shapes) {
      const relax = sh.stage < 0, deg = relax ? best.relax : best.deg;
      if (!relax && sh.stage !== best.stage) { sh.pos.setXYZ(i, 0, 0, 0); if (sh.nor) sh.nor.setXYZ(i, 0, 0, 0); continue; }
      q.set(px, py, pz); m.set(nx, ny, nz);
      for (let j = best.at.length - 1; j >= 0; j--) { // outermost joint first, so each joint carries everything beyond it
        const w = THREE.MathUtils.smoothstep(s, best.at[j] - HINGE_HALF_WIDTH, best.at[j] + HINGE_HALF_WIDTH);
        if (w === 0) continue;
        c.copy(best.base).addScaledVector(best.dir, best.at[j]);
        const angle = deg[j] * DEG * w * sh.amount;
        q.sub(c).applyAxisAngle(best.axis, angle); m.applyAxisAngle(best.axis, angle);
        if (relax && j === 0) { turn.identity().slerp(best.close, w); q.applyQuaternion(turn); m.applyQuaternion(turn); }
        q.add(c);
      }
      q.x -= px; q.y -= py; q.z -= pz; q.x *= flip; q.applyMatrix3(toMesh);
      m.x *= flip; m.applyMatrix3(nToMesh).normalize(); n.fromBufferAttribute(N, i); m.sub(n);
      sh.pos.setXYZ(i, q.x, q.y, q.z);
      if (sh.nor) sh.nor.setXYZ(i, c1(m.x), c1(m.y), c1(m.z));
    }
  }
}

// Fingertip of the pointing index in Hand_R space (X mirrored for the left hand).
const INDEX_TIP = (() => {
  const f = FINGERS[0], tip = f.base.clone().addScaledVector(f.dir, 0.0855), c = new THREE.Vector3();
  for (let j = f.at.length - 1; j >= 0; j--) { c.copy(f.base).addScaledVector(f.dir, f.at[j]); tip.sub(c).applyAxisAngle(f.axis, f.deg[j] * DEG).add(c); }
  return tip;
})();

// The rig has no forearm-roll joint: turning the Elbow bone about its long axis would also turn the hinge barrel out
// of its bracket. This adds one virtual joint per arm that carries the forearm shell and wrist cuff only. The 14 rig
// bones keep their names, parents and rest pose; Wrist stays a child of Elbow and receives the roll in _apply().
const HINGE_BLEND = [0.03, 0.10]; // hinge hardware hands over to the roll joint across this stretch below the elbow pivot
function addForearmRoll(root, bones) {
  const roll = {};
  for (const side of ['L', 'R']) {
    const elbow = bones['Elbow_' + side]; if (!elbow) return null;
    const b = roll[side] = new THREE.Bone(); b.name = 'ForearmRoll_' + side;
    elbow.add(b); b.updateMatrixWorld(true);
  }
  const v = new THREE.Vector3(), done = new Map();
  root.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const old = o.skeleton, count = old.bones.length, at = { L: old.bones.indexOf(bones.Elbow_L), R: old.bones.indexOf(bones.Elbow_R) };
    if (at.L < 0 || at.R < 0) return;
    let sk = done.get(old);
    if (!sk) done.set(old, sk = new THREE.Skeleton([...old.bones, roll.L, roll.R], [...old.boneInverses, old.boneInverses[at.L].clone(), old.boneInverses[at.R].clone()]));
    const I = o.geometry.attributes.skinIndex, W = o.geometry.attributes.skinWeight, P = o.geometry.attributes.position, shell = o.material.name === 'Armor_CarbonFiber';
    for (let i = 0; i < I.count; i++) for (let k = 0; k < 4; k++) {
      const side = I.getComponent(i, k) === at.L ? 'L' : I.getComponent(i, k) === at.R ? 'R' : null;
      if (!side) continue;
      const t = shell ? 1 : THREE.MathUtils.smoothstep(v.fromBufferAttribute(P, i).applyMatrix4(o.bindMatrix).applyMatrix4(old.boneInverses[at[side]]).y, ...HINGE_BLEND);
      const joint = count + (side === 'L' ? 0 : 1);
      if (t >= 1) { I.setComponent(i, k, joint); continue; }
      if (t <= 0) continue;
      let spare = -1; for (let q = 0; q < 4; q++) if (q !== k && W.getComponent(i, q) === 0) spare = q;
      if (spare < 0) { if (t > 0.5) I.setComponent(i, k, joint); continue; }
      const w = W.getComponent(i, k);
      I.setComponent(i, spare, joint); W.setComponent(i, spare, w * t); W.setComponent(i, k, w * (1 - t));
      break;
    }
    o.bind(sk, o.bindMatrix);
  });
  return roll;
}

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
      chain: READY.map(() => new Float64Array(JOINTS)), // hover weight as it travels from shoulder to fingers
      leave: { R: new Spring(A.omegaTurnBack), L: new Spring(A.omegaTurnBack) }, // 0 = reaching, 1 = on the way back to rest
      poise: 1, poise0: 1,                         // 1 = the hover pose owns the pressing arm, 0 = the press does
      holdR: 0, holdL: 0,                          // resulting share of each arm that belongs to the hover pose
      hover: null, want: null, lostAt: 0, switchAt: -10, lastMove: -10, lx: 0, ly: 0,
    };
    this.arm.free.x = 1;
  }

  // Hovered pane (or null). While hovering a pane the tracking arm aims at that pane.
  // Leaving a pane takes effect after a short grace, so the bezel between two panes does not make the hand flinch.
  setHoverDeck(d) {
    const a = this.arm, next = DECKS.includes(d) ? d : null;
    if (next && a.hover && (next === 'Results') !== (a.hover === 'Results')) a.switchAt = this.time;
    if (next) a.hover = next; else if (a.want) a.lostAt = this.time;
    a.want = next;
  }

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
    this.roll = addForearmRoll(root, found);
    this.rollQ = { L: new THREE.Quaternion(), R: new THREE.Quaternion() }; // forearm world rotation including the roll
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
      if (!meshes++) names = Object.keys(d);
      if (isStaged && o.isSkinnedMesh) for (const side of ['L', 'R']) rebuildFingerCurl(o, side);
      const fold = ['L', 'R'].map((side) => FOLD_STEPS.map((name) => d[name + side]));
      this.handMorphs.push({ inf, isStaged, staged, fold: fold.flat().every((k) => k !== undefined) ? fold : null, relax: [d[RELAX + 'L'], d[RELAX + 'R']], L: d.HandClose_L, R: d.HandClose_R });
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
      for (let side = 0; side < 2; side++) if (m.relax[side] !== undefined) m.inf[m.relax[side]] = clamp(o[RELAX_L + side], 0, 1);
      if (m.fold) {
        m.inf[m.staged[0]] = h[0]; m.inf[m.staged[1]] = h[1];
        for (let side = 0; side < 2; side++) for (let q = 0; q < 3; q++) m.inf[m.fold[side][q]] = Math.max(0, 1 - Math.abs(h[2 + side] * 3 - (q + 1)));
      } else if (m.isStaged) { for (let i = 0; i < 4; i++) if (m.staged[i] !== undefined) m.inf[m.staged[i]] = h[i]; }
      else { if (m.L !== undefined) m.inf[m.L] = Math.max(h[0], h[2]); if (m.R !== undefined) m.inf[m.R] = Math.max(h[1], h[3]); }
    }
  }

  // World position of the tapping fingertip for a pane (its pressing arm), as of the last update().
  fingertip(deck, target) {
    const side = CLIPS[deck].arm, hand = this.bones['Hand_' + side];
    if (!hand) return null;
    hand.updateWorldMatrix(true, false);
    target.copy(INDEX_TIP); if (side === 'L') target.x = -target.x;
    return target.applyMatrix4(hand.matrixWorld);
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
  pointerLeave() { this.look.inside = false; this.arm.hover = this.arm.want = null; }
  setLookEnabled(v) { this.look.enabled = !!v; }
  setIdleEnabled(v) { this.idleEnabled = !!v; }
  setReducedMotion(v) { this.reducedMotion = !!v; }
  setSurface(s) { this.surface = s; }

  triggerClick() {
    if (this.busy) return false; // a pane press owns the arm until it is done
    if (this.time - this.lastClickAt < CONFIG.click.cooldown) return false;
    this.lastClickAt = this.time;
    this._start('Click');
    return true;
  }

  // True from the moment a pane press starts until the hand is back. Only one pane can be pressed per sequence.
  get busy() { return this.active !== null && this.active.clip.deck === true; }

  // Starts a press and returns true, or returns false (and does nothing, nothing is queued) while one is in progress.
  triggerDeck(name) {
    if (!DECKS.includes(name)) throw new Error('Unknown deck ' + name);
    if (this.busy) return false;
    this._start(name);
    this._emit('deck', name);
    return true;
  }

  _start(name) {
    const a = this.active;
    // Inertial handover: carry the pose AND its velocity out of whatever was playing, then decay it.
    if (a || this.inT >= 0) {
      for (let i = 0; i < N_CH; i++) { this.inP[i] = this.clipNow[i]; this.inV[i] = (this.clipNow[i] - this.clipPrev[i]) / this.lastDt; }
      this.inT = 0;
    }
    this.arm.poise0 = this.arm.poise;
    this.active = { name, t: 0, clip: CLIPS[name], impacted: false };
    this._emit('state', name);
  }

  // ---- per-frame (allocation-free) -----------------------------------------
  update(dt) {
    dt = clamp(dt, 0, 0.5); // the springs are exact, so slow frames stay stable
    if (dt === 0) return;
    this.time += dt;
    const o = this.offsets; o.fill(0);
    const deck = this.busy;
    const A = CONFIG.armTrack, free = this.arm.free;
    const handBack = !deck || this.active.t > this.active.clip.resumeAt; // tracking resumes during the soft release
    free.omega = handBack ? A.omegaResume : A.omegaSuppress;
    free.step(handBack ? 1 : 0, dt);

    // The poised hand hands over to the press on the way down, and takes over again after lift-off.
    if (!deck) this.arm.poise = 1;
    else {
      const t = this.active.t + dt, P = A.poise, S = THREE.MathUtils.smoothstep;
      this.arm.poise = t < P.back[0] ? this.arm.poise0 * (1 - S(t, P.down[0], P.down[1])) : S(t, P.back[0], P.back[1]);
    }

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
    if (a.hover && !a.want && this.time - a.lostAt > A.hoverGrace) a.hover = null;
    // Over a pane the hand stays poised for as long as the cursor does; elsewhere it rests once the cursor is still.
    const on = A.enabled && this.look.enabled && !this.reducedMotion && this.look.inside && (a.hover !== null || this.time - a.lastMove <= A.idleSeconds);
    let tx = 0, ty = 0;
    if (on) { const aim = a.hover ? A.hoverAim[a.hover] : null; tx = aim ? aim[0] : this.look.x; ty = aim ? aim[1] : this.look.y; }
    a.px.omega = a.py.omega = on ? A.omegaFollow : A.omegaReturn;
    const x = a.lx = a.px.step(tx, dt), y = a.ly = a.py.step(ty, dt);
    const u = clamp((A.handoff - x) / (2 * A.handoff), 0, 1), right = u * u * (3 - 2 * u); // smooth crossfade across the center
    // Hover poses. Each joint has its own weight per pane, trailing its parent, so a reach flows out of the shoulder and
    // the hand follows through. The weights of all panes run through identical filters: moving between two panes on the
    // same arm is a clean crossfade (sum stays 1). Coming from or going to rest (sum 0..1) the arm follows a curve
    // through its rise pose, so the hand clears the console's edge instead of cutting straight through it.
    // While one hand presses, the other one waits for it before reaching for a newly hovered pane.
    const press = this.busy ? this.active.clip : null, waiting = press !== null && this.active.t < press.resumeAt;
    const reach = on && (this.time - a.switchAt >= A.handoverDelay || press !== null);
    const fR = press && press.arm === 'R' ? a.poise : 1, fL = press && press.arm === 'L' ? a.poise : 1;
    const reaching = !on || a.hover === null ? '' : a.hover === 'Results' ? 'L' : 'R';
    a.leave.R.step(reaching === 'R' ? 0 : 1, dt); a.leave.L.step(reaching === 'L' ? 0 : 1, dt);
    for (let i = 0; i < READY.length; i++) {
      const c = a.chain[i], lag = 1 - Math.exp(-dt / (A.followThrough + (A.withdraw - A.followThrough) * (i < 2 ? a.leave.R : a.leave.L).x)); let w;
      a.ready[i].omega = reaching === (i < 2 ? 'R' : 'L') ? A.omegaReady : A.omegaLeave; // equal for both panes of one arm
      w = a.ready[i].step(reach && a.hover === READY[i].deck && !(waiting && press.arm !== (i < 2 ? 'R' : 'L')) ? 1 : 0, dt);
      for (let j = 0; j < JOINTS; j++) w = c[j] += (w - c[j]) * lag;
    }
    const [c0, c1, c2] = a.chain;
    for (let i = 0; i < READY.length; i++) {
      const R = READY[i], c = a.chain[i], right = i < 2, f = right ? fR : fL, back = (right ? a.leave.R : a.leave.L).x;
      if (c[0] < 0.0005 && c[JOINTS - 1] < 0.0005) continue;
      for (let j = 0; j < 5; j++) {
        const sum = right ? c0[j] + c1[j] : c2[j]; if (sum < 1e-6) continue;
        const share = c[j] / sum, W = Math.min(1, sum), E = W * W * (3 - 2 * W), k = share * E * (2 * E - 1) * f, rise = share * 4 * E * (1 - E) * f;
        const glide = i === 0 ? 4 * c0[j] * c1[j] * f : 0;
        for (let q = j * 3; q < j * 3 + 3; q++) o[R.base + q] += (R.pose[q] * k + (R.rise[q] + (R.fall[q] - R.rise[q]) * back) * rise) * (q % 3 === YAW ? R.yaw : 1) + GLIDE[q] * glide;
        if (j >= 2) o[R.twist + j - 2] += R.pose[15] * share * THREE.MathUtils.smoothstep(sum, 0, TURN_BY) * PRONATION_SPLIT[j - 2] * f;
      }
      const fingers = right ? c0[5] + c1[5] : c2[5];
      if (fingers > 1e-6) {
        const share = c[5] / fingers * f, F = Math.min(1, fingers), carry = share * (4 * F * (1 - F)) ** 3; // only once the hand is well up
        o[R.relax] += share * THREE.MathUtils.smoothstep(F, 0, GATHER_BY);
        o[R.lead] += CARRY.lead * carry; o[R.follow] += CARRY.follow * carry;
      }
      o[B.Torso + PITCH] += R.torso[0] * c[1] * f; o[B.Torso + YAW] += R.torso[1] * c[1] * f;
    }
    const wR = Math.min(1, c0[1] + c1[1]), wL = Math.min(1, c2[1]);
    a.holdR = wR * fR; a.holdL = wL * fL;
    // Off the panes one arm lifts toward the cursor. Over a pane only the reaching arm moves, the other one rests.
    const free = on && a.hover === null;
    const freeR = Math.max(0, 1 - wR), freeL = Math.max(0, 1 - wL) * Math.max(0, 1 - c1[1]);
    this._armPose(o, B.Shoulder_R, a.wR.step(free ? right : 0, dt) * freeR * a.free.x, -x, y, 1);
    this._armPose(o, B.Shoulder_L, a.wL.step(free ? 1 - right : 0, dt) * freeL * a.free.x, x, y, -1);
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
    const tw = TWIST + (s === B.Shoulder_R ? 3 : 0);
    for (let j = 0; j < 3; j++) o[tw + j] += A.pronate * PRONATION_SPLIT[j] * k;
  }

  // 4) Gesture layer (tap or pane press) plus the decaying residue of anything it interrupted.
  _clip(o, dt) {
    const now = this.clipNow, a = this.active;
    this.clipPrev.set(now); this.lastDt = dt;
    if (!a && this.inT < 0) return;
    now.fill(0);
    if (a) {
      a.t += dt;
      // A press blends out of the hovering hand and, after lift-off, straight back into it (never the sum of two reaches).
      const keys = a.clip.keys, own = !a.clip.deck ? 1 : 1 - (a.clip.arm === 'R' ? this.arm.holdR : this.arm.holdL);
      for (let i = 0; i < keys.length; i++) now[keys[i].index] += sampleKeys(keys[i], a.t) * (keys[i].index < B.Shoulder_L ? 1 : own);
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
      const parent = PARENT_INDEX[i], E = parent < 0 ? _rigQ : this.worldQ[parent];
      const wrist = this.roll !== null && TWIST_OF[parent] === TWIST + (side === 'R' ? 3 : 0); // hangs off the rolled forearm
      const P = wrist ? this.rollQ[side] : E, world = this.worldQ[i];
      // world = D * P * rest: the offset is applied about character axes, on top of the rest pose
      world.multiplyQuaternions(_D, P).multiply(this.restQ[i]);
      const tw = TWIST_OF[i];
      if (tw >= 0) { // measured on the rig: pronation is a negative turn about +Y on the right arm, positive on the left
        const m = CONFIG.clamps.twist;
        _q.setFromAxisAngle(AX_Y, clamp(o[tw], -m, m) * (side === 'R' ? -DEG : DEG));
        if (this.roll !== null && tw === TWIST + (side === 'R' ? 3 : 0)) { this.roll[side].quaternion.copy(_q); this.rollQ[side].multiplyQuaternions(world, _q); }
        else world.multiply(_q);
      }
      bone.quaternion.copy(_inv.copy(E).invert()).multiply(world);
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
