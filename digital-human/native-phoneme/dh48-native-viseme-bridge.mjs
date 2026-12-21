/**
 * DH-48 — AIVAULT native Mandarin phone-to-viseme bridge.
 * Consumes DH-47 segments or an explicit DH-75 CTC singing-alignment candidate;
 * performs no recognition, G2P or alignment.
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
 * Convert either a DH-47 forced-alignment result or the explicit DH-75 CTC
 * known-phoneme candidate envelope into DH-18-compatible visemeTracks.
 *
 * DH-75 phone symbols are passed through unchanged. Unsupported symbols are
 * rejected by mapPhone; this bridge never guesses a pronunciation or profile.
 */
export function buildDH48VisemeTimeline(alignment, options = {}) {
  const isDH47 = alignment?.schema === "aivault.dh47.forced-alignment.v1";
  const isDH75 = alignment?.schemaVersion === "1.0.0" &&
    alignment?.method === "DH75_DH79_DH78_CTC_TO_DH74_KNOWN_SINGING_ALIGNMENT" &&
    alignment?.status === "CANDIDATE_REQUIRES_HUMAN_REVIEW" &&
    alignment?.automaticLyricRecognition === false &&
    alignment?.modelInference === true &&
    alignment?.uploaded === false &&
    alignment?.alignment?.schemaVersion === "1.0.0" &&
    alignment?.alignment?.method === "DH74_MONOTONIC_DURATION_CONSTRAINED_SINGING_ALIGNMENT" &&
    alignment?.alignment?.alignmentStatus === "candidate_requires_human_review" &&
    alignment?.alignment?.automaticAlignmentCandidate === true &&
    alignment?.alignment?.modelInference === false &&
    alignment?.alignment?.sourceTimelineMutated === false &&
    alignment?.alignment?.durationModel === "DH83_LOGNORMAL_PHONE_DURATION" &&
    alignment?.acoustic?.schemaVersion === "1.0.0" &&
    alignment?.acoustic?.method === "DH75_DH79_DH78_CTC_PHONE_POSTERIORS" &&
    alignment?.acoustic?.modelArchitecture === "AIVAULT_DH78_CTC_MLP_V1" &&
    alignment?.acoustic?.modelInference === true &&
    alignment?.acoustic?.modelTrainingVerified === false &&
    alignment?.acoustic?.requiresHumanReview === true &&
    alignment?.acoustic?.uploaded === false;

  if (!isDH47 && !isDH75) fail("DH48_ALIGNMENT_SCHEMA_UNSUPPORTED");

  const sourceAudioSha256 = alignment.sourceAudioSha256;
  if (!/^[a-f0-9]{64}$/i.test(sourceAudioSha256 ?? "")) {
    fail("DH48_SOURCE_AUDIO_HASH_REQUIRED");
  }

  let segments;
  let sourceDurationSeconds = null;
  let sourceMetadata;
  if (isDH47) {
    if (!Array.isArray(alignment.segments) || alignment.segments.length < 1 || alignment.segments.length > 10000) {
      fail("DH48_SEGMENTS_INVALID");
    }
    segments = alignment.segments;
    sourceMetadata = {
      sourceAlignmentSchema: alignment.schema,
      sourceAlignmentMethod: alignment.method ?? null,
      sourceAlignmentVersion: null,
      sourceAlignmentStatus: null,
      sourceModelVersion: alignment.modelVersion ?? null,
      sourceModelSha256: null,
      sourceModelTrainingVerified: null,
      candidateOnly: false
    };
  } else {
    const acoustic = alignment.acoustic;
    const forced = alignment.alignment;
    const sameHash = value => typeof value === "string" &&
      value.toLowerCase() === sourceAudioSha256.toLowerCase();
    if (!sameHash(acoustic.sourceAudioSha256) || !sameHash(forced.sourceAudioSha256) ||
        !/^[a-f0-9]{64}$/i.test(acoustic.checkpointSha256 ?? "") ||
        !finite(alignment.durationMs) || alignment.durationMs <= 0 || alignment.durationMs > 600_000 ||
        acoustic.durationMs !== alignment.durationMs || forced.durationMs !== alignment.durationMs ||
        !finite(acoustic.hopMs) || acoustic.hopMs <= 0 || forced.hopMs !== acoustic.hopMs ||
        !Array.isArray(acoustic.phoneInventory) || acoustic.phoneInventory.length < 1 ||
        new Set(acoustic.phoneInventory).size !== acoustic.phoneInventory.length ||
        !Array.isArray(acoustic.frameTimesMs) || !acoustic.frameTimesMs.length ||
        !Array.isArray(acoustic.frameProbabilities) ||
        acoustic.frameProbabilities.length !== acoustic.frameTimesMs.length ||
        !Array.isArray(acoustic.blankProbabilities) ||
        acoustic.blankProbabilities.length !== acoustic.frameTimesMs.length ||
        acoustic.frameTimesMs.some((time, index) =>
          !finite(time) || time < 0 || (index > 0 && time <= acoustic.frameTimesMs[index - 1])) ||
        acoustic.frameProbabilities.some(row =>
          !Array.isArray(row) || row.length !== acoustic.phoneInventory.length ||
          row.some(value => !finite(value) || value < 0 || value > 1) ||
          Math.abs(row.reduce((sum, value) => sum + value, 0) - 1) > 1e-6) ||
        acoustic.blankProbabilities.some(value => !finite(value) || value < 0 || value > 1) ||
        !Array.isArray(forced.phonemes) || forced.phonemes.length < 1 || forced.phonemes.length > 10000 ||
        forced.summary?.phonemeCount !== forced.phonemes.length ||
        forced.summary?.frameCount !== acoustic.frameTimesMs.length ||
        forced.summary?.coveredFrames !== acoustic.frameTimesMs.length ||
        Math.abs(alignment.durationMs - acoustic.frameTimesMs.length * acoustic.hopMs) > 1e-6) {
      fail("DH48_DH75_PROVENANCE_OR_SHAPE_INVALID");
    }
    const inventory = new Set(acoustic.phoneInventory);
    let previousFrameEnd = 0;
    segments = forced.phonemes.map((segment, index) => {
      const validFrames = Number.isInteger(segment?.startFrame) &&
        Number.isInteger(segment?.endFrame) &&
        Number.isInteger(segment?.durationFrames) &&
        segment.startFrame === previousFrameEnd &&
        segment.endFrame > segment.startFrame &&
        segment.endFrame - segment.startFrame === segment.durationFrames;
      const validTimes = finite(segment?.startMs) && finite(segment?.endMs) &&
        Math.abs(segment.startMs - segment.startFrame * acoustic.hopMs) <= 1e-6 &&
        Math.abs(segment.endMs - segment.endFrame * acoustic.hopMs) <= 1e-6 &&
        Math.abs(segment.durationMs - segment.durationFrames * acoustic.hopMs) <= 1e-6;
      if (!segment || typeof segment.symbol !== "string" || !inventory.has(segment.symbol) ||
          segment.requiresHumanReview !== true || !finite(segment.meanFramePosterior) ||
          segment.meanFramePosterior < 0 || segment.meanFramePosterior > 1 ||
          !validFrames || !validTimes) {
        fail("DH48_DH75_PHONEME_INVALID", String(index));
      }
      previousFrameEnd = segment.endFrame;
      return {
        phone: segment.symbol,
        startMs: segment.startMs,
        endMs: segment.endMs,
        char: segment.text ?? null,
        pinyin: null,
        tone: segment.tone ?? null,
        meanScore: segment.meanFramePosterior,
        frameCount: segment.durationFrames,
        syllableId: segment.syllableId ?? null,
        durationEvidence: segment.durationEvidence ?? null
      };
    });
    if (previousFrameEnd !== acoustic.frameTimesMs.length) {
      fail("DH48_DH75_PHONEME_COVERAGE_INCOMPLETE");
    }
    sourceDurationSeconds = alignment.durationMs / 1000;
    if (options.durationSeconds !== undefined &&
        (!finite(options.durationSeconds) || Math.abs(options.durationSeconds - sourceDurationSeconds) > 1e-6)) {
      fail("DH48_DH75_DURATION_OVERRIDE_FORBIDDEN");
    }
    sourceMetadata = {
      sourceAlignmentSchema: null,
      sourceAlignmentMethod: alignment.method,
      sourceAlignmentVersion: alignment.schemaVersion,
      sourceAlignmentStatus: alignment.status,
      sourceModelVersion: acoustic.modelArchitecture,
      sourceModelSha256: acoustic.checkpointSha256.toLowerCase(),
      sourceModelTrainingVerified: false,
      candidateOnly: true
    };
  }

  const attackSeconds = options.attackSeconds ?? 0.018;
  const releaseSeconds = options.releaseSeconds ?? 0.032;
  if (!finite(attackSeconds) || attackSeconds < 0 || attackSeconds > 0.08 ||
      !finite(releaseSeconds) || releaseSeconds < 0 || releaseSeconds > 0.12) {
    fail("DH48_ENVELOPE_RANGE_INVALID");
  }

  const events = segments.map((segment, index) => {
    if (!finite(segment.startMs) || !finite(segment.endMs) ||
        segment.startMs < 0 || segment.endMs <= segment.startMs ||
        (sourceDurationSeconds !== null && segment.endMs > sourceDurationSeconds * 1000 + 1e-6)) {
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
      frameCount: Number.isInteger(segment.frameCount) ? segment.frameCount : null,
      syllableId: segment.syllableId ?? null,
      durationEvidence: segment.durationEvidence ?? null
    });
  });

  for (let i = 1; i < events.length; i++) {
    if (events[i].start < events[i - 1].end - 1e-9) {
      fail("DH48_SEGMENTS_OVERLAP", String(i));
    }
  }

  const lastEnd = events.at(-1).end;
  const durationSeconds = sourceDurationSeconds ?? options.durationSeconds ?? lastEnd;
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
      frameCount: event.frameCount,
      syllableId: event.syllableId,
      durationEvidence: event.durationEvidence
    }))),
    sourceAudioSha256: sourceAudioSha256.toLowerCase(),
    ...sourceMetadata,
    productionEligible: false,
    mappingVersion: "aivault-dh48-mandarin-map-v1",
    mappingStatus: "RULE_BASED_REQUIRES_PHONETIC_REVIEW",
    limitations: Object.freeze([
      "NO_ASR_OR_FORCED_ALIGNMENT",
      "PHONE_TO_VISEME_MAPPING_IS_RULE_BASED",
      "NO_COARTICULATION_MODEL",
      "NO_FACE_MESH_DEFORMATION",
      "SINGING_ARTICULATION_REQUIRES_REAL_RECORDING_VALIDATION",
      ...(isDH75 ? [
        "DH75_CTC_ALIGNMENT_IS_CANDIDATE_ONLY",
        "DH78_MODEL_TRAINING_AND_EVALUATION_ARE_NOT_INDEPENDENTLY_VERIFIED",
        "UNKNOWN_PHONE_SYMBOLS_ARE_REJECTED_NOT_GUESSED"
      ] : ["DH47_ALIGNMENT_IS_INPUT"])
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
