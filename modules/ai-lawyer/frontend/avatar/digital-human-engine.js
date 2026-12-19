/**
 * AIVAULT AI Lawyer — digital human engine (Bot 04, Phase 1).
 *
 * Renderer priority:
 *   1. "three-model"  : Three.js (vendored MIT build at /vendor/three/) + GLB/VRM head
 *                       with morph targets, when persona.asset.modelUrl is set.
 *   2. "webgl-bust"   : zero-dependency WebGL1 renderer drawing a lit, shaded
 *                       procedural bust (works offline, no library download).
 *   3. "canvas2d"     : zero-dependency 2D Canvas animated portrait fallback
 *                       (no WebGL / GPU constrained / context lost).
 *
 * Animation layers (shared by all renderers through one state object):
 *   - natural blinking (random 2.2–6 s interval, occasional double blink)
 *   - gaze micro-saccades + optional pointer tracking
 *   - idle head sway / nod, listening tilt
 *   - facial expressions (neutral, listening, thinking, attentive, empathetic, serious, smile, surprised)
 *   - lip-sync: (a) audio amplitude + spectral shape from AnalyserNode,
 *               (b) viseme/phoneme timeline, (c) text-driven viseme timeline with
 *               speechSynthesis boundary events when available.
 *
 * Honesty note: the built-in procedural bust is stylised, not photoreal.
 * Photoreal quality depends on a licensed realistic GLB/VRM head (not yet sourced).
 */

import { getDefaultLawyer, VISEMES } from "./lawyer-registry.js";

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);

/* ------------------------------------------------------------------ */
/* Viseme tables                                                       */
/* ------------------------------------------------------------------ */

/** Mouth shape parameters per viseme: open, wide, round, press (lips closed), teeth. */
export const VISEME_SHAPES = Object.freeze({
  sil: { open: 0.0, wide: 0.0, round: 0.0, press: 0.0, teeth: 0 },
  PP: { open: 0.0, wide: 0.0, round: 0.0, press: 1.0, teeth: 0 },
  FF: { open: 0.08, wide: 0.2, round: 0.0, press: 0.5, teeth: 1 },
  TH: { open: 0.2, wide: 0.15, round: 0.0, press: 0.1, teeth: 1 },
  DD: { open: 0.25, wide: 0.2, round: 0.0, press: 0.0, teeth: 0.5 },
  kk: { open: 0.3, wide: 0.1, round: 0.0, press: 0.0, teeth: 0 },
  CH: { open: 0.2, wide: -0.1, round: 0.6, press: 0.0, teeth: 0.5 },
  SS: { open: 0.1, wide: 0.45, round: 0.0, press: 0.0, teeth: 1 },
  nn: { open: 0.15, wide: 0.2, round: 0.0, press: 0.0, teeth: 0.3 },
  RR: { open: 0.25, wide: -0.05, round: 0.5, press: 0.0, teeth: 0 },
  aa: { open: 0.9, wide: 0.1, round: 0.0, press: 0.0, teeth: 0.2 },
  E: { open: 0.5, wide: 0.5, round: 0.0, press: 0.0, teeth: 0.6 },
  I: { open: 0.3, wide: 0.7, round: 0.0, press: 0.0, teeth: 0.8 },
  O: { open: 0.6, wide: -0.3, round: 0.8, press: 0.0, teeth: 0 },
  U: { open: 0.3, wide: -0.4, round: 1.0, press: 0.0, teeth: 0 },
});

const LATIN_VISEME = {
  a: "aa", e: "E", i: "I", o: "O", u: "U", y: "I",
  b: "PP", p: "PP", m: "PP", f: "FF", v: "FF", t: "DD", d: "DD", n: "nn", l: "DD",
  k: "kk", g: "kk", c: "kk", q: "kk", s: "SS", z: "SS", x: "SS", j: "CH", r: "RR",
  w: "U", h: "kk", " ": "sil", ",": "sil", ".": "sil", "，": "sil", "。": "sil",
};

// Zhuyin final -> viseme (coarse mapping for Mandarin lip shapes).
const ZHUYIN_FINAL = { "ㄚ": "aa", "ㄛ": "O", "ㄜ": "E", "ㄝ": "E", "ㄞ": "aa", "ㄟ": "E", "ㄠ": "O", "ㄡ": "O", "ㄢ": "aa", "ㄣ": "E", "ㄤ": "aa", "ㄥ": "E", "ㄦ": "RR", "ㄧ": "I", "ㄨ": "U", "ㄩ": "U" };
const ZHUYIN_INITIAL_BILABIAL = new Set(["ㄅ", "ㄆ", "ㄇ"]);
const ZHUYIN_INITIAL_LABIODENTAL = new Set(["ㄈ"]);

let zhuyinTable = null;
let zhuyinLoading = null;

/**
 * Optional: reuse the repo's offline Chinese viseme table (digital-human-real/zh-viseme.js)
 * READ-ONLY via dynamic script load. Falls back silently if unavailable.
 */
export function loadChineseVisemeTable(url = new URL("../../../../digital-human-real/zh-viseme.js", import.meta.url).href) {
  if (zhuyinTable) return Promise.resolve(true);
  if (typeof document === "undefined") return Promise.resolve(false);
  if (zhuyinLoading) return zhuyinLoading;
  zhuyinLoading = new Promise((resolve) => {
    const s = document.createElement("script");
    s.src = url;
    s.async = true;
    s.onload = () => {
      const api = globalThis.DHZhViseme;
      zhuyinTable = api && typeof api.charVis === "function" ? api : null;
      resolve(!!zhuyinTable);
    };
    s.onerror = () => resolve(false);
    document.head.appendChild(s);
  });
  return zhuyinLoading;
}

function zhViseme(ch) {
  if (zhuyinTable) {
    try {
      const k = zhuyinTable.charVis(ch); // 'a' | 'e' | 'ei' | 'u'
      return { a: "aa", e: "E", ei: "I", u: "U" }[k] || "E";
    } catch (_) { /* fall through */ }
  }
  // Heuristic fallback without the table: cycle through open shapes deterministically per char code.
  const code = ch.codePointAt(0);
  return ["aa", "E", "I", "O", "U", "aa", "E"][code % 7];
}

