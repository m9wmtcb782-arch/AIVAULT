import test from "node:test";
import assert from "node:assert/strict";
import { buildSingingAlignmentBridge } from "./dh53-singing-alignment-bridge.mjs";

const hash = "a".repeat(64);
function fixture() {
  const syllables = [
    { id: "s1", text: "你", pinyin: "ni3", tone: 3, startMs: 0, endMs: 500,
      reviewed: true, phones: [{ symbol: "n", startMs: 0, endMs: 180, confidence: 0.9 },
        { symbol: "i", startMs: 180, endMs: 500, confidence: 0.9 }] },
    { id: "s2", text: "好", pinyin: "hao3", tone: 3, startMs: 500, endMs: 1000,
      reviewed: true, phones: [{ symbol: "h", startMs: 500, endMs: 650, confidence: 0.9 },
        { symbol: "ao", startMs: 650, endMs: 1000, confidence: 0.9 }] }
  ];
  const phonemes = syllables.flatMap(s => s.phones.map(p => ({
    symbol: p.symbol, start: p.startMs / 1000, end: p.endMs / 1000,
    confidence: p.confidence, syllableId: s.id, text: s.text,
    pinyin: s.pinyin, tone: s.tone
  })));
  return {
    lyricTimeline: {
      method: "DH46_HUMAN_REVIEWED_LYRIC_PHONE_TIMELINE",
      durationMs: 1000, sourceAudioSha256: hash, syllables,
      phonemeTimeline: { durationSeconds: 1, sourceAudioSha256: hash, phonemes },
      alignmentStatus: "human_reviewed"
    },
    melodyAnalysis: {
      method: "DH51_MELODY_REFERENCE_RELATIVE_F0_ANALYSIS",
      frames: [{ timeMs: 0 }, { timeMs: 100 }, { timeMs: 200 }, { timeMs: 300 },
        { timeMs: 400 }, { timeMs: 500 }, { timeMs: 600 }, { timeMs: 700 },
        { timeMs: 800 }, { timeMs: 900 }],
      syllableContours: syllables.map(s => ({
        syllableId: s.id, medianResidualCents: 3, minResidualCents: -5,
        maxResidualCents: 6, residualSlopeCentsPerSecond: 2,
        melodyReferenceCoverage: 1
      }))
    },
    contourAnalysis: {
      method: "DH52_REVIEWABLE_SINGING_CONTOUR_HEURISTICS",
      syllables: syllables.map(s => ({
        syllableId: s.id, startMs: s.startMs, endMs: s.endMs,
        voicedCoverage: 0.95,
        residualPitch: { medianCents: 3, rangeCents: 11, slopeCentsPerSecond: 2, turningPoints: 0 },
        candidates: [{ type: "sustain_like", status: "REVIEW_REQUIRED" }]
      }))
    }
  };
}

test("builds DH20-compatible input and preserves human lexical tones", () => {
  const result = buildSingingAlignmentBridge(fixture());
  assert.equal(result.dh20Input.durationSeconds, 1);
  assert.equal(result.dh20Input.phonemes.length, 4);
  assert.equal(result.singingSyllables[0].lexicalTone, 3);
  assert.equal(result.singingSyllables[0].lexicalToneSource, "DH46_HUMAN_REVIEWED_ANNOTATION");
  assert.equal(result.requiresHumanReview, true);
});

test("preserves separate melody, contour and caller note-event dimensions", () => {
  const input = fixture();
  input.noteEvents = [{ syllableId: "s1", startMs: 100, endMs: 300, midiNote: 60 }];
  const result = buildSingingAlignmentBridge(input);
  assert.equal(result.singingSyllables[0].melodyRelativePitch.medianResidualCents, 3);
  assert.equal(result.singingSyllables[0].contour.accepted, false);
  assert.equal(result.singingSyllables[0].noteEvents[0].midiNote, 60);
});

test("rejects source audio hash mismatch", () => {
  const input = fixture();
  input.lyricTimeline.phonemeTimeline.sourceAudioSha256 = "b".repeat(64);
  assert.throws(() => buildSingingAlignmentBridge(input), /SOURCE_AUDIO_HASH_MISMATCH/);
});

test("rejects missing or extra analysis syllables", () => {
  const input = fixture();
  input.contourAnalysis.syllables.pop();
  assert.throws(() => buildSingingAlignmentBridge(input), /SYLLABLE_COUNT_MISMATCH/);
});

test("rejects note events outside their syllable interval", () => {
  const input = fixture();
  input.noteEvents = [{ syllableId: "s1", startMs: 400, endMs: 600, midiNote: 62 }];
  assert.throws(() => buildSingingAlignmentBridge(input), /NOTE_EVENT_INVALID/);
});

test("rejects frame times outside the source duration and syllable interval mismatch", () => {
  const input = fixture();
  input.melodyAnalysis.frames[0].timeMs = 1200;
  assert.throws(() => buildSingingAlignmentBridge(input), /DH51_FRAME_TIME_INVALID/);
  const second = fixture();
  second.contourAnalysis.syllables[0].endMs = 450;
  assert.throws(() => buildSingingAlignmentBridge(second), /CONTOUR_INTERVAL_MISMATCH/);
});
