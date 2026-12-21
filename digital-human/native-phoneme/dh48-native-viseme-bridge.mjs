/**
 * DH-48 — AIVAULT native Mandarin phone-to-viseme bridge.
 * Consumes DH-47 forced-alignment segments; performs no recognition or alignment.
 * The mapping is an explicit CPU rule table, not a learned articulatory model.
 */

export const DH48_SCHEMA = "aivault.dh48.native-viseme-timeline.v1";
export const DH48_VISEMES = Object.freeze([
  "sil", "PP", "FF", "TH", "DD", "kk", "CH", "SS", "nn", "RR",
  "aa", "E", "I", "O", "U"
]);

const INITIAL_MAP = Object.freeze({
  b: "PP", p: "PP", m: "PP",
  f: "FF",
  d: "DD", t: "DD",
  n: "nn", l: "nn",
  g: "kk", k: "kk", h: "kk",
  zh: "CH", ch: "CH", j: "CH", q: "CH",
  sh: "SS", x: "SS", z: "SS", c: "SS", s: "SS",
  r: "RR"
});

const FINAL_MAP = Object.freeze({
  a: "aa", ia: "aa", ua: "aa", an: "aa", ang: "aa",
  iang: "aa", uang: "aa",
  o: "O", uo: "O", ao: "O", iao: "O", ong: "O", iong: "O",
  e: "E", ê: "E", ie: "E", ve: "E", üe: "E", ian: "E",
  üan: "E", en: "E", eng: "E", uen: "E", ueng: "E",
  ai: "I", uai: "I", ei: "E", uei: "E",
  i: "I", iao: "O", iu: "U", iou: "U", in: "I", ing: "I",
  u: "U", v: "U", ui: "U", ou: "U", uan: "U", un: "U",
  uang: "aa", ueng: "E", vn: "U", van: "E",
  er: "RR", "ɻ̩": "RR", "ɿ": "I",
  // Explicitly retained for DH-37 orthographic spellings.
  yi: "I", yu: "U"
});

const SILENCE = new Set(["sil", "sp", "pau", "silence", "<sil>"]);
const fail = (code, detail = "") => {
  const error = new TypeError(detail ? code + ": " + detail : code);
  error.code = code;
  throw error;
};
const finite = Number.isFinite;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

function mapPhone(phone) {
  const key = String(phone ?? "").normalize("NFC").trim().toLowerCase();
  if (!key) fail("DH48_PHONE_EMPTY");
  if (SILENCE.has(key)) return "sil";
  if (Object.hasOwn(INITIAL_MAP, key)) return INITIAL_MAP[key];
  if (Object.hasOwn(FINAL_MAP, key)) return FINAL_MAP[key];
  fail("DH48_PHONE_UNMAPPED", key);
}

function envelope(time, event, attackSeconds, releaseSeconds) {
  if (event.viseme === "sil" || time < event.start || time > event.end) return 0;
  const duration = event.end - event.start;
  const attack = Math.min(attackSeconds, duration / 2);
  const release = Math.min(releaseSeconds, duration / 2);
  const attackWeight = attack > 0 ? clamp((time - event.start) / attack, 0, 1) : 1;
  const releaseWeight = release > 0 ? clamp((event.end - time) / release, 0, 1) : 1;
  return Math.min(attackWeight, releaseWeight);
}

/**
 * Convert a DH-47 result into DH-18-compatible visemeTracks.
 * options.durationSeconds may extend the timeline to include trailing silence.
 */