/**
 * Build a viseme timeline from text.
 * @returns {{items: {t:number, v:string, ch:string}[], duration:number}}
 */
export function textToVisemeTimeline(text, { charMs = 190, latinMs = 75 } = {}) {
  const items = [];
  let t = 0;
  const chars = Array.from(String(text || ""));
  for (const ch of chars) {
    if (/[\u4e00-\u9fff]/.test(ch)) {
      items.push({ t, v: zhViseme(ch), ch });
      t += charMs;
    } else if (/[\s，。！？、,.!?;；:：]/.test(ch)) {
      items.push({ t, v: "sil", ch });
      t += /[。！？.!?]/.test(ch) ? 320 : 140;
    } else {
      const v = LATIN_VISEME[ch.toLowerCase()] || "DD";
      items.push({ t, v, ch });
      t += latinMs;
    }
  }
  items.push({ t, v: "sil", ch: "" });
  return { items, duration: t + 120 };
}

export function visemeAt(timeline, ms) {
  if (!timeline || !timeline.items.length) return "sil";
  let cur = "sil";
  for (const it of timeline.items) {
    if (it.t <= ms) cur = it.v; else break;
  }
  return cur;
}

/* ------------------------------------------------------------------ */
/* Expressions                                                         */
/* ------------------------------------------------------------------ */

export const EXPRESSION_PARAMS = Object.freeze({
  neutral: { brow: 0, browAsym: 0, smile: 0.08, squint: 0, lidOpen: 1 },
  listening: { brow: 0.12, browAsym: 0, smile: 0.12, squint: 0.05, lidOpen: 1.02 },
  thinking: { brow: -0.1, browAsym: 0.35, smile: -0.02, squint: 0.15, lidOpen: 0.92 },
  attentive: { brow: 0.05, browAsym: 0, smile: 0.05, squint: 0, lidOpen: 1.05 },
  empathetic: { brow: 0.3, browAsym: 0, smile: 0.05, squint: 0.08, lidOpen: 0.96 },
  serious: { brow: -0.35, browAsym: 0, smile: -0.08, squint: 0.12, lidOpen: 0.95 },
  smile: { brow: 0.15, browAsym: 0, smile: 0.6, squint: 0.3, lidOpen: 0.9 },
  surprised: { brow: 0.6, browAsym: 0, smile: 0, squint: 0, lidOpen: 1.2 },
});

const EXPRESSION_KEYWORDS = [
  ["surprised", /竟然|沒想到|居然|原來如此|wow/i],
  ["serious", /風險|違法|訴訟|期限|時效|敗訴|刑責|證據|不利|注意/],
  ["empathetic", /辛苦|理解|擔心|抱歉|遺憾|不容易|別擔心/],
  ["thinking", /首先|其次|判斷|考慮|分析|可能|爭點|依.*規定|是否/],
  ["smile", /您好|歡迎|沒問題|可以協助|很高興|謝謝/],
];

export function detectExpression(text) {
  const s = String(text || "");
  for (const [name, re] of EXPRESSION_KEYWORDS) if (re.test(s)) return name;
  return "neutral";
}

/* ------------------------------------------------------------------ */
/* Colour helpers                                                      */
/* ------------------------------------------------------------------ */

