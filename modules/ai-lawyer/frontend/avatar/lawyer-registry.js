/**
 * AIVAULT AI Lawyer — lawyer persona registry (Bot 04, Phase 1).
 *
 * Defines at least one professional lawyer persona (AIVAULT AI 法律顧問, male)
 * and keeps an extensible slot for a female lawyer and further personas.
 * Personas are AI consultants, NOT licensed attorneys; UI must say so.
 *
 * Asset schema (per persona.asset):
 *   kind: "procedural" | "gltf" | "vrm" | "portrait2d"
 *   modelUrl: optional GLB/VRM path (same-origin, licence must be recorded)
 *   portraitUrl: optional 2D portrait for the Canvas fallback
 *   license: SPDX / source note for any external asset
 *   morphMap: maps engine semantic channels -> model morph target names.
 *     Supports ARKit names (jawOpen, eyeBlinkLeft...), Oculus/Meta visemes
 *     (viseme_aa...), VRM expressions (aa, ih, ou, ee, oh, blink) and the
 *     custom head rig already present in this repo (h_expressions.*_h).
 */

export const VISEMES = Object.freeze([
  "sil", "PP", "FF", "TH", "DD", "kk", "CH", "SS", "nn", "RR", "aa", "E", "I", "O", "U",
]);

export const EXPRESSIONS = Object.freeze([
  "neutral", "listening", "thinking", "attentive", "empathetic", "serious", "smile", "surprised",
]);

/** Semantic morph channels the engine drives, independent of the model rig. */
export const MORPH_CHANNELS = Object.freeze([
  "jawOpen", "mouthClose", "mouthFunnel", "mouthPucker", "mouthSmile",
  "mouthStretch", "mouthPress", "mouthLowerDown", "visemeWide", "visemeRound",
  "eyeBlinkLeft", "eyeBlinkRight", "eyeLookX", "eyeLookY",
  "browInnerUp", "browDown", "browOuterUp", "cheekSquint",
]);

export const MORPH_PRESETS = Object.freeze({
  arkit: {
    jawOpen: "jawOpen", mouthClose: "mouthClose", mouthFunnel: "mouthFunnel", mouthPucker: "mouthPucker",
    mouthSmile: ["mouthSmileLeft", "mouthSmileRight"], mouthStretch: ["mouthStretchLeft", "mouthStretchRight"],
    mouthPress: ["mouthPressLeft", "mouthPressRight"], mouthLowerDown: ["mouthLowerDownLeft", "mouthLowerDownRight"],
    visemeWide: "mouthSmileLeft", visemeRound: "mouthFunnel",
    eyeBlinkLeft: "eyeBlinkLeft", eyeBlinkRight: "eyeBlinkRight",
    browInnerUp: "browInnerUp", browDown: ["browDownLeft", "browDownRight"], browOuterUp: ["browOuterUpLeft", "browOuterUpRight"],
    cheekSquint: ["cheekSquintLeft", "cheekSquintRight"],
  },
  oculus: {
    jawOpen: "viseme_aa", mouthFunnel: "viseme_O", mouthPucker: "viseme_U", visemeWide: "viseme_E",
    visemeRound: "viseme_O", mouthClose: "viseme_PP", mouthPress: "viseme_PP", mouthLowerDown: "viseme_FF",
    mouthStretch: "viseme_SS", eyeBlinkLeft: "eyeBlinkLeft", eyeBlinkRight: "eyeBlinkRight",
  },
  vrm: {
    jawOpen: "aa", mouthFunnel: "oh", mouthPucker: "ou", visemeWide: "ee", visemeRound: "oh",
    eyeBlinkLeft: "blink", eyeBlinkRight: "blink", mouthSmile: "happy", browDown: "angry",
  },
  // Mapping for the head rig already in this repo (assets/dark-star/technical-dark-star-avatar.glb).
  // Listed ONLY as a schema reference; that asset belongs to 暗星 and is not used by AI Lawyer.
  aivaultHeadRig: {
    jawOpen: ["h_expressions.MouthOpen_h", "h_expressions.Ljaw_h", "h_expressions.Rjaw_h"],
    visemeWide: "h_expressions.AE_AA_h", mouthFunnel: "h_expressions.AO_a_h", mouthPucker: "h_expressions.UW_U_h",
    visemeRound: "h_expressions.UH_OO_h", mouthLowerDown: "h_expressions.FV_h",
    eyeBlinkLeft: "h_expressions.LeyeClose_h", eyeBlinkRight: "h_expressions.ReyeClose_h",
    browDown: ["h_expressions.LbrowDown_h", "h_expressions.RbrowDown_h"],
    browOuterUp: ["h_expressions.LbrowUp_h", "h_expressions.RbrowUp_h"],
    mouthSmile: ["h_expressions.LsmileClose_h", "h_expressions.RsmileClose_h"],
  },
});

