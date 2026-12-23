import { LANGUAGES } from "./rose/data/languages";

const $ = (id) => document.getElementById(id);
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const pad = (s, n) => (s.length >= n ? s.slice(0, n) : s + " ".repeat(n - s.length));

// ---------- terminal script: [time, html] ----------
let LOG = [];
export function buildLog(spots, spotStart, spotDur, finalAt) {
  const L = [
    [0.05, `<span class="d">▸</span> loading noto scripts ············· <span class="ok">ok</span>`],
    [0.3, `<span class="d">▸</span> packing glyph atlas 4096² ········· <span class="ok">ok</span>`],
  ];
  // stream every language as it lands in the bud
  const t0 = 0.55, t1 = 5.2;
  LANGUAGES.forEach((l, i) => {
    const t = t0 + ((t1 - t0) * i) / LANGUAGES.length;
    L.push([t, `<span class="ok">+</span> ${esc(pad(l.name.toLowerCase(), 16))} <span class="n">${esc(l.phrase)}</span>`]);
  });
  L.push([3.0, `<span class="k">stem</span>  growing 1,236 words downward`]);
  L.push([5.5, `<span class="k">bloom</span> unfurling 19,200 petal words`]);
  L.push([8.0, `<span class="d">▸</span> petals open · outer → inner`]);
  L.push([10.5, `<span class="d">▸</span> macro pass · depth focus on`]);
  L.push([14.5, `<span class="d">▸</span> underside · sepals + calyx`]);
  L.push([17.0, `<span class="d">▸</span> orbit · hero portrait`]);
  spots.forEach((s, i) => {
    L.push([spotStart + i * spotDur, `<span class="k">read</span>  ${esc(pad(s.name.toLowerCase(), 10))} → <span class="n">${esc(s.phrase)}</span>`]);
  });
  L.push([finalAt, `<span class="ok">✓</span> 22,186 phrases · 117 languages · 1 rose`]);
  L.push([finalAt + 0.9, `<span class="k">love</span>  no translation needed`]);
  LOG = L.sort((a, b) => a[0] - b[0]);
}

const VISIBLE_LINES = 9;
let lastLogKey = "";

// DOM handles and last-written values are cached: per-frame DOM writes only happen when a value
// actually changes, and only compositor-friendly properties (opacity / transform) animate.
let E = null, CHIPS = [];
const last = {};
const put = (key, v, write) => { if (last[key] !== v) { last[key] = v; write(v); } };

export function updateUI(t, snap, duration, extra) {
  if (!E) {
    E = Object.fromEntries(["sent", "langs", "timer", "progress", "quote", "spot", "spotLang", "spotNative", "log"].map((k) => [k, $(k)]));
    CHIPS = [...document.querySelectorAll("#chips span")].map((el) => ({ el, from: parseFloat(el.dataset.from) }));
  }
  put("sent", snap.sentenceCount.toLocaleString("en-US"), (v) => (E.sent.textContent = v));
  put("langs", String(snap.languageCount), (v) => (E.langs.textContent = v));

  // phase chips: reached = on, latest reached = now
  let cur = -1;
  CHIPS.forEach((c, i) => { if (t >= c.from) cur = i; });
  put("chips", cur, (v) => CHIPS.forEach((c, i) => { c.el.classList.toggle("on", i <= v); c.el.classList.toggle("now", i === v); }));

  const s = Math.floor(Math.min(t, duration));
  put("timer", s, (v) => (E.timer.textContent = `00:${String(v).padStart(2, "0")}`));
  put("progress", Math.min(1, t / duration).toFixed(4), (v) => (E.progress.style.transform = `scaleX(${v})`));

  // quote
  const q = extra.quote;
  put("quote", q.toFixed(3), (v) => {
    E.quote.style.opacity = v;
    E.quote.style.transform = `translate3d(0, ${((1 - q) * 10).toFixed(2)}px, 0)`;
  });

  // language spotlight card
  if (extra.spot && extra.spot.alpha > 0.001) {
    put("spotName", extra.spot.name, () => {
      E.spotLang.textContent = extra.spot.name;
      E.spotNative.textContent = extra.spot.phrase;
      E.spotNative.style.fontFamily = extra.spot.fontFamily;
      E.spotNative.dir = extra.spot.rtl ? "rtl" : "ltr";
    });
    const a = extra.spot.alpha;
    put("spot", a.toFixed(3), (v) => {
      E.spot.style.opacity = v;
      E.spot.style.transform = `translate3d(0, ${((1 - a) * 12).toFixed(2)}px, 0)`;
    });
  } else put("spot", "0", (v) => (E.spot.style.opacity = v));

  // terminal
  let n = 0;
  while (n < LOG.length && LOG[n][0] <= t) n++;
  const blink = Math.floor(t * 2) % 2 === 0;
  const key = n + ":" + blink;
  if (key !== lastLogKey) {
    lastLogKey = key;
    const lines = LOG.slice(Math.max(0, n - VISIBLE_LINES), n).map((l) => `<div>${l[1]}</div>`);
    lines.push(`<div><span class="d">›</span>${blink ? '<span class="caret"></span>' : ""}</div>`);
    E.log.innerHTML = lines.join("");
  }
}