function hexToRgb(hex) {
  const h = String(hex || "#888888").replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/* ------------------------------------------------------------------ */
/* Renderer: WebGL procedural bust (no dependencies)                    */
/* ------------------------------------------------------------------ */

const VS = `
attribute vec2 aPos;
attribute vec2 aUV;
varying vec2 vUV;
uniform vec2 uShift;
void main(){ vUV = aUV; gl_Position = vec4(aPos + uShift, 0.0, 1.0); }`;

const FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 vUV;
uniform float uAspect;     // width / height
uniform vec3 uBgA; uniform vec3 uBgB;
uniform vec3 uSkin; uniform vec3 uSkinShadow; uniform vec3 uHair; uniform vec3 uSuit;
uniform vec3 uShirt; uniform vec3 uTie; uniform vec3 uIris; uniform vec3 uLip; uniform vec3 uBrow;
uniform float uFemale;
uniform vec2 uHead;        // head offset (sway)
uniform float uTilt;       // head roll
uniform float uBlinkL; uniform float uBlinkR;
uniform vec2 uGaze;
uniform float uMouthOpen; uniform float uMouthWide; uniform float uMouthRound; uniform float uMouthPress;
uniform float uSmile; uniform float uBrowRaise; uniform float uBrowAsym; uniform float uBrowDown;

float sdEllipse(vec2 p, vec2 r){ vec2 q = p / r; return (length(q) - 1.0) * min(r.x, r.y); }
float fill(float d){ float w = 0.0035; return 1.0 - smoothstep(-w, w, d); }
float box(vec2 p, vec2 b){ vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }

vec3 shade(vec3 base, float ndl){ return base * (0.55 + 0.45 * ndl); }

void main(){
  vec2 uv = vUV;
  vec2 p = vec2((uv.x - 0.5) * uAspect, uv.y - 0.5);
  // background with soft vignette + bookshelf hint lines
  vec3 col = mix(uBgB, uBgA, smoothstep(-0.2, 0.9, uv.y));
  float shelf = step(0.965, fract(uv.y * 6.0)) * 0.06;
  col -= shelf;
  col *= 1.0 - 0.35 * length(p);

  // ---- body (suit) ----
  vec2 bp = p - vec2(0.0, -0.46);
  float torso = sdEllipse(bp, vec2(0.40, 0.30));
  float bodyMask = fill(torso) * step(p.y, -0.12);
  float lapel = smoothstep(0.0, 0.02, abs(p.x) - (0.05 + (-p.y - 0.16) * 0.55));
  vec3 suit = shade(uSuit, 0.8 + 0.2 * (1.0 - abs(p.x) * 2.0));
  vec3 shirt = uShirt;
  vec3 body = mix(shirt, suit, lapel);
  // tie / scarf
  float tieW = mix(0.028, 0.05, uFemale);
  float tie = fill(box(vec2(p.x, p.y + 0.33), vec2(tieW, 0.17))) * (1.0 - lapel * 0.0);
  float knot = fill(sdEllipse(vec2(p.x, p.y + 0.19), vec2(tieW * 1.2, 0.025)));
  body = mix(body, uTie, max(tie, knot) * (1.0 - lapel));
  col = mix(col, body, bodyMask);

  // ---- neck ----
  float neck = fill(box(p - vec2(0.0, -0.2), vec2(0.065, 0.09)));
  col = mix(col, uSkinShadow * 0.92, neck);

  // ---- head space (sway + roll) ----
  vec2 hp = p - uHead - vec2(0.0, 0.08);
  float c = cos(uTilt), s = sin(uTilt);
  hp = vec2(c * hp.x + s * hp.y, -s * hp.x + c * hp.y);

  // hair back (female long hair / male short)
  float hairBack = fill(sdEllipse(hp - vec2(0.0, mix(0.02, -0.06, uFemale)), vec2(mix(0.205, 0.235, uFemale), mix(0.25, 0.33, uFemale))));
  // keep back hair behind the head: hide it over the face/jaw so long hair does not read as a beard
  hairBack *= step(0.0, max(faceD + 0.004, step(hp.y, -0.02) - 1.0 + step(0.15, abs(hp.x))));
  col = mix(col, uHair * 0.9, hairBack);

  // ears
  float earL = fill(sdEllipse(hp - vec2(-0.178, -0.01), vec2(0.028, 0.045)));
  float earR = fill(sdEllipse(hp - vec2(0.178, -0.01), vec2(0.028, 0.045)));
  col = mix(col, uSkinShadow, max(earL, earR));

  // face
  float faceD = sdEllipse(hp - vec2(0.0, -0.01), vec2(0.172, 0.222));
  float jaw = sdEllipse(hp - vec2(0.0, -0.12), vec2(0.135, 0.13));
  faceD = min(faceD, jaw);
  float face = fill(faceD);
  // lighting: key light from upper-left
  vec2 n2 = hp / vec2(0.18, 0.23);
  float nz = sqrt(max(0.0, 1.0 - dot(n2, n2)));
  float ndl = clamp(dot(normalize(vec3(n2, nz)), normalize(vec3(-0.45, 0.55, 0.75))), 0.0, 1.0);
  vec3 skin = shade(uSkin, ndl);
  skin = mix(skin, uSkinShadow, smoothstep(0.12, 0.24, -hp.y) * 0.25); // chin shadow
  col = mix(col, skin, face);

  // hair top
  float hairTop = fill(sdEllipse(hp - vec2(mix(-0.01, 0.0, uFemale), 0.15), vec2(0.19, 0.115)));
  float hairLine = smoothstep(0.07, 0.11, hp.y + 0.02 * hp.x * mix(1.0, -0.2, uFemale));
  float sideHair = fill(sdEllipse(hp - vec2(0.0, 0.02), vec2(0.183, 0.2))) * step(0.06, abs(hp.x) - 0.1) * step(hp.y, 0.18) * uFemale;
  col = mix(col, shade(uHair, 0.7 + 0.3 * ndl), max(hairTop * max(hairLine, step(0.2, hp.y)), sideHair));

  // brows
  float browY = 0.075 + uBrowRaise * 0.018 - uBrowDown * 0.012;
  float bL = fill(sdEllipse(hp - vec2(-0.065, browY + uBrowAsym * 0.012), vec2(0.048, 0.009 + uFemale * -0.002)));
  float bR = fill(sdEllipse(hp - vec2(0.065, browY), vec2(0.048, 0.009)));
  col = mix(col, uBrow, max(bL, bR) * face);

  // eyes
  for (int i = 0; i < 2; i++) {
    float sx = i == 0 ? -1.0 : 1.0;
    float blink = i == 0 ? uBlinkL : uBlinkR;
    vec2 ep = hp - vec2(sx * 0.065, 0.03);
    float eyeH = 0.022 * (1.0 - blink);
    float white = fill(sdEllipse(ep, vec2(0.036, max(eyeH, 0.0015))));
    vec2 ip = ep - uGaze * vec2(0.012, 0.007);
    float iris = fill(sdEllipse(ip, vec2(0.014, min(0.014, max(eyeH, 0.001)))));
    float pupil = fill(sdEllipse(ip, vec2(0.0065, min(0.0065, max(eyeH * 0.6, 0.001)))));
    float hl = fill(sdEllipse(ip - vec2(0.005, 0.005), vec2(0.0035, 0.0035))) * (1.0 - blink);
    col = mix(col, vec3(0.96, 0.95, 0.93), white * face);
    col = mix(col, uIris, iris * white * face);
    col = mix(col, vec3(0.03), pupil * white * face);
    col = mix(col, vec3(1.0), hl * white * face);
    // eyelid line when closed
    float lid = fill(sdEllipse(ep, vec2(0.037, 0.003))) * smoothstep(0.6, 0.95, blink);
    col = mix(col, uBrow, lid * face);
    // upper lash line
    float lash = fill(sdEllipse(ep - vec2(0.0, eyeH), vec2(0.037, 0.0035))) * (1.0 - blink);
    col = mix(col, uBrow * 0.8, lash * face * 0.8);
  }

  // nose
  float nose = fill(sdEllipse(hp - vec2(0.0, -0.035), vec2(0.016, 0.045))) * 0.18;
  float nostril = fill(sdEllipse(hp - vec2(-0.014, -0.07), vec2(0.006, 0.004))) + fill(sdEllipse(hp - vec2(0.014, -0.07), vec2(0.006, 0.004)));
  col = mix(col, uSkinShadow, nose * face);
  col = mix(col, uSkinShadow * 0.6, nostril * face * 0.7);

  // mouth
  vec2 mp = hp - vec2(0.0, -0.125);
  float mw = 0.052 * (1.0 + uMouthWide * 0.35 - uMouthRound * 0.38);
  float mh = 0.004 + uMouthOpen * 0.036 * (1.0 + uMouthRound * 0.25);
  mh *= (1.0 - uMouthPress * 0.6);
  // smile curve: shift corners up
  float curve = uSmile * 0.012 * (mp.x * mp.x) / (mw * mw);
  mp.y -= curve;
  float mouthOuter = fill(sdEllipse(mp, vec2(mw + 0.006, mh + 0.009)));
  float mouthInner = fill(sdEllipse(mp, vec2(mw, mh)));
  float teeth = fill(box(mp - vec2(0.0, mh * 0.55), vec2(mw * 0.8, mh * 0.28))) * step(0.012, mh);
  col = mix(col, uLip * 0.95, mouthOuter * face);
  col = mix(col, vec3(0.20, 0.06, 0.07), mouthInner * face);
  col = mix(col, vec3(0.94, 0.93, 0.9), teeth * mouthInner * face);

  gl_FragColor = vec4(col, 1.0);
}`;

class WebGLBustRenderer {
  constructor(canvas) {
    this.kind = "webgl-bust";
    this.canvas = canvas;
    const opts = { antialias: true, alpha: false, preserveDrawingBuffer: false, powerPreference: "low-power" };
    this.gl = canvas.getContext("webgl2", opts) || canvas.getContext("webgl", opts) || canvas.getContext("experimental-webgl", opts);
    if (!this.gl) throw new Error("WebGL unavailable");
    this.isWebGL2 = typeof WebGL2RenderingContext !== "undefined" && this.gl instanceof WebGL2RenderingContext;
    this._init();
  }
  _shader(type, src) {
    const gl = this.gl;
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error("shader: " + gl.getShaderInfoLog(sh));
    return sh;
  }
  _init() {
    const gl = this.gl;
    const prog = gl.createProgram();
    gl.attachShader(prog, this._shader(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, this._shader(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error("link: " + gl.getProgramInfoLog(prog));
    this.prog = prog;
    gl.useProgram(prog);
    const quad = new Float32Array([
      -1, -1, 0, 0, 1, -1, 1, 0, -1, 1, 0, 1,
      -1, 1, 0, 1, 1, -1, 1, 0, 1, 1, 1, 1,
    ]);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, "aPos");
    const aUV = gl.getAttribLocation(prog, "aUV");
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(aUV);
    gl.vertexAttribPointer(aUV, 2, gl.FLOAT, false, 16, 8);
    this.u = {};
    for (const n of ["uAspect", "uBgA", "uBgB", "uSkin", "uSkinShadow", "uHair", "uSuit", "uShirt", "uTie", "uIris", "uLip", "uBrow", "uFemale", "uHead", "uTilt", "uBlinkL", "uBlinkR", "uGaze", "uMouthOpen", "uMouthWide", "uMouthRound", "uMouthPress", "uSmile", "uBrowRaise", "uBrowAsym", "uBrowDown", "uShift"]) {
      this.u[n] = gl.getUniformLocation(prog, n);
    }
  }
  setPersona(p) { this.persona = p; }
  resize(w, h, dpr) {
    this.canvas.width = Math.max(1, Math.floor(w * dpr));
    this.canvas.height = Math.max(1, Math.floor(h * dpr));
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
  }
  render(st) {
    const gl = this.gl;
    if (gl.isContextLost()) return;
    const a = (this.persona && this.persona.appearance) || {};
    const u = this.u;
    gl.useProgram(this.prog);
    gl.uniform1f(u.uAspect, this.canvas.width / this.canvas.height);
    const bg = a.background || ["#1d2b45", "#0f1728"];
    gl.uniform3fv(u.uBgA, hexToRgb(bg[0]));
    gl.uniform3fv(u.uBgB, hexToRgb(bg[1]));
    gl.uniform3fv(u.uSkin, hexToRgb(a.skin || "#e8b892"));
    gl.uniform3fv(u.uSkinShadow, hexToRgb(a.skinShadow || "#c68d68"));
    gl.uniform3fv(u.uHair, hexToRgb(a.hair || "#1f1b1a"));
    gl.uniform3fv(u.uSuit, hexToRgb(a.suit || "#1f2a44"));
    gl.uniform3fv(u.uShirt, hexToRgb(a.shirt || "#f4f6fa"));
    gl.uniform3fv(u.uTie, hexToRgb(a.tie || "#7a1f2b"));
    gl.uniform3fv(u.uIris, hexToRgb(a.iris || "#3b2a20"));
    gl.uniform3fv(u.uLip, hexToRgb(a.lip || "#b56b62"));
    gl.uniform3fv(u.uBrow, hexToRgb(a.brow || "#231d1b"));
    gl.uniform1f(u.uFemale, this.persona && this.persona.gender === "female" ? 1 : 0);
    gl.uniform2f(u.uHead, st.headX, st.headY);
    gl.uniform1f(u.uTilt, st.headRoll);
    gl.uniform1f(u.uBlinkL, st.blink);
    gl.uniform1f(u.uBlinkR, st.blink);
    gl.uniform2f(u.uGaze, st.gazeX, st.gazeY);
    gl.uniform1f(u.uMouthOpen, st.mouth.open);
    gl.uniform1f(u.uMouthWide, st.mouth.wide);
    gl.uniform1f(u.uMouthRound, st.mouth.round);
    gl.uniform1f(u.uMouthPress, st.mouth.press);
    gl.uniform1f(u.uSmile, st.expr.smile);
    gl.uniform1f(u.uBrowRaise, Math.max(0, st.expr.brow));
    gl.uniform1f(u.uBrowAsym, st.expr.browAsym);
    gl.uniform1f(u.uBrowDown, Math.max(0, -st.expr.brow));
    gl.uniform2f(u.uShift, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }
  dispose() {
    const ext = this.gl.getExtension("WEBGL_lose_context");
    if (ext) ext.loseContext();
  }
}

/* ------------------------------------------------------------------ */
/* Renderer: 2D Canvas fallback                                        */
/* ------------------------------------------------------------------ */

class Canvas2DPortraitRenderer {
  constructor(canvas) {
    this.kind = "canvas2d";
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    if (!this.ctx) throw new Error("2D canvas unavailable");
  }
  setPersona(p) { this.persona = p; }
  resize(w, h, dpr) {
    this.canvas.width = Math.max(1, Math.floor(w * dpr));
    this.canvas.height = Math.max(1, Math.floor(h * dpr));
    this.dpr = dpr;
  }
  _ellipse(x, y, rx, ry, fill) {
    const c = this.ctx;
    c.beginPath();
    c.ellipse(x, y, Math.max(rx, 0.1), Math.max(ry, 0.1), 0, 0, Math.PI * 2);
    c.fillStyle = fill;
    c.fill();
  }
  render(st) {
    const c = this.ctx;
    const W = this.canvas.width, H = this.canvas.height;
    const a = (this.persona && this.persona.appearance) || {};
    const female = this.persona && this.persona.gender === "female";
    const bg = a.background || ["#1d2b45", "#0f1728"];
    const g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, bg[0]); g.addColorStop(1, bg[1]);
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    const S = Math.min(W, H);
    c.save();
    c.translate(W / 2 + st.headX * H, H * 0.58 - st.headY * H);
    // body (not rotated with head)
    c.save();
    c.translate(-(st.headX * H), st.headY * H);
    c.fillStyle = a.suit || "#1f2a44";
    c.beginPath(); c.ellipse(0, S * 0.52, S * 0.42, S * 0.3, 0, Math.PI, 0); c.lineTo(S * 0.42, S * 0.7); c.lineTo(-S * 0.42, S * 0.7); c.fill();
    c.fillStyle = a.shirt || "#f4f6fa";
    c.beginPath(); c.moveTo(-S * 0.09, S * 0.24); c.lineTo(S * 0.09, S * 0.24); c.lineTo(0, S * 0.55); c.fill();
    c.fillStyle = a.tie || "#7a1f2b";
    c.beginPath(); c.moveTo(-S * 0.025, S * 0.27); c.lineTo(S * 0.025, S * 0.27); c.lineTo(S * 0.035, S * 0.55); c.lineTo(0, S * 0.6); c.lineTo(-S * 0.035, S * 0.55); c.fill();
    c.restore();
    c.rotate(st.headRoll);
    // neck
    c.fillStyle = a.skinShadow || "#c68d68";
    c.fillRect(-S * 0.065, S * 0.12, S * 0.13, S * 0.16);
    // hair back
    this._ellipse(0, female ? S * 0.02 : -S * 0.02, S * (female ? 0.235 : 0.205), S * (female ? 0.33 : 0.25), a.hair || "#1f1b1a");
    if (female) {
      // cover the jaw area with background so back hair does not look like a beard
      const bgc = a.background || ["#1d2b45", "#0f1728"];
      c.save(); c.beginPath(); c.rect(-S * 0.15, S * 0.02, S * 0.3, S * 0.2); c.clip();
      this._ellipse(0, S * 0.12, S * 0.14, S * 0.135, bgc[1]);
      c.restore();
    }
    // ears
    this._ellipse(-S * 0.178, S * 0.01, S * 0.028, S * 0.045, a.skinShadow || "#c68d68");
    this._ellipse(S * 0.178, S * 0.01, S * 0.028, S * 0.045, a.skinShadow || "#c68d68");
    // face with soft shading
    const fg = c.createRadialGradient(-S * 0.06, -S * 0.08, S * 0.02, 0, 0, S * 0.25);
    fg.addColorStop(0, a.skin || "#e8b892"); fg.addColorStop(1, a.skinShadow || "#c68d68");
    this._ellipse(0, S * 0.01, S * 0.172, S * 0.222, fg);
    this._ellipse(0, S * 0.12, S * 0.135, S * 0.13, fg);
    // hair top
    c.save();
    c.beginPath(); c.ellipse(0, S * 0.01, S * 0.176, S * 0.226, 0, 0, Math.PI * 2); c.clip();
    this._ellipse(-S * 0.01, -S * 0.15, S * 0.2, S * 0.12, a.hair || "#1f1b1a");
    c.restore();
    // brows
    const browY = -S * (0.075 + Math.max(0, st.expr.brow) * 0.018 - Math.max(0, -st.expr.brow) * 0.012);
    c.fillStyle = a.brow || "#231d1b";
    c.save(); c.translate(-S * 0.065, browY - st.expr.browAsym * S * 0.012); c.rotate(Math.max(0, -st.expr.brow) * 0.25); c.fillRect(-S * 0.048, -S * 0.008, S * 0.096, S * 0.016); c.restore();
    c.save(); c.translate(S * 0.065, browY); c.rotate(-Math.max(0, -st.expr.brow) * 0.25); c.fillRect(-S * 0.048, -S * 0.008, S * 0.096, S * 0.016); c.restore();
    // eyes
    for (const sx of [-1, 1]) {
      const ex = sx * S * 0.065, ey = -S * 0.03;
      const eh = S * 0.022 * (1 - st.blink);
      if (st.blink > 0.85) {
        c.strokeStyle = a.brow || "#231d1b"; c.lineWidth = S * 0.006;
        c.beginPath(); c.moveTo(ex - S * 0.036, ey); c.quadraticCurveTo(ex, ey + S * 0.008, ex + S * 0.036, ey); c.stroke();
        continue;
      }
      c.save(); c.beginPath(); c.ellipse(ex, ey, S * 0.036, Math.max(eh, 0.5), 0, 0, Math.PI * 2); c.clip();
      c.fillStyle = "#f5f2ee"; c.fillRect(ex - S * 0.04, ey - S * 0.03, S * 0.08, S * 0.06);
      const ix = ex + st.gazeX * S * 0.012, iy = ey - st.gazeY * S * 0.007;
      this._ellipse(ix, iy, S * 0.014, S * 0.014, a.iris || "#3b2a20");
      this._ellipse(ix, iy, S * 0.0065, S * 0.0065, "#080808");
      this._ellipse(ix + S * 0.005, iy - S * 0.005, S * 0.0035, S * 0.0035, "#ffffff");
      c.restore();
      c.strokeStyle = a.brow || "#231d1b"; c.lineWidth = S * 0.005;
      c.beginPath(); c.ellipse(ex, ey, S * 0.036, Math.max(eh, 0.5), 0, Math.PI, 0); c.stroke();
    }
    // nose
    c.strokeStyle = a.skinShadow || "#c68d68"; c.lineWidth = S * 0.006;
    c.beginPath(); c.moveTo(0, S * 0.0); c.quadraticCurveTo(S * 0.012, S * 0.06, -S * 0.004, S * 0.07); c.stroke();
    // mouth
    const m = st.mouth;
    const mw = S * 0.052 * (1 + m.wide * 0.35 - m.round * 0.38);
    const mh = (S * 0.004 + m.open * S * 0.036 * (1 + m.round * 0.25)) * (1 - m.press * 0.6);
    const my = S * 0.125;
    const smile = st.expr.smile * S * 0.014;
    c.fillStyle = a.lip || "#b56b62";
    c.beginPath();
    c.moveTo(-mw - S * 0.006, my - smile);
    c.quadraticCurveTo(0, my - mh - S * 0.012, mw + S * 0.006, my - smile);
    c.quadraticCurveTo(0, my + mh + S * 0.012, -mw - S * 0.006, my - smile);
    c.fill();
    if (m.open > 0.08) {
      c.fillStyle = "#330f12";
      c.beginPath();
      c.moveTo(-mw, my - smile * 0.8);
      c.quadraticCurveTo(0, my - mh, mw, my - smile * 0.8);
      c.quadraticCurveTo(0, my + mh, -mw, my - smile * 0.8);
      c.fill();
      if (mh > S * 0.012) { c.fillStyle = "#f0eeea"; c.fillRect(-mw * 0.75, my - mh * 0.85, mw * 1.5, mh * 0.4); }
    }
    c.restore();
  }
  dispose() {}
}

/* ------------------------------------------------------------------ */
/* Renderer: Three.js + GLB/VRM morph targets (optional)               */
/* ------------------------------------------------------------------ */

class ThreeModelRenderer {
  static async create(canvas, persona, { threeUrl, loaderUrl } = {}) {
    const THREE = await import(/* @vite-ignore */ threeUrl);
    const { GLTFLoader } = await import(/* @vite-ignore */ loaderUrl);
    const r = new ThreeModelRenderer(canvas, THREE);
    await r.load(persona, GLTFLoader);
    return r;
  }
  constructor(canvas, THREE) {
    this.kind = "three-model";
    this.canvas = canvas;
    this.THREE = THREE;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x14203a);
    this.camera = new THREE.PerspectiveCamera(28, 1, 0.05, 50);
    this.camera.position.set(0, 1.55, 0.9);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x445066, 1.2));
    const key = new THREE.DirectionalLight(0xfff1e0, 2.0);
    key.position.set(-1, 2, 2);
    this.scene.add(key);
    this.morphMeshes = [];
    this.headBone = null;
  }
  async load(persona, GLTFLoader) {
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync(persona.asset.modelUrl);
    this.root = gltf.scene;
    this.scene.add(this.root);
    this.root.traverse((o) => {
      if (o.isMesh && o.morphTargetDictionary && o.morphTargetInfluences) this.morphMeshes.push(o);
      if (o.isBone && /head/i.test(o.name) && !this.headBone) this.headBone = o;
    });
    this.persona = persona;
    // frame head
    const box = new this.THREE.Box3().setFromObject(this.root);
    const size = box.getSize(new this.THREE.Vector3());
    const center = box.getCenter(new this.THREE.Vector3());
    const headY = box.max.y - size.y * 0.08;
    this.camera.position.set(center.x, headY, box.max.z + Math.max(size.y * 0.35, 0.6));
    this.camera.lookAt(center.x, headY, center.z);
  }
  setPersona(p) { this.persona = p; }
  resize(w, h, dpr) {
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
  _set(names, value) {
    for (const mesh of this.morphMeshes) {
      for (const n of names) {
        const idx = mesh.morphTargetDictionary[n];
        if (idx !== undefined) mesh.morphTargetInfluences[idx] = value;
      }
    }
  }
  render(st, resolve) {
    const m = st.mouth;
    this._set(resolve("jawOpen"), m.open);
    this._set(resolve("visemeWide"), Math.max(0, m.wide));
    this._set(resolve("mouthFunnel"), m.round * 0.8);
    this._set(resolve("mouthPucker"), m.round * m.open);
    this._set(resolve("mouthPress"), m.press);
    this._set(resolve("mouthSmile"), clamp(st.expr.smile));
    this._set(resolve("eyeBlinkLeft"), st.blink);
    this._set(resolve("eyeBlinkRight"), st.blink);
    this._set(resolve("browInnerUp"), Math.max(0, st.expr.brow));
    this._set(resolve("browDown"), Math.max(0, -st.expr.brow));
    if (this.headBone) {
      this.headBone.rotation.y = st.headX * 4 + st.gazeX * 0.05;
      this.headBone.rotation.x = -st.headY * 4;
      this.headBone.rotation.z = st.headRoll;
    }
    this.renderer.render(this.scene, this.camera);
  }
  dispose() { this.renderer.dispose(); }
}

/* ------------------------------------------------------------------ */
/* Engine                                                              */
/* ------------------------------------------------------------------ */

export class DigitalHumanEngine {
  /**
   * @param {HTMLElement} container
   * @param {object} [opts]
   * @param {object} [opts.persona]
   * @param {"auto"|"webgl"|"canvas2d"} [opts.renderer]
   * @param {string} [opts.threeUrl] default vendored /vendor/three/three.module.js
   */
  constructor(container, opts = {}) {
    if (!container) throw new Error("DigitalHumanEngine 需要容器元素");
    this.container = container;
    this.opts = opts;
    this.persona = opts.persona || getDefaultLawyer();
    this.canvas = document.createElement("canvas");
    this.canvas.className = "ail-avatar-canvas";
    this.canvas.setAttribute("role", "img");
    this.canvas.setAttribute("aria-label", "AI 法律顧問數位人形象");
    container.appendChild(this.canvas);
    this.reducedMotion = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

    this.state = {
      blink: 0, gazeX: 0, gazeY: 0, headX: 0, headY: 0, headRoll: 0,
      mouth: { open: 0, wide: 0, round: 0, press: 0, teeth: 0 },
      expr: { ...EXPRESSION_PARAMS.neutral },
    };
    this.target = { gazeX: 0, gazeY: 0, mouth: { ...VISEME_SHAPES.sil } };
    this.expression = "neutral";
    this.mode = "idle"; // idle | listening | thinking | speaking
    this.speaking = false;
    this.viseme = "sil";
    this._nextBlink = performance.now() + rand(1500, 3500);
    this._blinkStart = -1;
    this._doubleBlink = false;
    this._nextSaccade = performance.now() + 1000;
    this._pointerGaze = null;
    this._timeline = null;
    this._timelineStart = 0;
    this._timelineScale = 1;
    this._analyser = null;
    this._audioBuf = null;
    this._freqBuf = null;
    this._running = false;
    this._raf = 0;
    this._lastT = 0;
    this.fps = 0;
    this._frames = 0;
    this._fpsT = 0;
    this.renderer = null;
    this.listeners = new Set();

    this._onContextLost = (e) => { e.preventDefault(); this._fallbackToCanvas("webgl-context-lost"); };
    this.canvas.addEventListener("webglcontextlost", this._onContextLost);
    this._onPointer = (e) => {
      const r = this.canvas.getBoundingClientRect();
      this._pointerGaze = { x: clamp(((e.clientX - r.left) / r.width - 0.5) * 2, -1, 1), y: clamp(-((e.clientY - r.top) / r.height - 0.45) * 2, -1, 1), until: performance.now() + 4000 };
    };
    if (opts.trackPointer !== false) window.addEventListener("pointermove", this._onPointer, { passive: true });
    this._ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => this.resize()) : null;
    if (this._ro) this._ro.observe(container); else window.addEventListener("resize", () => this.resize());
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _emit(type, detail) { for (const fn of this.listeners) { try { fn({ type, ...detail }); } catch (_) { /* noop */ } } }

  async init() {
    const pref = this.opts.renderer || "auto";
    const asset = (this.persona && this.persona.asset) || {};
    if (pref !== "canvas2d" && asset.modelUrl && (asset.kind === "gltf" || asset.kind === "vrm")) {
      try {
        const threeUrl = this.opts.threeUrl || new URL("../../../../vendor/three/three.module.js", import.meta.url).href;
        const loaderUrl = this.opts.loaderUrl || new URL("../../../../vendor/three/examples/jsm/loaders/GLTFLoader.js", import.meta.url).href;
        this.renderer = await ThreeModelRenderer.create(this.canvas, this.persona, { threeUrl, loaderUrl });
      } catch (err) {
        this._emit("renderer-fallback", { from: "three-model", reason: String(err && err.message || err) });
        this.renderer = null;
      }
    }
    if (!this.renderer && pref !== "canvas2d") {
      try { this.renderer = new WebGLBustRenderer(this.canvas); } catch (err) {
        this._emit("renderer-fallback", { from: "webgl-bust", reason: String(err && err.message || err) });
      }
    }
    if (!this.renderer) this._fallbackToCanvas("requested-or-unavailable");
    this.renderer.setPersona(this.persona);
    this.resize();
    this.start();
    this._emit("ready", { renderer: this.renderer.kind });
    return this.renderer.kind;
  }

  _fallbackToCanvas(reason) {
    try { if (this.renderer) this.renderer.dispose(); } catch (_) { /* noop */ }
    // A canvas can only hold one context type; replace the element when switching.
    const fresh = this.canvas.cloneNode(false);
    this.canvas.replaceWith(fresh);
    this.canvas = fresh;
    this.canvas.addEventListener("webglcontextlost", this._onContextLost);
    this.renderer = new Canvas2DPortraitRenderer(this.canvas);
    this.renderer.setPersona(this.persona);
    this.resize();
    this._emit("renderer-fallback", { to: "canvas2d", reason });
  }

  get rendererKind() { return this.renderer ? this.renderer.kind : null; }

  setPersona(persona) {
    if (!persona) return;
    this.persona = persona;
    if (this.renderer) this.renderer.setPersona(persona);
    this._emit("persona", { id: persona.id });
  }

  resize() {
    if (!this.renderer) return;
    const r = this.container.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.resize(Math.max(r.width, 1), Math.max(r.height, 1), dpr);
  }

  setMode(mode) {
    this.mode = mode;
    if (mode === "listening") this.setExpression("listening");
    else if (mode === "thinking") this.setExpression("thinking");
    else if (mode === "idle") this.setExpression("neutral");
  }

  setExpression(name) {
    if (!EXPRESSION_PARAMS[name]) name = "neutral";
    this.expression = name;
  }

  setViseme(v) { if (VISEME_SHAPES[v]) this.viseme = v; }

  /** Start speaking with a text-derived viseme timeline. */
  speakText(text, { durationMs = null } = {}) {
    this._timeline = textToVisemeTimeline(text);
    this._timelineStart = performance.now();
    this._timelineScale = durationMs && this._timeline.duration ? durationMs / this._timeline.duration : 1;
    this.speaking = true;
    this.mode = "speaking";
    this.setExpression(detectExpression(text));
  }

  /** speechSynthesis boundary: re-anchor timeline to the spoken char index. */
  onSpeechBoundary(charIndex, text) {
    if (!this._timeline) return;
    const tl = textToVisemeTimeline(String(text || "").slice(0, Math.max(0, charIndex)));
    this._timelineStart = performance.now() - tl.duration / (this._timelineScale || 1);
  }

  /** Drive lips from an AnalyserNode (audio playback or server-streamed audio). */
  attachAnalyser(analyser) {
    this._analyser = analyser || null;
    if (analyser) {
      this._audioBuf = new Uint8Array(analyser.fftSize);
      this._freqBuf = new Uint8Array(analyser.frequencyBinCount);
    }
  }

  startAudioSpeaking() { this.speaking = true; this.mode = "speaking"; this._timeline = null; }

  stopSpeaking() {
    this.speaking = false;
    this._timeline = null;
    this.viseme = "sil";
    if (this.mode === "speaking") this.mode = "idle";
    if (this.expression !== "listening") this.setExpression("neutral");
  }

  start() {
    if (this._running) return;
    this._running = true;
    this._lastT = performance.now();
    const loop = (t) => {
      if (!this._running) return;
      this._update(t);
      this._raf = requestAnimationFrame(loop);
    };
    this._raf = requestAnimationFrame(loop);
  }

  stop() {
    this._running = false;
    if (this._raf) cancelAnimationFrame(this._raf);
  }

  _audioViseme() {
    const an = this._analyser;
    if (!an) return null;
    an.getByteTimeDomainData(this._audioBuf);
    let sum = 0;
    for (let i = 0; i < this._audioBuf.length; i++) { const v = (this._audioBuf[i] - 128) / 128; sum += v * v; }
    const rms = Math.sqrt(sum / this._audioBuf.length);
    an.getByteFrequencyData(this._freqBuf);
    const n = this._freqBuf.length;
    let low = 0, mid = 0, high = 0;
    const a = Math.floor(n * 0.06), b = Math.floor(n * 0.25);
    for (let i = 0; i < n; i++) { const v = this._freqBuf[i]; if (i < a) low += v; else if (i < b) mid += v; else high += v; }
    const total = low + mid + high + 1;
    const open = clamp((rms - 0.02) * 6);
    let shape;
    if (open < 0.05) shape = { ...VISEME_SHAPES.sil };
    else if (high / total > 0.35) shape = { ...VISEME_SHAPES.SS, open: Math.max(open * 0.5, 0.1) };
    else if (low / total > 0.55) shape = { ...VISEME_SHAPES.U, open: Math.max(open * 0.7, 0.2) };
    else shape = { ...VISEME_SHAPES.aa, open };
    return shape;
  }

  _update(t) {
    const dt = Math.min((t - this._lastT) / 1000, 0.1);
    this._lastT = t;
    const st = this.state;
    const beh = (this.persona && this.persona.behaviour) || {};
    const motion = this.reducedMotion ? 0.3 : 1;

    // blink
    if (this._blinkStart < 0 && t >= this._nextBlink) { this._blinkStart = t; this._doubleBlink = Math.random() < 0.15; }
    if (this._blinkStart >= 0) {
      const p = (t - this._blinkStart) / 160;
      st.blink = p < 1 ? Math.sin(p * Math.PI) : 0;
      if (p >= 1) {
        this._blinkStart = -1;
        if (this._doubleBlink) { this._doubleBlink = false; this._nextBlink = t + 180; }
        else { const [lo, hi] = beh.blinkIntervalMs || [2200, 6000]; this._nextBlink = t + rand(lo, hi); }
      }
    }

    // gaze saccades
    if (this._pointerGaze && t < this._pointerGaze.until) {
      this.target.gazeX = this._pointerGaze.x; this.target.gazeY = this._pointerGaze.y;
    } else if (t >= this._nextSaccade) {
      const amp = this.mode === "thinking" ? 0.9 : 0.45;
      this.target.gazeX = rand(-amp, amp);
      this.target.gazeY = this.mode === "thinking" ? rand(0.2, 0.7) : rand(-0.3, 0.3);
      const [lo, hi] = beh.saccadeIntervalMs || [900, 3200];
      this._nextSaccade = t + rand(lo, hi);
    }
    st.gazeX = lerp(st.gazeX, this.target.gazeX, clamp(dt * 12));
    st.gazeY = lerp(st.gazeY, this.target.gazeY, clamp(dt * 12));

    // head motion
    const sway = (beh.headSway ?? 1) * motion;
    const ts = t / 1000;
    let hx = Math.sin(ts * 0.45) * 0.006 * sway + Math.sin(ts * 1.3) * 0.0015 * sway;
    let hy = Math.sin(ts * 0.8) * 0.004 * sway + (this.speaking ? Math.sin(ts * 3.1) * 0.004 * st.mouth.open : 0);
    let roll = Math.sin(ts * 0.33) * 0.015 * sway;
    if (this.mode === "listening") roll += 0.035 * sway;
    if (this.mode === "thinking") { hx += 0.008 * sway; hy += 0.004 * sway; }
    hx += st.gazeX * 0.004;
    st.headX = lerp(st.headX, hx, clamp(dt * 4));
    st.headY = lerp(st.headY, hy, clamp(dt * 4));
    st.headRoll = lerp(st.headRoll, roll, clamp(dt * 3));

    // mouth
    let targetMouth = VISEME_SHAPES.sil;
    if (this.speaking) {
      const audioShape = this._analyser && !this._timeline ? this._audioViseme() : null;
      if (audioShape) targetMouth = audioShape;
      else if (this._timeline) {
        const ms = (t - this._timelineStart) * (this._timelineScale || 1);
        this.viseme = visemeAt(this._timeline, ms);
        targetMouth = VISEME_SHAPES[this.viseme] || VISEME_SHAPES.sil;
        if (ms > this._timeline.duration) { this.stopSpeaking(); this._emit("speech-timeline-end", {}); }
      } else targetMouth = VISEME_SHAPES[this.viseme] || VISEME_SHAPES.sil;
    }
    const k = clamp(dt * 18);
    for (const key of ["open", "wide", "round", "press", "teeth"]) st.mouth[key] = lerp(st.mouth[key], targetMouth[key] || 0, k);

    // expression
    const ex = EXPRESSION_PARAMS[this.expression] || EXPRESSION_PARAMS.neutral;
    const ke = clamp(dt * 5);
    for (const key of Object.keys(ex)) st.expr[key] = lerp(st.expr[key] ?? ex[key], ex[key], ke);
    // blink also slightly affected by squint
    const blinkOut = Math.max(st.blink, clamp((st.expr.squint || 0) * 0.35));

    if (this.renderer) {
      const resolve = (ch) => {
        const asset = (this.persona && this.persona.asset) || {};
        const map = asset.morphMap || {};
        const v = map[ch] || ch;
        return Array.isArray(v) ? v : [v];
      };
      this.renderer.render({ ...st, blink: blinkOut }, resolve);
    }

    this._frames++;
    if (!this._fpsT) this._fpsT = t;
    if (t - this._fpsT >= 1000) { this.fps = Math.round((this._frames * 1000) / (t - this._fpsT)); this._frames = 0; this._fpsT = t; }
  }

  destroy() {
    this.stop();
    if (this._ro) this._ro.disconnect();
    window.removeEventListener("pointermove", this._onPointer);
    try { this.renderer && this.renderer.dispose(); } catch (_) { /* noop */ }
    this.canvas.remove();
  }
}

export default { DigitalHumanEngine, VISEME_SHAPES, EXPRESSION_PARAMS, textToVisemeTimeline, visemeAt, detectExpression, loadChineseVisemeTable };
