import "@fontsource/space-grotesk/600.css";
import "@fontsource/space-grotesk/700.css";
import "./style.css";

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";

import { LANGUAGES } from "./rose/data/languages";
import { createLanguageTextAtlas } from "./rose/graphics/textAtlas";
import { buildRoseGeometryBuffers, PART_PETAL } from "./rose/graphics/roseGeometry";
import { createRoseMaterial } from "./rose/graphics/roseShaders";
import { evaluateTimeline, sampleCameraCurve } from "./rose/graphics/timeline";
import { updateUI, buildLog } from "./ui.js";

// ---------------------------------------------------------------- timeline
// 0 → 20s    bud, stem, bloom, macro and orbit
// 20 → 29.7  "read": the camera zooms onto real words on the petals, one language at a time
// 29.7 → 35  pull back to the full rose, quote, hold
// then (live page only) explore mode: orbit, zoom, search any language
const SPOT_LANGS = ["Tamil", "Hindi", "Korean", "Arabic", "French"];
const SPOT_START = 20.2;
const SPOT_DUR = 1.9;
const SPOT_END = SPOT_START + SPOT_LANGS.length * SPOT_DUR;
const ROSE_END = 20.0; // rose animation is fully settled by here
const DURATION = 35.0;

const QS = new URLSearchParams(location.search);
const RENDER_MODE = QS.has("render");
const FULL = !RENDER_MODE && !QS.has("reel");
if (RENDER_MODE) document.body.classList.add("render");
if (FULL) document.body.classList.add("full");
// phones / tablets: touch input, small or portrait screens, weaker GPUs, tighter memory
const MOBILE = !RENDER_MODE && (matchMedia("(pointer: coarse)").matches || Math.min(screen.width, screen.height) < 600);
if (MOBILE) document.body.classList.add("mobile");

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = (a, b, x) => { const k = clamp01((x - a) / (b - a)); return k * k * (3 - 2 * k); };

// Critically damped spring (Unity-style SmoothDamp) on a Vector3. Unlike a plain lerp it keeps
// velocity continuous, so the camera eases in and out instead of jerking when its goal changes.
function smoothDamp(cur, target, vel, smoothTime, dt) {
  const omega = 2 / Math.max(1e-4, smoothTime);
  const x = omega * dt;
  const e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  for (const c of ["x", "y", "z"]) {
    const change = cur[c] - target[c];
    const temp = (vel[c] + omega * change) * dt;
    vel[c] = (vel[c] - omega * temp) * e;
    cur[c] = target[c] + (change + temp) * e;
  }
}
const fold = (s) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