const personas = new Map();

function validatePersona(p) {
  if (!p || typeof p !== "object") throw new TypeError("persona 必須是物件");
  if (!p.id || !/^[a-z0-9][a-z0-9-]*$/.test(p.id)) throw new TypeError("persona.id 需為小寫英數與連字號");
  if (!p.name) throw new TypeError("persona.name 必填");
  if (p.gender && !["male", "female", "neutral"].includes(p.gender)) throw new TypeError("persona.gender 不合法");
  return true;
}

export function registerLawyer(persona) {
  validatePersona(persona);
  const normalized = {
    gender: "neutral",
    title: "AI 法律顧問",
    locale: "zh-TW",
    status: "active",
    licensedAttorney: false,
    voice: { lang: "zh-TW", pitch: 1, rate: 1, preferGender: persona.gender || "neutral", preferredVoiceHints: [] },
    appearance: {},
    asset: { kind: "procedural", modelUrl: null, portraitUrl: null, license: "procedural (generated in code, no external asset)", morphPreset: "arkit", morphMap: null },
    behaviour: { blinkIntervalMs: [2200, 6000], saccadeIntervalMs: [900, 3200], headSway: 1 },
    ...persona,
  };
  normalized.asset = { kind: "procedural", modelUrl: null, portraitUrl: null, license: "procedural (generated in code, no external asset)", morphPreset: "arkit", morphMap: null, ...(persona.asset || {}) };
  normalized.voice = { lang: "zh-TW", pitch: 1, rate: 1, preferGender: normalized.gender, preferredVoiceHints: [], ...(persona.voice || {}) };
  personas.set(normalized.id, Object.freeze(normalized));
  return personas.get(normalized.id);
}

export function unregisterLawyer(id) { return personas.delete(id); }
export function getLawyer(id) { return personas.get(id) || null; }
export function listLawyers({ includeSlots = true } = {}) {
  return [...personas.values()].filter((p) => includeSlots || p.status === "active");
}
export function getDefaultLawyer() {
  return personas.get(DEFAULT_LAWYER_ID) || listLawyers({ includeSlots: false })[0] || null;
}

/** Resolve semantic channel -> array of morph target names for a persona. */
export function resolveMorphTargets(persona, channel) {
  const asset = (persona && persona.asset) || {};
  const map = asset.morphMap || MORPH_PRESETS[asset.morphPreset || "arkit"] || {};
  const v = map[channel];
  if (!v) return [];
  return Array.isArray(v) ? v.slice() : [v];
}

export const DEFAULT_LAWYER_ID = "lin-mingyuan";

registerLawyer({
  id: "lin-mingyuan",
  name: "AIVAULT AI 法律顧問",
  title: "法律分析數位人",
  gender: "male",
  status: "active",
  description: "沉穩、條理清楚的男性專業律師形象，西裝領帶，語氣平和。",
  voice: { lang: "zh-TW", pitch: 0.9, rate: 0.98, preferGender: "male", preferredVoiceHints: ["Meijia", "Google 國語", "zh-TW", "Male"] },
  appearance: {
    skin: "#e8b892", skinShadow: "#c68d68", hair: "#1f1b1a", hairStyle: "short-side-part",
    suit: "#1f2a44", suitShadow: "#141c30", shirt: "#f4f6fa", tie: "#7a1f2b", tiePattern: "#9c3140",
    iris: "#3b2a20", lip: "#b56b62", brow: "#231d1b", glasses: false, facialHair: "none",
    background: ["#1d2b45", "#0f1728"],
  },
});

// Extensible slot: female lawyer. Appearance is predefined so the persona can be
// enabled later by flipping status to "active" (no code change needed elsewhere).
registerLawyer({
  id: "female-lawyer-slot",
  name: "女律師（預留）",
  title: "AI 法律顧問",
  gender: "female",
  status: "slot",
  description: "女性專業律師形象預留欄位，待命名與美術確認後啟用。",
  voice: { lang: "zh-TW", pitch: 1.12, rate: 1, preferGender: "female", preferredVoiceHints: ["Meijia", "Google 國語", "zh-TW", "Female"] },
  appearance: {
    skin: "#f0c4a4", skinShadow: "#cf9676", hair: "#2a1f1c", hairStyle: "shoulder-length",
    suit: "#2b2f3a", suitShadow: "#1c1f27", shirt: "#f7f3ee", tie: "#b08d57", tiePattern: "#c9a96e",
    iris: "#3a2a22", lip: "#b85c62", brow: "#2a201d", glasses: false, facialHair: "none",
    background: ["#23304a", "#111827"],
  },
});

export default { VISEMES, EXPRESSIONS, MORPH_CHANNELS, MORPH_PRESETS, registerLawyer, unregisterLawyer, getLawyer, listLawyers, getDefaultLawyer, resolveMorphTargets, DEFAULT_LAWYER_ID };
