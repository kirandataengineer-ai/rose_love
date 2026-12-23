import * as THREE from 'three';
import type { PhraseAtlasEntry } from './textAtlas';

export const PETAL_INSTANCES = 19200;
export const SEPAL_INSTANCES = 650;
export const STEM_INSTANCES = 1236;
export const LEAF_INSTANCES = 1100;
export const BASE_INSTANCES = SEPAL_INSTANCES + STEM_INSTANCES + LEAF_INSTANCES; // 2,986 exact
export const TOTAL_INSTANCES = PETAL_INSTANCES + BASE_INSTANCES; // 22,186 exact

export const PART_PETAL = 0.0;
export const PART_SEPAL = 1.0;
export const PART_STEM = 2.0;
export const PART_LEAF = 3.0;

export interface RoseInstanceMetadata {
  languageIndex: number;
  partType: number;
  bloomPos: THREE.Vector3;
}

export interface PackedAttributeBuffers {
  count: number;
  uvRect: Float32Array;           // vec4: u0, v0, u1, v1
  scatterPosScale: Float32Array;  // vec4: scatterPos.xyz, quadScale
  budPosAspect: Float32Array;     // vec4: budPos.xyz, aspect
  budRot: Float32Array;           // vec4: quaternion (x,y,z,w)
  bloomPosLayer: Float32Array;    // vec4: bloomPos.xyz, layerIndex
  bloomRot: Float32Array;         // vec4: quaternion (x,y,z,w)
  colorPart: Float32Array;        // vec4: color.rgb, partType
  budColorSeed: Float32Array;     // vec4: budColor.rgb, seed
  timing: Float32Array;           // vec2: gatherDelay, bloomDelay
}

export interface RoseGeometryData {
  base: PackedAttributeBuffers;
  petals: PackedAttributeBuffers;
  metadata: RoseInstanceMetadata[];
}

function createBufferSet(count: number): PackedAttributeBuffers {
  return {
    count,
    uvRect: new Float32Array(count * 4),
    scatterPosScale: new Float32Array(count * 4),
    budPosAspect: new Float32Array(count * 4),
    budRot: new Float32Array(count * 4),
    bloomPosLayer: new Float32Array(count * 4),
    bloomRot: new Float32Array(count * 4),
    colorPart: new Float32Array(count * 4),
    budColorSeed: new Float32Array(count * 4),
    timing: new Float32Array(count * 2),
  };
}