// ---------------------------------------------------------------- spotlight phrases
function phraseTexture(lang) {
  const fs = 150;
  const c = document.createElement("canvas");
  const ctx = c.getContext("2d");
  ctx.font = `500 ${fs}px ${lang.fontFamily}`;
  const textW = Math.ceil(ctx.measureText(lang.phrase).width);
  const padX = 260, H = Math.round(fs * 3.0);
  c.width = textW + padX * 2; c.height = H;
  // soft dark backing so the phrase reads over bright petals
  ctx.filter = "blur(46px)";
  ctx.fillStyle = "rgba(6, 1, 4, 0.9)";
  ctx.fillRect(padX * 0.55, H * 0.2, c.width - padX * 1.1, H * 0.6);
  ctx.filter = "none";
  ctx.font = `500 ${fs}px ${lang.fontFamily}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.direction = lang.rtl ? "rtl" : "ltr";
  ctx.shadowColor = "rgba(255, 70, 135, 1)";
  ctx.shadowBlur = 34;
  ctx.fillStyle = "#fff";
  ctx.fillText(lang.phrase, c.width / 2, H * 0.53);
  ctx.shadowBlur = 0;
  ctx.fillText(lang.phrase, c.width / 2, H * 0.53);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return { tex, aspect: c.width / H, textFrac: textW / c.width, textH: (fs * 1.25) / H };
}

// Builds a glowing phrase on a real word of `langIndex`, preferring petals near azimuth `wantAz` (rose-local).
function makeSpot(metadata, roseGroup, langIndex, wantAz) {
  const lang = LANGUAGES[langIndex];
  const pick = (strict) => {
    let best = null, bestScore = -Infinity;
    for (const m of metadata) {
      if (m.languageIndex !== langIndex) continue;
      if (strict && m.partType !== PART_PETAL) continue;
      const p = m.bloomPos;
      const rh = Math.hypot(p.x, p.z);
      if (strict && (p.y < -0.1 || rh < 0.6)) continue;
      let d = Math.abs(Math.atan2(p.z, p.x) - wantAz) % (Math.PI * 2);
      if (d > Math.PI) d = Math.PI * 2 - d;
      const score = rh * 0.8 + p.y * 0.3 - d * 0.7;
      if (score > bestScore) { bestScore = score; best = p; }
    }
    return best;
  };
  const best = pick(true) || pick(false) || new THREE.Vector3(1, 0.5, 0);
  const normal = new THREE.Vector3(best.x, 0, best.z);
  if (normal.lengthSq() < 1e-6) normal.set(1, 0, 0);
  normal.normalize();
  normal.y = 0.45;
  normal.normalize();
  const { tex, aspect, textFrac, textH } = phraseTexture(lang);
  // text spans 0.5 units wide, unless it is short and would get too tall
  let tw = 0.5;
  const th = (tw / textFrac / aspect) * textH;
  if (th > 0.15) tw *= 0.15 / th;
  const w = tw / textFrac, h = w / aspect;
  const frame = tw / 0.43; // camera distance that fills ~70% of the width
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, color: new THREE.Color("#ffe3ec"), opacity: 0 }),
  );
  mesh.position.copy(best).addScaledVector(normal, 0.05);
  mesh.lookAt(mesh.position.clone().add(normal));
  mesh.renderOrder = 10;
  mesh.visible = false;
  roseGroup.add(mesh);
  return { lang, langIndex, mesh, normal, frame };
}

// ---------------------------------------------------------------- scene
async function init() {
  const vp = document.getElementById("viewport");
  const size = () => [vp.clientWidth, vp.clientHeight];
  let [W, H] = size();
  const canvas = document.getElementById("gl");

  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#030305");
  const camera = new THREE.PerspectiveCamera(42, W / H, 0.02, 80);

  // canvas MSAA is useless behind the post-processing composer; the composer target is multisampled instead
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: RENDER_MODE, powerPreference: "high-performance" });
  // 1.5x is visually indistinguishable from 2x here (bloom + MSAA) but ~45% fewer pixels per frame
  let pixelRatio = RENDER_MODE ? Math.min(window.devicePixelRatio || 1, 2) : Math.min(window.devicePixelRatio || 1, MOBILE ? 1.25 : 1.5);
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(W, H, false);
  renderer.setClearColor(new THREE.Color("#030305"), 1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.96;

  // MSAA scene target: removes the edge shimmer on the thousands of tiny text quads;
  // high-DPI screens need fewer MSAA samples for the same edge quality
  const sceneTarget = new THREE.WebGLRenderTarget(W * pixelRatio, H * pixelRatio, { type: THREE.HalfFloatType, samples: MOBILE ? 0 : pixelRatio > 1.2 ? 2 : 4 });
  const composer = new EffectComposer(renderer, sceneTarget);
  composer.addPass(new RenderPass(scene, camera));
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(W, H), 0.24, 0.45, 0.62);
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());
  let bloomScale = MOBILE ? 0.5 : 1;
  const resizeAll = () => {
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(W, H, false);
    composer.setPixelRatio(pixelRatio);
    composer.setSize(W, H);
    bloomPass.setSize(Math.round(W * bloomScale), Math.round(H * bloomScale)); // bloom is blurry anyway
  };
  resizeAll();

  const roseGroup = new THREE.Group();
  scene.add(roseGroup);

  // phones get a 2048² atlas (16 MB instead of 64 MB of GPU memory); text is still sharp at phone sizes
  const atlas = await createLanguageTextAtlas(renderer, RENDER_MODE ? 6000 : 1200, MOBILE ? 2048 : 4096);
  const data = buildRoseGeometryBuffers(atlas.entries);
  const plane = new THREE.PlaneGeometry(1, 1);
  const mkGeom = (buf) => {
    const g = new THREE.InstancedBufferGeometry();
    g.index = plane.index;
    g.setAttribute("position", plane.getAttribute("position"));
    g.setAttribute("uv", plane.getAttribute("uv"));
    g.instanceCount = buf.count;
    const set = (n, a, k) => g.setAttribute(n, new THREE.InstancedBufferAttribute(a, k));
    set("aUvRect", buf.uvRect, 4);
    set("aScatterPosScale", buf.scatterPosScale, 4);
    set("aBudPosAspect", buf.budPosAspect, 4);
    set("aBudRot", buf.budRot, 4);
    set("aBloomPosLayer", buf.bloomPosLayer, 4);
    set("aBloomRot", buf.bloomRot, 4);
    set("aColorPart", buf.colorPart, 4);
    set("aBudColorSeed", buf.budColorSeed, 4);
    set("aTiming", buf.timing, 2);
    return g;
  };
  const material = createRoseMaterial(atlas.texture);
  const baseMesh = new THREE.Mesh(mkGeom(data.base), material);
  const petalMesh = new THREE.Mesh(mkGeom(data.petals), material);
  baseMesh.frustumCulled = petalMesh.frustumCulled = false;
  baseMesh.renderOrder = 0;
  petalMesh.renderOrder = 1;
  roseGroup.add(baseMesh, petalMesh);

  const spots = SPOT_LANGS.map((name, i) => {
    const s = makeSpot(data.metadata, roseGroup, LANGUAGES.findIndex((l) => l.name === name), 0.9 + i * 1.25);
    s.start = SPOT_START + i * SPOT_DUR;
    return s;
  });
  buildLog(spots.map((s) => s.lang), SPOT_START, SPOT_DUR, SPOT_END + 0.3);

  const desiredPos = new THREE.Vector3(), desiredTarget = new THREE.Vector3();
  const lookAt = new THREE.Vector3();
  const wp = new THREE.Vector3(), wn = new THREE.Vector3();
  const camVel = new THREE.Vector3(), lookVel = new THREE.Vector3();
  let lastT = null;
  let curFov = 30;
  let lastSpot = null, lastSpotS = null;

  // shots were framed for a ~0.78 (portrait card) viewport; on narrower screens (phones held upright)
  // widen the vertical FOV so the same horizontal extent stays visible and the rose is never cropped
  const DESIGN_ASPECT = 0.78;
  const setFov = (fov) => {
    const a = camera.aspect;
    if (a < DESIGN_ASPECT) {
      const h = Math.tan((fov * Math.PI) / 360) * (DESIGN_ASPECT / a);
      fov = Math.min(80, (Math.atan(h) * 360) / Math.PI);
    }
    if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
  };
  const fovAt = (t) => 30 + 12 * smooth(6.0, 9.0, t) - 8 * smooth(SPOT_END, SPOT_END + 2.5, t) + (FULL ? 4 : 0);
  // gentle sway that fades out, blended into a spin that ramps up over 2 s (the old version
  // jumped by ~0.025 rad at 16.5 s and started spinning instantly)
  const roseRotAt = (t) => {
    const wobble = Math.sin(t * 0.25) * 0.03 * (1 - smooth(14.5, 16.5, t));
    const x = t - 15.5;
    const spin = x <= 0 ? 0 : x < 2 ? (0.068 * x * x) / 4 : 0.068 * (x - 1);
    return wobble + spin;
  };

  function setUniforms(t, snap) {
    const u = material.uniforms;
    u.uTime.value = t;
    u.uGatherProgress.value = snap.gatherProgress;
    u.uStemProgress.value = snap.stemProgress;
    u.uBloomProgress.value = snap.bloomProgress;
    u.uMacroDim.value = snap.macroDim;
  }

  // ---- the scripted reel (also used frame by frame for the MP4 export)
  function renderAt(t) {
    const snap = evaluateTimeline(Math.min(t, ROSE_END));
    setUniforms(t, snap);
    roseGroup.rotation.y = roseRotAt(t);
    roseGroup.updateMatrixWorld(true);

    let lag = 0.24; // camera smoothing time (s)
    let spotInfo = null, activeS = null;
    if (t < ROSE_END) {
      sampleCameraCurve(t, desiredPos, desiredTarget);
    } else if (t < SPOT_END) {
      const i = Math.min(spots.length - 1, Math.floor((t - SPOT_START) / SPOT_DUR));
      const s = spots[Math.max(0, i)];
      const local = clamp01((t - s.start) / SPOT_DUR);
      s.mesh.getWorldPosition(wp);
      wn.copy(s.normal).transformDirection(roseGroup.matrixWorld);
      const dist = s.frame * (1.12 - 0.2 * smooth(0, 1, local));
      desiredPos.copy(wp).addScaledVector(wn, dist).add(new THREE.Vector3(0, 0.04, 0));
      desiredTarget.copy(wp);
      lag = 0.42;
    } else {
      sampleCameraCurve(25, desiredPos, desiredTarget);
      lag = 0.9;
    }

    for (const s of spots) {
      const a = smooth(s.start - 0.15, s.start + 0.45, t) * (1 - smooth(s.start + SPOT_DUR - 0.35, s.start + SPOT_DUR + 0.05, t));
      s.mesh.visible = a > 0.001;
      s.mesh.material.opacity = a;
      s.mesh.scale.setScalar(0.85 + 0.15 * a);
      if (a > 0.001 && (!spotInfo || a > spotInfo.alpha)) { spotInfo = { ...s.lang, alpha: a }; activeS = s; }
    }
    lastSpot = spotInfo;
    lastSpotS = activeS;

    const dt = lastT === null ? -1 : t - lastT;
    if (dt <= 0 || dt > 0.25) {
      camera.position.copy(desiredPos);
      lookAt.copy(desiredTarget);
      camVel.set(0, 0, 0);
      lookVel.set(0, 0, 0);
    } else {
      smoothDamp(camera.position, desiredPos, camVel, lag, dt);
      smoothDamp(lookAt, desiredTarget, lookVel, lag, dt);
    }
    lastT = t;
    curFov = fovAt(t);
    setFov(curFov);
    camera.lookAt(lookAt);

    composer.render();
    updateUI(t, snap, DURATION, { spot: spotInfo, quote: smooth(SPOT_END + 1.0, SPOT_END + 2.4, t) });
  }

  window.renderAt = renderAt;
  window.DURATION = DURATION;

  if (RENDER_MODE) {
    renderAt(0);
    window.__ready = true;
    return;
  }

  // ================================================================ live page
  const fit = () => {
    if (FULL) {
      [W, H] = size();
      camera.aspect = W / H;
      camera.updateProjectionMatrix();
      resizeAll();
    } else {
      const s = Math.min(window.innerWidth / 720, window.innerHeight / 1280);
      document.getElementById("stage").style.transform = `scale(${s})`;
    }
  };
  fit();
  window.addEventListener("resize", fit);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.minDistance = 0.35;
  controls.maxDistance = 16;
  controls.enabled = false;

  let mode = "intro"; // intro | explore
  let introT = 0;      // intro clock, advanced by clamped frame time: a hitch slows it briefly instead of skipping ahead
  let exploreT = 0;
  let shaderT0 = 0;    // shader clock at the switch to explore, so the shimmer never jumps
  let quoteFade = 1;
  let spotFade = null; // spotlight card fading out after leaving the intro
  let fadeMesh = null; // phrase mesh fading out
  let focusA = 0;
  let spinVel = 0;     // rose spin carried into explore and eased to rest
  let ff = null;       // eases an unfinished bloom to its final state when the intro is skipped
  const flyVel = new THREE.Vector3(), flyTVel = new THREE.Vector3();
  const settledSnap = evaluateTimeline(ROSE_END);
  let focus = null;        // spot currently focused in explore mode
  let flying = false;
  const flyPos = new THREE.Vector3(), flyTarget = new THREE.Vector3();
  const searchCache = new Map();

  const ui = {
    skip: document.getElementById("skip"),
    replay: document.getElementById("replay"),
    fs: document.getElementById("fs"),
    overview: document.getElementById("overview"),
    explore: document.getElementById("explore"),
    q: document.getElementById("q"),
    results: document.getElementById("results"),
  };

  function enterExplore() {
    if (mode === "explore") return;
    mode = "explore";
    // carry everything over from where the intro is right now, then ease it all to the final state
    const t = Math.min(introT, DURATION);
    const r0 = Math.min(t, ROSE_END);
    ff = r0 < ROSE_END - 1e-3 ? { from: r0, k: 0 } : null;
    spinVel = (roseRotAt(t + 0.01) - roseRotAt(t)) / 0.01;
    shaderT0 = t;
    exploreT = 0;
    quoteFade = smooth(SPOT_END + 1.0, SPOT_END + 2.4, t);
    spotFade = lastSpot ? { ...lastSpot } : null;
    for (const s of spots) if (s !== lastSpotS) s.mesh.visible = false;
    fadeMesh = lastSpotS && lastSpotS.mesh.visible ? lastSpotS.mesh : null;
    controls.target.copy(lookAt);
    camera.lookAt(lookAt);
    flyVel.copy(camVel);   // keep the camera's momentum: no stop-and-go at the hand-off
    flyTVel.copy(lookVel);
    sampleCameraCurve(25, desiredPos, desiredTarget);
    flyTo(desiredPos, desiredTarget);
    document.body.classList.add("exploring");
    if (!MOBILE) ui.q.focus({ preventScroll: true }); // on phones this would pop the keyboard over the rose
  }

  function replay() {
    if (focus) { focus.mesh.visible = false; focus = null; }
    if (fadeMesh) { fadeMesh.visible = false; fadeMesh = null; }
    mode = "intro";
    flying = false;
    controls.enabled = false;
    document.body.classList.remove("exploring");
    introT = 0;
    lastT = null;
    quoteFade = 1;
    spotFade = null;
    ff = null;
    spinVel = 0;
  }

  function flyTo(pos, target) {
    flyPos.copy(pos);
    flyTarget.copy(target);
    flying = true;
    controls.enabled = false;
  }

  function fadeOut(mesh) {
    if (fadeMesh && fadeMesh !== mesh) fadeMesh.visible = false;
    fadeMesh = mesh;
  }

  // camera goal in front of a phrase; recomputed every frame while flying so a still-spinning rose is tracked
  function focusGoal(s, outPos, outTarget) {
    roseGroup.updateMatrixWorld(true);
    s.mesh.getWorldPosition(outTarget);
    wn.copy(s.normal).transformDirection(roseGroup.matrixWorld);
    outPos.copy(outTarget).addScaledVector(wn, s.frame * 1.05);
    outPos.y += 0.04;
  }

  function overview() {
    if (focus) fadeOut(focus.mesh);
    focus = null;
    sampleCameraCurve(25, desiredPos, desiredTarget);
    flyTo(desiredPos, desiredTarget);
  }

  function focusLanguage(langIndex) {
    if (mode !== "explore") enterExplore();
    if (focus) fadeOut(focus.mesh);
    // choose a word on the side of the rose currently facing the camera, for a short flight
    const local = roseGroup.worldToLocal(camera.position.clone());
    const wantAz = Math.atan2(local.z, local.x);
    const key = `${langIndex}:${Math.round(wantAz * 2)}`;
    let s = searchCache.get(key);
    if (!s) { s = makeSpot(data.metadata, roseGroup, langIndex, wantAz); searchCache.set(key, s); }
    if (fadeMesh === s.mesh) fadeMesh = null;
    if (focus !== s) { focusA = 0; s.mesh.material.opacity = 0; }
    focus = s;
    s.mesh.visible = true;
    focusGoal(s, flyPos, flyTarget);
    flying = true;
    controls.enabled = false;
    ui.results.innerHTML = "";
    ui.q.value = s.lang.name;
    ui.q.blur();
  }

  // ---- search
  let active = 0;
  function renderResults() {
    const q = fold(ui.q.value.trim());
    if (!q) { ui.results.innerHTML = ""; return; }
    const hits = LANGUAGES.map((l, i) => ({ l, i }))
      .filter(({ l }) => fold(l.name).includes(q) || fold(l.phrase).includes(q))
      .sort((a, b) => fold(a.l.name).indexOf(q) - fold(b.l.name).indexOf(q))
      .slice(0, 7);
    active = Math.min(active, Math.max(0, hits.length - 1));
    ui.results.innerHTML = hits.length
      ? hits.map(({ l, i }, k) => `<button data-i="${i}" class="${k === active ? "act" : ""}"><span>${l.name}</span><em style="font-family:${l.fontFamily.replace(/"/g, "'")}" dir="${l.rtl ? "rtl" : "ltr"}">${l.phrase}</em></button>`).join("")
      : `<div class="none">no language found</div>`;
  }
  ui.q.addEventListener("input", () => { active = 0; renderResults(); });
  ui.q.addEventListener("focus", renderResults);
  ui.q.addEventListener("keydown", (e) => {
    const btns = [...ui.results.querySelectorAll("button")];
    if (e.key === "ArrowDown") { active = Math.min(btns.length - 1, active + 1); renderResults(); e.preventDefault(); }
    else if (e.key === "ArrowUp") { active = Math.max(0, active - 1); renderResults(); e.preventDefault(); }
    else if (e.key === "Enter" && btns[active]) focusLanguage(+btns[active].dataset.i);
    else if (e.key === "Escape") { ui.q.value = ""; ui.results.innerHTML = ""; ui.q.blur(); overview(); }
    e.stopPropagation();
  });
  ui.results.addEventListener("mousedown", (e) => {
    const b = e.target.closest("button");
    if (b) { e.preventDefault(); focusLanguage(+b.dataset.i); }
  });

  ui.skip.addEventListener("click", enterExplore);
  ui.replay.addEventListener("click", replay);
  ui.overview.addEventListener("click", overview);
  // iPhone Safari has no element fullscreen API: hide the button there instead of showing a dead control
  if (!document.documentElement.requestFullscreen) ui.fs.style.display = "none";
  ui.fs.addEventListener("click", () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.().catch(() => {});
  });
  if (MOBILE) {
    const hint = document.querySelector(".hint");
    if (hint) hint.textContent = "drag to rotate · pinch to zoom · tap a result to fly there";
    ui.q.setAttribute("enterkeyhint", "search");
  }
  window.addEventListener("keydown", (e) => {
    if (e.target === ui.q) return;
    if (e.code === "Space") { e.preventDefault(); replay(); }
    else if (e.key === "f" || e.key === "F") ui.fs.click();
    else if (e.key === "Escape") overview();
    else if (e.key === "/" || (mode === "explore" && e.key.length === 1 && /\p{L}/u.test(e.key))) {
      if (mode !== "explore") enterExplore();
      ui.q.focus();
      if (e.key === "/") e.preventDefault();
    }
  });

  // ---- frame loop
  // adaptive quality: every 0.5 s, if frames average slower than ~50 fps, step resolution down
  // (to 0.75x min), then halve the bloom buffers. Reacts within ~1-2 s instead of 4+ s.
  let perfWarm = 0, perfAcc = 0, perfN = 0;
  function adaptQuality(raw) {
    if (raw <= 0 || raw > 0.25) return;
    perfWarm += raw;
    if (perfWarm < 0.8) return; // ignore the very first frames
    perfAcc += raw;
    perfN++;
    if (perfAcc >= 0.5) {
      const avg = perfAcc / perfN;
      perfAcc = perfN = 0;
      if (avg <= 1 / 50) return;
      if (pixelRatio > 0.75) pixelRatio = Math.max(0.75, pixelRatio - 0.25);
      else if (bloomScale > 0.5) bloomScale = 0.5;
      else return;
      resizeAll();
      perfWarm = 0.5;
    }
  }

  // warm-up before the first visible frame: compile shaders and upload the 4096² text atlas now,
  // instead of stalling the first frames of the intro
  try {
    renderer.initTexture(atlas.texture);
    if (renderer.compileAsync) await renderer.compileAsync(scene, camera);
    else renderer.compile(scene, camera);
    renderAt(0);
    lastT = null;
  } catch (e) { console.warn("warm-up skipped", e); }

  let prev = performance.now();
  const loop = (now) => {
    const raw = (now - prev) / 1000;
    const dt = Math.min(0.05, Math.max(0, raw));
    prev = now;
    adaptQuality(raw);
    if (mode === "intro") {
      introT += dt;
      if (introT >= DURATION) enterExplore();
      else renderAt(introT);
    }
    if (mode === "explore") {
      exploreT += dt;
      let snap = settledSnap;
      if (ff) {
        ff.k = Math.min(1, ff.k + dt / 1.6);
        snap = evaluateTimeline(ff.from + (ROSE_END - ff.from) * smooth(0, 1, ff.k));
        if (ff.k >= 1) ff = null;
      }
      setUniforms(shaderT0 + exploreT, snap); // keeps the shader shimmer alive, continuous with the intro

      spinVel *= Math.exp(-dt / 0.9);
      roseGroup.rotation.y += spinVel * dt;
      roseGroup.updateMatrixWorld(true);

      if (flying) {
        if (focus) focusGoal(focus, flyPos, flyTarget);
        smoothDamp(camera.position, flyPos, flyVel, 0.55, dt);
        smoothDamp(controls.target, flyTarget, flyTVel, 0.55, dt);
        camera.lookAt(controls.target);
        if (camera.position.distanceTo(flyPos) < 0.004 && controls.target.distanceTo(flyTarget) < 0.004 && flyVel.lengthSq() < 1e-4 && flyTVel.lengthSq() < 1e-4) {
          flying = false;
          flyVel.set(0, 0, 0);
          flyTVel.set(0, 0, 0);
          controls.enabled = true;
        }
      } else controls.update();
      lookAt.copy(controls.target);

      if (focus) {
        focusA = Math.min(1, focusA + dt * 1.8);
        focus.mesh.material.opacity = smooth(0, 1, focusA);
      }
      if (fadeMesh) {
        fadeMesh.material.opacity = Math.max(0, fadeMesh.material.opacity - dt * 2.2);
        if (fadeMesh.material.opacity <= 0) { fadeMesh.visible = false; fadeMesh = null; }
      }
      if (spotFade) {
        spotFade.alpha = Math.max(0, spotFade.alpha - dt * 2.2);
        if (spotFade.alpha <= 0) spotFade = null;
      }
      quoteFade = Math.max(0, quoteFade - dt * (focus ? 3 : 0.8));
      curFov += (fovAt(DURATION) - curFov) * (1 - Math.exp(-dt * 3));
      setFov(curFov);
      composer.render();
      updateUI(DURATION, snap, DURATION, {
        spot: focus ? { ...focus.lang, alpha: focus.mesh.material.opacity } : spotFade,
        quote: quoteFade,
      });
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

init();
