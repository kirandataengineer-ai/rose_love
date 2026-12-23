import * as THREE from 'three';

export type PhaseId = 'bud' | 'stem' | 'bloom' | 'quote';

export interface PhaseInfo {
  id: PhaseId;
  label: string;
  startSec: number;
}

export const TOTAL_DURATION = 25.0;

export const PHASES: PhaseInfo[] = [
  { id: 'bud', label: 'bud', startSec: 0.0 },
  { id: 'stem', label: 'stem', startSec: 3.0 },
  { id: 'bloom', label: 'bloom', startSec: 5.5 },
  { id: 'quote', label: 'quote', startSec: 23.5 },
];

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function quintic(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * x * (x * (x * 6 - 15) + 10);
}

interface CameraKeyframe {
  time: number;
  pos: THREE.Vector3;
  target: THREE.Vector3;
}

const CAMERA_KEYFRAMES: CameraKeyframe[] = [
  // Act 1: bud (00:00 -> 00:04) - centered frontal establishing shot slowly creeping closer
  { time: 0.0, pos: new THREE.Vector3(0.0, 0.75, 8.6), target: new THREE.Vector3(0.0, 0.58, 0.0) },
  { time: 2.2, pos: new THREE.Vector3(0.18, 0.85, 6.4), target: new THREE.Vector3(0.0, 0.55, 0.0) },
  { time: 3.8, pos: new THREE.Vector3(0.75, 1.35, 5.8), target: new THREE.Vector3(0.0, -0.25, 0.0) },

  // Act 2: stem (00:03 -> 00:05.5) - cranes upward into rising high 3/4 orbital sweep showing stem + leaves cleanly
  { time: 5.5, pos: new THREE.Vector3(2.85, 4.15, 6.15), target: new THREE.Vector3(0.0, -0.35, 0.0) },

  // Act 3a: bloom unfurling (00:05.5 -> 00:09) - elevated 3/4 overhead angle framing the entire petal-by-petal cascade cleanly
  { time: 8.8, pos: new THREE.Vector3(1.85, 5.25, 4.55), target: new THREE.Vector3(0.0, 0.18, 0.0) },

  // Act 3b: top-down dive into swirling crimson-pink vortex (00:09 -> 00:10.5)
  { time: 10.3, pos: new THREE.Vector3(-0.28, 3.35, 1.15), target: new THREE.Vector3(0.0, 0.38, 0.0) },

  // Act 3c: ultra-macro typography showcase gliding across curved petals (00:10.5 -> 00:14.5)
  { time: 12.2, pos: new THREE.Vector3(-1.45, 1.78, 1.85), target: new THREE.Vector3(0.05, 0.55, 0.15) },
  { time: 14.3, pos: new THREE.Vector3(0.95, 1.32, 2.15), target: new THREE.Vector3(0.22, 0.58, 0.22) },

  // Act 3d: underside & calyx reveal (00:14.5 -> 00:17.5)
  { time: 15.8, pos: new THREE.Vector3(2.45, -0.85, 3.55), target: new THREE.Vector3(0.0, -0.15, 0.0) },
  { time: 17.5, pos: new THREE.Vector3(3.65, 0.95, 4.15), target: new THREE.Vector3(0.0, -0.45, 0.0) },

  // Act 3e: regal hero orbit from high 3/4 to elevated frontal botanical portrait (00:17.5 -> 00:23.5)
  { time: 20.4, pos: new THREE.Vector3(2.45, 3.15, 7.25), target: new THREE.Vector3(0.0, -0.65, 0.0) },
  { time: 23.2, pos: new THREE.Vector3(-0.32, 2.55, 9.15), target: new THREE.Vector3(0.0, -0.85, 0.0) },

  // Act 4: quote settle — elevated 3/4 hero portrait revealing the swirling spiral rose cup, both arched leaves & stem cleanly above quote
  { time: 25.0, pos: new THREE.Vector3(0.0, 2.45, 9.95), target: new THREE.Vector3(0.0, -0.95, 0.0) },
];

const posCurve = new THREE.CatmullRomCurve3(
  CAMERA_KEYFRAMES.map((k) => k.pos),
  false,
  'catmullrom',
  0.42
);

const targetCurve = new THREE.CatmullRomCurve3(
  CAMERA_KEYFRAMES.map((k) => k.target),
  false,
  'catmullrom',
  0.42
);