export function buildDH48VisemeTimeline(alignment, options = {}) {
  if (alignment?.schema !== "aivault.dh47.forced-alignment.v1") {
    fail("DH48_DH47_ALIGNMENT_REQUIRED");
  }
  if (!/^[a-f0-9]{64}$/i.test(alignment.sourceAudioSha256 ?? "")) {
    fail("DH48_SOURCE_AUDIO_HASH_REQUIRED");
  }
  if (!Array.isArray(alignment.segments) || alignment.segments.length < 1 || alignment.segments.length > 10000) {
    fail("DH48_SEGMENTS_INVALID");
  }
  const attackSeconds = options.attackSeconds ?? 0.018;
  const releaseSeconds = options.releaseSeconds ?? 0.032;
  if (!finite(attackSeconds) || attackSeconds < 0 || attackSeconds > 0.08 ||
      !finite(releaseSeconds) || releaseSeconds < 0 || releaseSeconds > 0.12) {
    fail("DH48_ENVELOPE_RANGE_INVALID");
  }

  const events = alignment.segments.map((segment, index) => {
    if (!finite(segment.startMs) || !finite(segment.endMs) ||
        segment.startMs < 0 || segment.endMs <= segment.startMs) {
      fail("DH48_SEGMENT_TIME_INVALID", String(index));
    }
    const start = segment.startMs / 1000;
    const end = segment.endMs / 1000;
    return Object.freeze({
      index,
      phone: String(segment.phone ?? ""),
      viseme: mapPhone(segment.phone),
      start,
      end,
      char: segment.char ?? null,
      pinyin: segment.pinyin ?? null,
      tone: segment.tone ?? null,
      alignmentScore: finite(segment.meanScore) ? segment.meanScore : null,
      frameCount: Number.isInteger(segment.frameCount) ? segment.frameCount : null
    });
  });

  for (let i = 1; i < events.length; i++) {
    if (events[i].start < events[i - 1].end - 1e-9) {
      fail("DH48_SEGMENTS_OVERLAP", String(i));
    }
  }

  const lastEnd = events.at(-1).end;
  const durationSeconds = options.durationSeconds ?? lastEnd;
  if (!finite(durationSeconds) || durationSeconds <= 0 || durationSeconds > 600 ||
      durationSeconds + 1e-9 < lastEnd) {
    fail("DH48_DURATION_INVALID");
  }

  const points = new Set([0, durationSeconds]);
  for (const event of events) {
    points.add(event.start);
    points.add(event.end);
    if (event.viseme !== "sil") {
      const duration = event.end - event.start;
      const attack = Math.min(attackSeconds, duration / 2);
      const release = Math.min(releaseSeconds, duration / 2);
      points.add(event.start + attack);
      points.add(event.end - release);
    }
  }
  const times = [...points].sort((a, b) => a - b);
  const visemeTracks = [];

  for (const channel of DH48_VISEMES) {
    const keyframes = times.map(time => {
      const weight = events.reduce((maximum, event) =>
        event.viseme === channel
          ? Math.max(maximum, envelope(time, event, attackSeconds, releaseSeconds))
          : maximum, 0);
      return Object.freeze({ time, weight: Number(weight.toFixed(6)) });
    });
    if (keyframes.some(frame => frame.weight > 0)) {
      visemeTracks.push(Object.freeze({
        channel,
        keyframes: Object.freeze(keyframes)
      }));
    }
  }

  return Object.freeze({
    schema: DH48_SCHEMA,
    animationVersion: "aivault-human-animation-v1",
    durationSeconds,
    loop: false,
    visemeTracks: Object.freeze(visemeTracks),
    phones: Object.freeze(events.map(event => Object.freeze({
      phone: event.phone,
      viseme: event.viseme,
      startSeconds: event.start,
      endSeconds: event.end,
      char: event.char,
      pinyin: event.pinyin,
      tone: event.tone,
      alignmentScore: event.alignmentScore,
      frameCount: event.frameCount
    }))),
    sourceAudioSha256: alignment.sourceAudioSha256,
    sourceAlignmentSchema: alignment.schema,
    sourceModelVersion: alignment.modelVersion ?? null,
    mappingVersion: "aivault-dh48-mandarin-map-v1",
    mappingStatus: "RULE_BASED_REQUIRES_PHONETIC_REVIEW",
    limitations: Object.freeze([
      "NO_ASR_OR_FORCED_ALIGNMENT",
      "DH47_ALIGNMENT_IS_INPUT",
      "RULE_BASED_PHONE_TO_VISEME_MAPPING",
      "NO_COARTICULATION_MODEL",
      "NO_FACE_MESH_DEFORMATION",
      "SINGING_ARTICULATION_REQUIRES_REAL_RECORDING_VALIDATION"
    ])
  });
}

export function validateDH48Alignment(alignment, options = {}) {
  const result = buildDH48VisemeTimeline(alignment, options);
  return Object.freeze({
    valid: true,
    phoneCount: result.phones.length,
    visemeTrackCount: result.visemeTracks.length,
    durationSeconds: result.durationSeconds,
    sourceAudioSha256: result.sourceAudioSha256,
    mappingStatus: result.mappingStatus
  });
}