function createRng(seed = 137508) {
  let a = seed >>> 0;
  return function rand() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

// Botanical petal palette: deep velvety shadow creases -> rich rose -> luminous pastel rims
const C_VELVET_SHADOW = new THREE.Color('#6b0c2c');
const C_DEEP_CRIMSON = new THREE.Color('#8c143d');
const C_WINE_BURGUNDY = new THREE.Color('#b52154');
const C_VIBRANT_MAGENTA = new THREE.Color('#c83e6b');
const C_RICH_ROSE = new THREE.Color('#d9467a');
const C_DUSTY_BLUSH = new THREE.Color('#e86a92');
const C_PASTEL_PINK = new THREE.Color('#ffb3cb');
const C_PEACH_BLUSH = new THREE.Color('#ffd6e4');
const C_WHITE_ROSE = new THREE.Color('#fff0f5');

// Early bud neon-magenta/hot-pink palette
const C_BUD_NEON_DEEP = new THREE.Color('#8f114b');
const C_BUD_HOT_PINK = new THREE.Color('#f74799');
const C_BUD_LIGHT_NEON = new THREE.Color('#ff85c0');

// Stem, calyx & leaf bioluminescent emerald/mint palette
const C_GREEN_DEEP = new THREE.Color('#065f46');
const C_GREEN_EMERALD = new THREE.Color('#10b981');
const C_GREEN_BRIGHT = new THREE.Color('#34d399');
const C_GREEN_MINT = new THREE.Color('#6ee7b7');
const C_GREEN_PALE = new THREE.Color('#a7f3d0');

interface PetalSpec {
  index: number;
  layerNorm: number; // 0 inner .. 1 outer
  angle: number;
  baseRadius: number;
  baseY: number;
  width: number;
  height: number;
  budTilt: number;
  bloomTilt: number;
  cupDepth: number;
  curlBack: number;
  cornerCurl: number;
  ruffleFreq: number;
  ruffleAmp: number;
  spiralTwist: number;
  asymBias: number;
  seed: number;
}

/**
 * High-precision botanical rose petal surface with deep spoon cupping,
 * rolled velvet upper corners (forming classic pointed rose-petal lips),
 * asymmetric spiral twist in the heart, and tapered ovoid bud geometry.
 */
function evalPetalSurface(
  spec: PetalSpec,
  u: number,
  v: number,
  openAmount: number,
  outPos: THREE.Vector3
): THREE.Vector3 {
  const absU = Math.abs(u);

  // Bud tapers gracefully to a pointed spiral crown; bloom flares into broad obovate rose petal
  const budWidthProfile = Math.sin(clamp(v, 0.04, 0.99) * Math.PI * 0.9) * (1.0 - 0.36 * v);
  const bloomWidthProfile =
    Math.pow(Math.sin(clamp(v, 0.02, 1.0) * Math.PI * 0.74), 0.68) *
    (0.32 + 0.78 * smoothstep(0.0, 0.5, v));
  const widthProfile = lerp(budWidthProfile, bloomWidthProfile, openAmount);

  // Classic gentle heart/pointed rose petal top contour
  const topArch = 1.0 + 0.03 * Math.cos(u * Math.PI) - 0.045 * Math.exp(-u * u * 18.0) * smoothstep(0.75, 1.0, v);

  // Subtle broad organic petal wave along upper rim
  const ruffleFactor = smoothstep(0.55, 1.0, v) * openAmount;
  const ruffle =
    Math.sin(u * Math.PI * spec.ruffleFreq + spec.seed * 6.283) *
    spec.ruffleAmp *
    ruffleFactor;

  const halfW = spec.width * 0.5 * widthProfile * lerp(0.52, 1.0, openAmount);
  // Subtle organic asymmetry so petals feel grown, not stamped
  const localX = u * halfW + spec.asymBias * Math.sin(v * Math.PI) * 0.06 * openAmount;

  // Tapered teardrop rosebud closure
  const budBelly = Math.sin(v * Math.PI) * (0.14 + 0.11 * spec.layerNorm);
  const budConverge = -Math.pow(v, 1.52) * (0.38 + 0.34 * spec.layerNorm);
  const budShape = (1.0 - openAmount) * (budBelly + budConverge - 0.09 * absU * absU * v);

  // Deep spoon-shaped bowl across width & length
  const cup = -spec.cupDepth * (1.0 - u * u * 0.85) * Math.sin(v * Math.PI * 0.88);

  // Velvet lip curl: gentle outward curl on top rim without plunging tips below petal base
  const upperMask = Math.pow(smoothstep(0.62, 1.0, v), 1.65);
  const cornerMask = smoothstep(0.42, 0.96, absU) * smoothstep(0.58, 0.98, v);
  const curl =
    openAmount *
    (spec.curlBack * upperMask * (0.72 + 0.28 * (1.0 - absU)) +
      spec.cornerCurl * cornerMask);

  const heightScaled = spec.height * lerp(0.84, 1.0, openAmount);
  const localY = heightScaled * v * topArch - curl * 0.18;
  const localZ = cup + curl + budShape + ruffle;

  const tilt = lerp(spec.budTilt, spec.bloomTilt, openAmount);
  const cosT = Math.cos(tilt);
  const sinT = Math.sin(tilt);

  const tiltedY = localY * cosT - localZ * sinT;
  const tiltedZ = localY * sinT + localZ * cosT;

  // Helical spiral wrap strongest in the inner core heart
  const twist = spec.spiralTwist * lerp(1.0, 0.65, openAmount) * v;
  const cosTw = Math.cos(twist);
  const sinTw = Math.sin(twist);
  const rx = localX * cosTw - tiltedZ * sinTw;
  const rz = localX * sinTw + tiltedZ * cosTw;

  const radialOffset = lerp(spec.baseRadius * 0.36, spec.baseRadius, openAmount);
  const px = rx;
  const py = spec.baseY + tiltedY;
  const pz = radialOffset + rz;

  const cosA = Math.cos(spec.angle);
  const sinA = Math.sin(spec.angle);
  outPos.set(px * cosA + pz * sinA, py, -px * sinA + pz * cosA);
  return outPos;
}

function computeSurfaceFrame(
  evalFn: (u: number, v: number, target: THREE.Vector3) => THREE.Vector3,
  u: number,
  v: number,
  posOut: THREE.Vector3,
  quatOut: THREE.Quaternion,
  flipTangentOrder = false
) {
  const eps = 0.004;
  const p = evalFn(u, v, posOut);
  const pu = evalFn(u + eps, v, new THREE.Vector3());
  const pv = evalFn(u, v + eps, new THREE.Vector3());

  const tangentU = pu.sub(p);
  const tangentV = pv.sub(p);

  if (tangentU.lengthSq() < 1e-9) tangentU.set(1, 0, 0);
  if (tangentV.lengthSq() < 1e-9) tangentV.set(0, 1, 0);

  tangentU.normalize();
  tangentV.normalize();

  const normal = new THREE.Vector3().crossVectors(tangentU, tangentV).normalize();
  const primaryX = flipTangentOrder ? tangentV : tangentU;
  const orthoY = new THREE.Vector3().crossVectors(normal, primaryX).normalize();
  const mat = new THREE.Matrix4().makeBasis(primaryX, orthoY, normal);
  quatOut.setFromRotationMatrix(mat);
}

export function createStemCurve(): THREE.CatmullRomCurve3 {
  return new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.0, -0.24, 0.0),
    new THREE.Vector3(0.04, -0.88, 0.03),
    new THREE.Vector3(-0.10, -1.65, 0.07),
    new THREE.Vector3(-0.05, -2.48, -0.02),
    new THREE.Vector3(0.10, -3.32, -0.06),
  ]);
}