// Monotone cubic (Fritsch-Carlson) time -> curve-parameter map. The old piecewise-linear map
// changed camera speed abruptly at every keyframe; this one keeps the speed continuous (C1)
// while still passing through each keyframe at its exact timestamp.
const KEY_T = CAMERA_KEYFRAMES.map((k) => k.time);
const KEY_U = CAMERA_KEYFRAMES.map((_, i) => i / (CAMERA_KEYFRAMES.length - 1));
const KEY_M = (() => {
  const n = KEY_T.length;
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((KEY_U[i + 1] - KEY_U[i]) / (KEY_T[i + 1] - KEY_T[i]));
  const m: number[] = new Array(n);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    const h0 = KEY_T[i] - KEY_T[i - 1], h1 = KEY_T[i + 1] - KEY_T[i];
    // weighted harmonic mean of neighbouring slopes (Fritsch-Butland)
    m[i] = d[i - 1] * d[i] <= 0 ? 0 : (3 * (h0 + h1)) / ((2 * h1 + h0) / d[i - 1] + (h1 + 2 * h0) / d[i]);
  }
  // Fritsch-Carlson clamp keeps the map strictly monotone
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
    if (s > 9) { const k = 3 / Math.sqrt(s); m[i] = k * a * d[i]; m[i + 1] = k * b * d[i]; }
  }
  return m;
})();

function timeToCurveU(elapsed: number): number {
  const t = clamp(elapsed, 0, TOTAL_DURATION);
  const n = KEY_T.length;
  if (t <= KEY_T[0]) return KEY_U[0];
  for (let i = 0; i < n - 1; i++) {
    if (t <= KEY_T[i + 1]) {
      const h = KEY_T[i + 1] - KEY_T[i];
      const s = (t - KEY_T[i]) / h;
      const s2 = s * s, s3 = s2 * s;
      return (2 * s3 - 3 * s2 + 1) * KEY_U[i] + (s3 - 2 * s2 + s) * h * KEY_M[i] + (-2 * s3 + 3 * s2) * KEY_U[i + 1] + (s3 - s2) * h * KEY_M[i + 1];
    }
  }
  return 1.0;
}

export interface TimelineSnapshot {
  elapsed: number;
  progress: number; // 0..1
  activePhase: PhaseId;
  gatherProgress: number; // 0..1
  stemProgress: number; // 0..1
  bloomProgress: number; // 0..1
  macroDim: number; // 0..1
  sentenceCount: number; // 0..22186
  languageCount: number; // 0..117
  quoteOpacity: number; // 0..1
  isComplete: boolean;
}

export function evaluateTimeline(elapsedRaw: number): TimelineSnapshot {
  const elapsed = clamp(elapsedRaw, 0, TOTAL_DURATION);
  const progress = elapsed / TOTAL_DURATION;

  let activePhase: PhaseId = 'bud';
  if (elapsed >= 23.5) activePhase = 'quote';
  else if (elapsed >= 5.5) activePhase = 'bloom';
  else if (elapsed >= 3.0) activePhase = 'stem';

  // Shader morphing curves
  // Act 1 (0 -> 4.2s): petals gather from cosmic drift into tight glowing ovoid bud
  const gatherProgress = 0.12 + 0.88 * quintic(elapsed / 4.25);

  // Act 2 (2.5 -> 5.5s): emerald stem crystallizes downward + leaves & sepals emerge
  const stemProgress = quintic((elapsed - 2.4) / 3.15);

  // Act 3 (5.35 -> 11.75s): outer-to-inner petal-by-petal outward unfurling
  const bloomProgress = quintic((elapsed - 5.35) / 6.4);

  // Macro depth separation peaks during 10.5s -> 14.5s showcase
  const macroIn = smoothstep(10.0, 11.2, elapsed);
  const macroOut = 1.0 - smoothstep(14.0, 15.6, elapsed);
  const macroDim = macroIn * macroOut;

  // Counters:
  // sentences: 0 -> ~20,500 by 4.0s, then climbs to 22,186 by 6.8s and locks
  let sentenceCount = 0;
  if (elapsed <= 4.0) {
    sentenceCount = Math.round(20500 * Math.pow(smoothstep(0.0, 4.0, elapsed), 0.78));
  } else if (elapsed <= 6.8) {
    sentenceCount = Math.round(20500 + (22186 - 20500) * smoothstep(4.0, 6.8, elapsed));
  } else {
    sentenceCount = 22186;
  }

  // languages: swiftly counts 1 -> 117 by 2.8s
  const languageCount = elapsed <= 0.05 ? 1 : Math.min(117, Math.round(1 + 116 * smoothstep(0.05, 2.8, elapsed)));

  // Poetic quote fade-in during Act 4 (23.5s -> 25.0s)
  const quoteOpacity = smoothstep(23.5, 25.0, elapsed);

  return {
    elapsed,
    progress,
    activePhase,
    gatherProgress,
    stemProgress,
    bloomProgress,
    macroDim,
    sentenceCount,
    languageCount,
    quoteOpacity,
    isComplete: elapsed >= TOTAL_DURATION,
  };
}

export function sampleCameraCurve(
  elapsed: number,
  outPos: THREE.Vector3,
  outTarget: THREE.Vector3
): void {
  const u = timeToCurveU(elapsed);
  // getPoint (not getPointAt): u = i/(n-1) lands exactly on keyframe i, so timestamps are honoured
  posCurve.getPoint(u, outPos);
  targetCurve.getPoint(u, outTarget);
}
