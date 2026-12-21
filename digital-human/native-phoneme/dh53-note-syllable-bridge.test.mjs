import test from "node:test";
import assert from "node:assert/strict";
import { buildNoteSyllableBridge } from "./dh53-note-syllable-bridge.mjs";

function timeline() {
  return {
    schemaVersion: "1.0.0",
    method: "DH46_HUMAN_REVIEWED_LYRIC_PHONE_TIMELINE",
    alignmentStatus: "human_reviewed",
    durationMs: 2000,
    sourceAudioSha256: "a".repeat(64),
    syllables: [
      { id: "s1", text: "你", pinyin: "ni", tone: 3, startMs: 0, endMs: 1000, reviewed: true,
        phones: [{ symbol: "n", startMs: 0, endMs: 120 }, { symbol: "i", startMs: 120, endMs: 400 }] },
      { id: "s2", text: "好", pinyin: "hao", tone: 3, startMs: 1000, endMs: 2000, reviewed: true,
        phones: [{ symbol: "h", startMs: 1000, endMs: 1120 }, { symbol: "a", startMs: 1120, endMs: 1500 }, { symbol: "o", startMs: 1500, endMs: 1700 }] }
    ]
  };
}
function notes() {
  return [
    { noteId: "n1", syllableId: "s1", startMs: 0, endMs: 500, midi: 60, status: "approved", reviewed: true, reviewerId: "reviewer-a" },
    { noteId: "n2", syllableId: "s1", startMs: 500, endMs: 1000, midi: 62, status: "approved", reviewed: true, reviewerId: "reviewer-a" },
    { noteId: "n3", syllableId: "s2", startMs: 1000, endMs: 2000, midi: 64, status: "approved", reviewed: true, reviewerId: "reviewer-a" }
  ];
}
test("maps one syllable to multiple notes and flags melisma", () => {
  const result = buildNoteSyllableBridge(timeline(), notes());
  assert.equal(result.syllableMappings[0].status, "multi_note_melisma");
  assert.equal(result.syllableMappings[0].noteCount, 2);
  assert.equal(result.summary.melismaSyllables, 1);
});
test("suggests vowel extension but never mutates source boundaries", () => {
  const source = timeline(), originalEnd = source.syllables[0].phones[1].endMs;
  const result = buildNoteSyllableBridge(source, notes());
  assert.equal(result.vowelHoldSuggestions[0].suggestedEndMs, 1000);
  assert.equal(result.vowelHoldSuggestions[0].accepted, false);
  assert.equal(source.syllables[0].phones[1].endMs, originalEnd);
});
test("reports syllables without notes rather than inventing an alignment", () => {
  const result = buildNoteSyllableBridge(timeline(), notes().slice(0, 2));
  assert.equal(result.syllableMappings[1].status, "unmapped");
});
test("rejects unreviewed notes, invalid references, and overlaps", () => {
  const unreviewed = notes(); unreviewed[0].reviewed = false;
  assert.throws(() => buildNoteSyllableBridge(timeline(), unreviewed), /NOTE_ANNOTATION_NOT_REVIEWED/);
  const wrongRef = notes(); wrongRef[0].syllableId = "missing";
  assert.throws(() => buildNoteSyllableBridge(timeline(), wrongRef), /NOTE_SYLLABLE_REFERENCE_INVALID/);
  const overlap = notes(); overlap[1].startMs = 400;
  assert.throws(() => buildNoteSyllableBridge(timeline(), overlap), /NOTE_ORDER_OR_OVERLAP_INVALID/);
});
test("requires human-reviewed DH46 timeline and valid MIDI range", () => {
  const draft = timeline(); draft.alignmentStatus = "draft_needs_review";
  assert.throws(() => buildNoteSyllableBridge(draft, notes()), /LYRIC_TIMELINE_NOT_REVIEWED/);
  const badMidi = notes(); badMidi[0].midi = 200;
  assert.throws(() => buildNoteSyllableBridge(timeline(), badMidi), /MIDI_NOTE_INVALID/);
});