function evalLeafSurface(
  side: 1 | -1,
  attachPoint: THREE.Vector3,
  u: number,
  v: number,
  openAmount: number,
  outPos: THREE.Vector3
): THREE.Vector3 {
  const widthProfile =
    Math.sin(Math.pow(clamp(v, 0.01, 1.0), 0.78) * Math.PI) *
    (1.0 - 0.16 * v);

  const serration = 1.0 + 0.035 * Math.sin(v * 24.0) * smoothstep(0.15, 0.9, v);
  const leafLen = 1.52;
  const leafMaxHalfW = 0.56;

  const localX = u * leafMaxHalfW * widthProfile * serration * (0.2 + 0.8 * openAmount);
  const archOut = v * leafLen;
  const droop = -0.36 * Math.pow(v, 1.95) + 0.18 * Math.sin(v * Math.PI);
  const midribFold = Math.abs(u) * 0.11 * widthProfile;
  const wave = Math.sin(u * Math.PI * 1.4 + v * 3.5) * 0.02 * smoothstep(0.2, 1.0, v);

  const localY = droop + midribFold + wave;
  const localZ = localX;

  // Compensate for gentle turntable rotation so both leaves display broad arched blades cleanly at hero portrait
  const yaw = side === 1 ? -0.42 : Math.PI - 0.62;
  const pitch = lerp(-1.05, 0.28, openAmount);

  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);
  const px0 = archOut * cosP - localY * sinP;
  const py0 = archOut * sinP + localY * cosP;
  const pz0 = localZ;

  // Keep roll gentle so upper surface of both leaves stays clearly visible to the camera
  const roll = side * 0.16;
  const cosR = Math.cos(roll);
  const sinR = Math.sin(roll);
  const ry = py0 * cosR - pz0 * sinR;
  const rz = py0 * sinR + pz0 * cosR;

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  outPos.set(
    attachPoint.x + px0 * cosY + rz * sinY,
    attachPoint.y + ry,
    attachPoint.z - px0 * sinY + rz * cosY
  );
  return outPos;
}

function evalSepalSurface(
  sepalIndex: number,
  u: number,
  v: number,
  openAmount: number,
  outPos: THREE.Vector3
): THREE.Vector3 {
  const angle = (sepalIndex / 5) * Math.PI * 2 + 0.25;
  const widthProfile = Math.pow(1.0 - v, 0.72) * Math.sin(clamp(v * 0.85 + 0.15, 0, 1) * Math.PI);
  const halfW = 0.22 * widthProfile + 0.015 * (1.0 - v);
  const len = 1.12;

  const localX = u * halfW;
  const budTilt = 0.28;
  const bloomTilt = 1.64;
  const tilt = lerp(budTilt, bloomTilt, openAmount);

  const curve = lerp(
    -0.22 * v * v,
    0.22 * Math.sin(v * Math.PI) - 0.25 * v * v * v,
    openAmount
  );

  const localY = v * len;
  const localZ = curve - (1.0 - u * u) * 0.04;

  const cosT = Math.cos(tilt);
  const sinT = Math.sin(tilt);
  const ty = localY * cosT - localZ * sinT;
  const tz = localY * sinT + localZ * cosT;

  const radialBase = lerp(0.26, 0.24, openAmount);
  const px = localX;
  const py = -0.24 + ty;
  const pz = radialBase + tz;

  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  outPos.set(px * cosA + pz * sinA, py, -px * sinA + pz * cosA);
  return outPos;
}

