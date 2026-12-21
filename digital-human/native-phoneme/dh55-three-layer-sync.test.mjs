import test from "node:test";
import assert from "node:assert/strict";
import { compileThreeLayerSyncTimeline } from "./dh55-three-layer-sync.mjs";

function inputs() {
  const hash = "a".repeat(64);
  const lyric = {
    method: "DH46_HUMAN_REVIEWED_LYRIC_PHONE_TIMELINE",
    alignmentStatus: "human_reviewed",
    sourceAudioSha256: hash,
    durationMs: 2000,
    syllables: [
      { id: "s1", text: "你", pinyin: "ni", tone: 3, startMs: 0, endMs: 1000,
        phones: [{ symbol: "n", startMs: 0, endMs: 120 }, { symbol: "i", startMs: 120, endMs: 400 }] },
      { id: "s2", text: "好", pinyin: "hao", tone: 3, startMs: 1000, endMs: 2000,
        phones: [{ symbol: "h", startMs: 1000, endMs: 1120 }, { symbol: "a", startMs: 1120, endMs: 1500 }, { symbol: "o", startMs: 1500, endMs: 1700 }] }
    ]
  };
  const bridge = {
    method: "DH53_REVIEWED_NOTE_SYLLABLE_BRIDGE",
    sourceAudioSha256: hash,
    automaticTimingMutation: false,
    noteTimeline: [
      { noteId: "n1", syllableId: "s1", startMs: 0, endMs: 500, midi: 60 },
      { noteId: "n2", syllableId: "s1", startMs: 500, endMs: 1000, midi: 62 },
      { noteId: "n3", syllableId: "s2", startMs: 1000, endMs: 2000, midi: 64 }
    ]
  };
  return { lyric, bridge };
}
test("builds syllable, phoneme, and note layers with melisma mapping", () => {
  const { lyric, bridge } = inputs();
  const result = compileThreeLayerSyncTimeline(lyric, bridge);
  assert.equal(result.layers.syllables[0].noteMappingStatus, "multi_note_melisma");
  assert.equal(result.layers.phonemes.find(x => x.phone === "i").noteIds.length, 2);
  assert.equal(result.layers.phonemes.find(x => x.phone === "n").noteIds.length, 0);
  assert.equal(result.summary.noteCount, 3);
});
test("creates review-only vowel extension suggestions without mutating DH46", () => {
  const { lyric, bridge } = inputs();
  const original = lyric.syllables[0].phones[1].endMs;
  const result = compileThreeLayerSyncTimeline(lyric, bridge);
  assert.equal(result.vowelHoldSuggestions[0].suggestedEndMs, 1000);
  assert.equal(result.vowelHoldSuggestions[0].accepted, false);
  assert.equal(lyric.syllables[0].phones[1].endMs, original);
});
test("reports unmapped syllables without inventing notes", () => {
  const { lyric, bridge } = inputs();
  bridge.noteTimeline = bridge.noteTimeline.slice(0, 2);
  const result = compileThreeLayerSyncTimeline(lyric, bridge);
  assert.equal(result.layers.syllables[1].noteMappingStatus, "unmapped");
});
test("rejects mismatched source hashes and notes outside syllables", () => {
  const a = inputs(); a.bridge.sourceAudioSha256 = "b".repeat(64);
  assert.throws(() => compileThreeLayerSyncTimeline(a.lyric, a.bridge), /SOURCE_AUDIO_HASH_MISMATCH/);
  const b = inputs(); b.bridge.noteTimeline[0].endMs = 1200;
  assert.throws(() => compileThreeLayerSyncTimeline(b.lyric, b.bridge), /NOTE_OUTSIDE_SYLLABLE/);
});
test("rejects overlapping notes and unreviewed lyric timelines", () => {
  const a = inputs(); a.bridge.noteTimeline[1].startMs = 400;
  assert.throws(() => compileThreeLayerSyncTimeline(a.lyric, a.bridge), /NOTE_TIMELINE_OVERLAP_OR_ORDER_INVALID/);
  const b = inputs(); b.lyric.alignmentStatus = "draft_needs_review";
  assert.throws(() => compileThreeLayerSyncTimeline(b.lyric, b.bridge), /DH46_REVIEWED_TIMELINE_REQUIRED/);
});