export function buildRoseGeometryBuffers(
  atlasEntries: PhraseAtlasEntry[]
): RoseGeometryData {
  const rand = createRng(22186);
  const numLangs = atlasEntries.length;

  const base = createBufferSet(BASE_INSTANCES);
  const petals = createBufferSet(PETAL_INSTANCES);
  const metadata: RoseInstanceMetadata[] = new Array(TOTAL_INSTANCES);

  let basePtr = 0;
  let petalPtr = 0;
  let metaPtr = 0;

  const tmpBudPos = new THREE.Vector3();
  const tmpBloomPos = new THREE.Vector3();
  const tmpBudQuat = new THREE.Quaternion();
  const tmpBloomQuat = new THREE.Quaternion();
  const tmpColor = new THREE.Color();
  const tmpBudCol = new THREE.Color();

  const pickLanguage = (idx: number): PhraseAtlasEntry => {
    const shuffled = (idx * 73 + Math.floor(rand() * 19)) % numLangs;
    return atlasEntries[shuffled];
  };

  const writeToSet = (
    buf: PackedAttributeBuffers,
    idx: number,
    entry: PhraseAtlasEntry,
    qScale: number,
    pBud: THREE.Vector3,
    qBud: THREE.Quaternion,
    pBloom: THREE.Vector3,
    qBloom: THREE.Quaternion,
    colMature: THREE.Color,
    colBud: THREE.Color,
    layerN: number,
    gDelay: number,
    bDelay: number,
    pType: number
  ) => {
    buf.uvRect[idx * 4] = entry.uvRect[0];
    buf.uvRect[idx * 4 + 1] = entry.uvRect[1];
    buf.uvRect[idx * 4 + 2] = entry.uvRect[2];
    buf.uvRect[idx * 4 + 3] = entry.uvRect[3];

    const r = rand();
    if (r < 0.055) {
      const side = rand() < 0.5 ? -1 : 1;
      buf.scatterPosScale[idx * 4] = side * lerp(3.2, 11.2, rand());
      buf.scatterPosScale[idx * 4 + 1] = lerp(-2.2, 2.8, rand());
      buf.scatterPosScale[idx * 4 + 2] = lerp(3.4, 5.8, rand());
    } else {
      const angle = Math.atan2(pBud.z, pBud.x) + (rand() - 0.5) * 2.4;
      const radius = lerp(4.0, 15.5, Math.pow(rand(), 0.72));
      buf.scatterPosScale[idx * 4] = Math.cos(angle) * radius * 1.35 + (rand() - 0.5) * 2.8;
      buf.scatterPosScale[idx * 4 + 1] =
        pBud.y * 0.7 + (rand() - 0.5) * (pType === PART_PETAL ? 4.8 : 5.5) + (pType === PART_PETAL ? 0.35 : -0.8);
      buf.scatterPosScale[idx * 4 + 2] = Math.sin(angle) * radius * 0.95;
    }
    buf.scatterPosScale[idx * 4 + 3] = qScale;

    buf.budPosAspect[idx * 4] = pBud.x;
    buf.budPosAspect[idx * 4 + 1] = pBud.y;
    buf.budPosAspect[idx * 4 + 2] = pBud.z;
    buf.budPosAspect[idx * 4 + 3] = entry.aspect;

    buf.budRot[idx * 4] = qBud.x;
    buf.budRot[idx * 4 + 1] = qBud.y;
    buf.budRot[idx * 4 + 2] = qBud.z;
    buf.budRot[idx * 4 + 3] = qBud.w;

    buf.bloomPosLayer[idx * 4] = pBloom.x;
    buf.bloomPosLayer[idx * 4 + 1] = pBloom.y;
    buf.bloomPosLayer[idx * 4 + 2] = pBloom.z;
    buf.bloomPosLayer[idx * 4 + 3] = layerN;

    buf.bloomRot[idx * 4] = qBloom.x;
    buf.bloomRot[idx * 4 + 1] = qBloom.y;
    buf.bloomRot[idx * 4 + 2] = qBloom.z;
    buf.bloomRot[idx * 4 + 3] = qBloom.w;

    buf.colorPart[idx * 4] = colMature.r;
    buf.colorPart[idx * 4 + 1] = colMature.g;
    buf.colorPart[idx * 4 + 2] = colMature.b;
    buf.colorPart[idx * 4 + 3] = pType;

    buf.budColorSeed[idx * 4] = colBud.r;
    buf.budColorSeed[idx * 4 + 1] = colBud.g;
    buf.budColorSeed[idx * 4 + 2] = colBud.b;
    buf.budColorSeed[idx * 4 + 3] = rand();

    buf.timing[idx * 2] = gDelay;
    buf.timing[idx * 2 + 1] = bDelay;

    metadata[metaPtr++] = {
      languageIndex: entry.index,
      partType: pType,
      bloomPos: pBloom.clone(),
    };
  };

  // =========================================================================
  // 1. 52 SCULPTED ROSE PETALS (19,200 instances, Fibonacci 137.508°)
  // =========================================================================
  const NUM_PETALS = 52;
  const GOLDEN_ANGLE = 137.50776405 * (Math.PI / 180);
  const petalSpecs: PetalSpec[] = [];
  const petalWeights: number[] = [];

  for (let i = 0; i < NUM_PETALS; i++) {
    const t = i / (NUM_PETALS - 1);
    const angle = i * GOLDEN_ANGLE;

    const baseRadius = lerp(0.04, 0.46, Math.pow(t, 1.15));
    // Step baseY cleanly so petals cradle upward like a sculptural rose chalice
    const baseY = lerp(0.16, -0.16, Math.pow(t, 0.88));
    const width = lerp(0.44, 1.78, Math.pow(t, 0.66));
    const height = lerp(1.02, 1.88, Math.pow(t, 0.56));

    const budTilt = lerp(0.04, 0.22, t);
    // Upward-cupped garden rose proportions: inner spiral (0.12..0.38), mid-crown (0.40..0.72), outer petals (0.74..0.98 rad = 56 deg!)
    const bloomTilt = lerp(0.12, 0.98, Math.pow(t, 0.86));
    const cupDepth = lerp(0.16, 0.30, Math.sin(t * Math.PI * 0.85));
    const curlBack = lerp(0.03, 0.24, smoothstep(0.25, 1.0, t));
    const cornerCurl = lerp(0.01, 0.16, smoothstep(0.30, 1.0, t));
    const ruffleFreq = lerp(0.8, 1.4, t);
    const ruffleAmp = lerp(0.005, 0.028, smoothstep(0.35, 1.0, t));
    const spiralTwist = lerp(0.55, 0.04, smoothstep(0.0, 0.42, t));
    const asymBias = (rand() - 0.5) * 1.4;

    const spec: PetalSpec = {
      index: i,
      layerNorm: t,
      angle,
      baseRadius,
      baseY,
      width,
      height,
      budTilt,
      bloomTilt,
      cupDepth,
      curlBack,
      cornerCurl,
      ruffleFreq,
      ruffleAmp,
      spiralTwist,
      asymBias,
      seed: rand(),
    };
    petalSpecs.push(spec);
    petalWeights.push((0.46 + 0.54 * t) * width * height);
  }

  const totalWeight = petalWeights.reduce((a, b) => a + b, 0);
  const petalCounts = petalWeights.map((w) => Math.floor((w / totalWeight) * PETAL_INSTANCES));
  let remainder = PETAL_INSTANCES - petalCounts.reduce((a, b) => a + b, 0);
  for (let i = NUM_PETALS - 1; remainder > 0; i = (i - 1 + NUM_PETALS) % NUM_PETALS) {
    petalCounts[i]++;
    remainder--;
  }

  for (let pIdx = 0; pIdx < NUM_PETALS; pIdx++) {
    const spec = petalSpecs[pIdx];
    const count = petalCounts[pIdx];
    const tLayer = spec.layerNorm;

    // COHESIVE PETAL-BY-PETAL BLOOM CASCADE:
    // Outermost petal (pIdx = 51) has delay = 0.0 -> peels open FIRST;
    // Every successive petal inward opens sequentially one-by-one up to innermost core (delay = 0.78)!
    const petalCohesiveDelay = ((NUM_PETALS - 1 - pIdx) / (NUM_PETALS - 1)) * 0.78;

    // Reserve ~16% of instances on each petal to trace its crisp luminous perimeter contour!
    const rimCount = Math.max(18, Math.round(count * 0.16));
    const bodyCount = count - rimCount;

    const addPetalInstance = (u: number, v: number, isRim: boolean) => {
      const entry = pickLanguage(petalPtr);

      computeSurfaceFrame(
        (uu, vv, out) => evalPetalSurface(spec, uu, vv, 0.0, out),
        u,
        v,
        tmpBudPos,
        tmpBudQuat
      );
      computeSurfaceFrame(
        (uu, vv, out) => evalPetalSurface(spec, uu, vv, 1.0, out),
        u,
        v,
        tmpBloomPos,
        tmpBloomQuat
      );

      // Strong per-petal base-shadow to luminous-rim gradient so each petal reads distinctly!
      const vShadow = smoothstep(0.05, 0.55, v);
      const edgeRim = isRim ? 1.0 : smoothstep(0.62, 1.0, v) * (0.5 + 0.5 * Math.abs(u));

      if (tLayer < 0.30) {
        tmpColor
          .copy(C_VELVET_SHADOW)
          .lerp(C_DEEP_CRIMSON, vShadow * 0.82)
          .lerp(C_WINE_BURGUNDY, (tLayer / 0.30) * vShadow)
          .lerp(C_RICH_ROSE, edgeRim * 0.72);
      } else if (tLayer < 0.66) {
        const midT = (tLayer - 0.30) / 0.36;
        tmpColor
          .copy(C_DEEP_CRIMSON)
          .lerp(C_VIBRANT_MAGENTA, 0.32 + 0.68 * vShadow)
          .lerp(C_DUSTY_BLUSH, midT * vShadow)
          .lerp(C_PASTEL_PINK, edgeRim * 0.78);
      } else {
        const outT = (tLayer - 0.66) / 0.34;
        tmpColor
          .copy(C_WINE_BURGUNDY)
          .lerp(C_RICH_ROSE, 0.38 + 0.62 * vShadow)
          .lerp(C_PASTEL_PINK, (0.42 + 0.58 * outT) * vShadow)
          .lerp(C_PEACH_BLUSH, edgeRim * 0.78)
          .lerp(C_WHITE_ROSE, isRim ? 0.65 * outT : smoothstep(0.84, 1.0, v) * outT * 0.48);
      }

      if (isRim) {
        tmpColor.lerp(tLayer < 0.32 ? C_PASTEL_PINK : C_WHITE_ROSE, 0.38 + 0.35 * tLayer);
      }

      tmpBudCol
        .copy(C_BUD_NEON_DEEP)
        .lerp(C_BUD_HOT_PINK, (0.3 + 0.7 * tLayer) * vShadow)
        .lerp(C_BUD_LIGHT_NEON, edgeRim * 0.62);

      const baseQScale = isRim
        ? lerp(0.030, 0.044, tLayer) * (0.9 + 0.2 * rand())
        : lerp(0.036, 0.052, tLayer) * (0.85 + 0.3 * rand());

      const isCoreSeed = tLayer < 0.25 && rand() < 0.55;
      const gDelay = isCoreSeed ? rand() * 0.08 : lerp(0.06, 0.76, Math.pow(rand(), 0.9));

      writeToSet(
        petals,
        petalPtr++,
        entry,
        baseQScale,
        tmpBudPos,
        tmpBudQuat,
        tmpBloomPos,
        tmpBloomQuat,
        tmpColor,
        tmpBudCol,
        tLayer,
        clamp(gDelay, 0, 0.85),
        petalCohesiveDelay,
        PART_PETAL
      );
    };

    // 1a. Luminous sculpted perimeter trace (upper edge & side curves)
    for (let k = 0; k < rimCount; k++) {
      const frac = (k + 0.5) / rimCount;
      if (frac < 0.68) {
        // Upper lip rim arc u in [-0.95..0.95], v near 0.96
        const u = lerp(-0.95, 0.95, frac / 0.68) + (rand() - 0.5) * 0.02;
        const v = lerp(0.92, 0.985, rand());
        addPetalInstance(clamp(u, -0.96, 0.96), v, true);
      } else {
        // Side curved margins hugging each petal's silhouette
        const side = k % 2 === 0 ? -1 : 1;
        const v = lerp(0.35, 0.94, ((frac - 0.68) / 0.32));
        const u = side * lerp(0.87, 0.95, rand());
        addPetalInstance(u, v, true);
      }
    }

    // 1b. Organic curved interior body fill (staggered per-column so adjacent petals never form uniform horizontal stripes)
    const numRows = Math.max(9, Math.round(Math.sqrt(bodyCount * 0.82)));
    let placedBody = 0;

    for (let r = 0; r < numRows && placedBody < bodyCount; r++) {
      const remainingRows = numRows - r;
      const remainingCount = bodyCount - placedBody;

      const rowV = (r + 0.5) / numRows;
      const rowWeight = 0.45 + 0.55 * Math.sin(clamp(rowV, 0.05, 0.95) * Math.PI * 0.78);
      const avgPerRow = remainingCount / remainingRows;
      const cols =
        r === numRows - 1
          ? remainingCount
          : Math.max(
              2,
              Math.min(
                remainingCount - (remainingRows - 1) * 2,
                Math.round(avgPerRow * (0.75 + 0.45 * rowWeight))
              )
            );

      for (let c = 0; c < cols && placedBody < bodyCount; c++) {
        const uFrac = cols === 1 ? 0.5 : (c + 0.5) / cols;
        const u = clamp((uFrac * 2 - 1) * 0.90 + (rand() - 0.5) * 0.06, -0.94, 0.94);
        // Stagger v smoothly across columns + petal seed to break horizontal striping
        const colStagger = ((c % 2) * 0.45 - 0.22 + (rand() - 0.5) * 0.65) / numRows;
        const v = clamp(rowV * 0.92 + 0.04 + colStagger, 0.04, 0.93);
        addPetalInstance(u, v, false);
        placedBody++;
      }
    }
  }

  // =========================================================================
  // 2. FIVE CALYX SEPALS (650 instances = 5 x 130)
  // =========================================================================
  const perSepal = SEPAL_INSTANCES / 5;
  for (let s = 0; s < 5; s++) {
    for (let i = 0; i < perSepal; i++) {
      const v = clamp((i + rand()) / perSepal, 0.04, 0.98);
      const u = clamp((rand() * 2 - 1) * 0.92, -0.94, 0.94);
      const entry = pickLanguage(basePtr);

      computeSurfaceFrame(
        (uu, vv, out) => evalSepalSurface(s, uu, vv, 0.0, out),
        u,
        v,
        tmpBudPos,
        tmpBudQuat,
        true
      );
      computeSurfaceFrame(
        (uu, vv, out) => evalSepalSurface(s, uu, vv, 1.0, out),
        u,
        v,
        tmpBloomPos,
        tmpBloomQuat,
        true
      );

      tmpColor
        .copy(C_GREEN_DEEP)
        .lerp(C_GREEN_EMERALD, 0.35 + 0.65 * smoothstep(0.0, 0.45, v))
        .lerp(C_GREEN_BRIGHT, 0.25 + 0.45 * v)
        .lerp(C_GREEN_MINT, smoothstep(0.6, 1.0, v) * 0.58);

      tmpBudCol.copy(C_GREEN_EMERALD).lerp(C_GREEN_BRIGHT, v * 0.6);

      writeToSet(
        base,
        basePtr++,
        entry,
        lerp(0.034, 0.024, v) * (0.86 + 0.25 * rand()),
        tmpBudPos,
        tmpBudQuat,
        tmpBloomPos,
        tmpBloomQuat,
        tmpColor,
        tmpBudCol,
        0.95,
        lerp(0.55, 0.85, v * 0.6 + rand() * 0.4),
        0.08 + v * 0.14,
        PART_SEPAL
      );
    }
  }

  // =========================================================================
  // 3. CURVED S-STEM (1,236 instances)
  // =========================================================================
  const stemCurve = createStemCurve();
  const stemRingRows = 103;
  const stemRingCols = 12;

  for (let r = 0; r < stemRingRows; r++) {
    const tStem = (r + 0.5) / stemRingRows;
    const center = stemCurve.getPoint(tStem);
    const tangent = stemCurve.getTangent(tStem).normalize();

    const refUp = new THREE.Vector3(0, 0, 1);
    const binormal = new THREE.Vector3().crossVectors(tangent, refUp).normalize();
    const normalBase = new THREE.Vector3().crossVectors(binormal, tangent).normalize();

    const receptacleBulge = 0.095 * Math.exp(-Math.pow((tStem - 0.04) / 0.045, 2));
    const radius = lerp(0.118, 0.082, tStem) + receptacleBulge;

    for (let c = 0; c < stemRingCols; c++) {
      const theta =
        ((c + (r % 2) * 0.5) / stemRingCols) * Math.PI * 2 +
        tStem * 4.2 +
        (rand() - 0.5) * 0.14;
      const cosTh = Math.cos(theta);
      const sinTh = Math.sin(theta);

      const radialDir = new THREE.Vector3()
        .addScaledVector(normalBase, cosTh)
        .addScaledVector(binormal, sinTh)
        .normalize();

      tmpBloomPos.copy(center).addScaledVector(radialDir, radius);

      const circDir = new THREE.Vector3().crossVectors(radialDir, tangent).normalize();
      const upDir = new THREE.Vector3().crossVectors(radialDir, circDir).normalize();
      const mat = new THREE.Matrix4().makeBasis(circDir, upDir, radialDir);
      tmpBloomQuat.setFromRotationMatrix(mat);

      tmpBudPos.set(radialDir.x * 0.06, -0.16 - tStem * 0.25, radialDir.z * 0.06);
      tmpBudQuat.copy(tmpBloomQuat);

      tmpColor
        .copy(C_GREEN_EMERALD)
        .lerp(C_GREEN_BRIGHT, 0.35 + 0.45 * (Math.sin(theta * 2.0 + tStem * 6.0) * 0.5 + 0.35))
        .lerp(C_GREEN_MINT, (1.0 - tStem) * 0.32 + rand() * 0.16);
      tmpBudCol.copy(tmpColor).lerp(C_GREEN_MINT, 0.3);

      const entry = pickLanguage(basePtr);
      writeToSet(
        base,
        basePtr++,
        entry,
        lerp(0.036, 0.029, tStem) * (0.9 + 0.22 * rand()),
        tmpBudPos,
        tmpBudQuat,
        tmpBloomPos,
        tmpBloomQuat,
        tmpColor,
        tmpBudCol,
        1.0,
        clamp(0.45 + tStem * 0.45 + (rand() - 0.5) * 0.06, 0.35, 0.96),
        tStem * 0.25,
        PART_STEM
      );
    }
  }

  // =========================================================================
  // 4. TWO GRACEFUL ARCHED LEAVES (1,100 instances = 2 x 550)
  // =========================================================================
  const perLeaf = LEAF_INSTANCES / 2;
  const leafConfigs: Array<{ side: 1 | -1; stemT: number }> = [
    { side: 1, stemT: 0.36 },
    { side: -1, stemT: 0.60 },
  ];

  for (const cfg of leafConfigs) {
    const attach = stemCurve.getPoint(cfg.stemT);
    const cols = 11;
    const rowsPerLane = perLeaf / cols; // 50

    for (let c = 0; c < cols; c++) {
      const laneU = ((c + 0.5) / cols) * 2 - 1;
      const isEdgeOrMidrib = c === 0 || c === cols - 1 || c === Math.floor(cols / 2);

      for (let r = 0; r < rowsPerLane; r++) {
        const v = clamp((r + (c % 2) * 0.5 + (rand() - 0.5) * 0.5) / rowsPerLane, 0.03, 0.98);
        const u = clamp(laneU + (rand() - 0.5) * (isEdgeOrMidrib ? 0.5 / cols : 1.5 / cols), -0.96, 0.96);
        const entry = pickLanguage(basePtr);

        computeSurfaceFrame(
          (uu, vv, out) => evalLeafSurface(cfg.side, attach, uu, vv, 0.0, out),
          u,
          v,
          tmpBudPos,
          tmpBudQuat,
          true
        );
        computeSurfaceFrame(
          (uu, vv, out) => evalLeafSurface(cfg.side, attach, uu, vv, 1.0, out),
          u,
          v,
          tmpBloomPos,
          tmpBloomQuat,
          true
        );

        const veinFactor = Math.exp(-Math.abs(u) * 3.5) * 0.5 + smoothstep(0.55, 1.0, v) * 0.5;
        tmpColor
          .copy(C_GREEN_EMERALD)
          .lerp(C_GREEN_BRIGHT, 0.42 + 0.35 * v)
          .lerp(C_GREEN_MINT, veinFactor * 0.65)
          .lerp(C_GREEN_PALE, isEdgeOrMidrib ? 0.55 : smoothstep(0.72, 1.0, v) * 0.4);
        tmpBudCol.copy(tmpColor).lerp(C_GREEN_BRIGHT, 0.3);

        writeToSet(
          base,
          basePtr++,
          entry,
          lerp(0.035, 0.025, v * 0.65) * (0.88 + 0.24 * rand()),
          tmpBudPos,
          tmpBudQuat,
          tmpBloomPos,
          tmpBloomQuat,
          tmpColor,
          tmpBudCol,
          1.0,
          clamp(0.58 + cfg.stemT * 0.28 + v * 0.14, 0.5, 0.98),
          clamp(0.08 + cfg.stemT * 0.18 + v * 0.22, 0.05, 0.55),
          PART_LEAF
        );
      }
    }
  }

  return {
    base,
    petals,
    metadata,
  };
}
