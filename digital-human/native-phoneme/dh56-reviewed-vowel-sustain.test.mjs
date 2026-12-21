import test from "node:test";
import assert from "node:assert/strict";
import { applyReviewedVowelSustain } from "./dh56-reviewed-vowel-sustain.mjs";

function timeline() {
  const hash = "a".repeat(64);
  return {
    method: "DH55_THREE_LAYER_HUMAN_REVIEWED_SYNC",
    sourceAudioSha256: hash, durationMs: 2000, automaticTimingMutation: false,
    layers: {
      syllables: [
        { syllableId: "s1", startMs: 0, endMs: 1000 },
        { syllableId: "s2", startMs: 1000, endMs: 2000 }
      ],
      phonemes: [
        { syllableId: "s1", phone: "n", startMs: 0, endMs: 120 },
        { syllableId: "s1", phone: "i", startMs: 120, endMs: 400 },
        { syllableId: "s2", phone: "h", startMs: 1000, endMs: 1120 },
        { syllableId: "s2", phone: "a", startMs: 1120, endMs: 1500 },
        { syllableId: "s2", phone: "o", startMs: 1500, endMs: 1700 }
      ],
      notes: [
        { noteId: "n1", syllableId: "s1", startMs: 0, endMs: 500, midi: 60 },
        { noteId: "n2", syllableId: "s1", startMs: 500, endMs: 1000, midi: 62 }
      ]
    },
    vowelHoldSuggestions: [
      { syllableId: "s1", phone: "i", originalStartMs: 120, originalEndMs: 400,
        suggestedEndMs: 1000, noteIds: ["n1", "n2"], accepted: false }
    ]
  };
}
function approval(overrides = {}) {
  return { syllableId: "s1", phone: "i", status: "approved", accepted: true,
    approvedEndMs: 1000, reviewerId: "reviewer-1", reviewedOn: "2026-12-21", ...overrides };
}
test("applies only the exact human-approved vowel sustain", () => {
  const source = timeline();
  const result = applyReviewedVowelSustain(source, [approval()]);
  assert.equal(result.phonemes[1].endMs, 1000);
  assert.equal(result.phonemes[1].timingSource, "DH56_HUMAN_APPROVED_SINGING_SUSTAIN");
  assert.equal(result.sourceTimelineMutated, false);
  assert.equal(source.layers.phonemes[1].endMs, 400);
});
test("leaves original phoneme timing untouched when there is no approval", () => {
  const result = applyReviewedVowelSustain(timeline());
  assert.equal(result.phonemes[1].endMs, 400);
  assert.equal(result.summary.awaitingApproval, 1);
});
test("blocks extension that would overlap a later consonant", () => {
  const source = timeline();
  source.vowelHoldSuggestions[0].suggestedEndMs = 1000;
  source.layers.phonemes.splice(2, 0, { syllableId: "s1", phone: "n", startMs: 400, endMs: 600 });
  const result = applyReviewedVowelSustain(source, [approval()]);
  assert.equal(result.blockedExtensions[0].code, "EXTENSION_WOULD_OVERLAP_FOLLOWING_PHONE");
  assert.equal(result.phonemes[1].endMs, 400);
});
test("rejects mismatched end times, unapproved changes, and invalid reviewer dates", () => {
  assert.throws(() => applyReviewedVowelSustain(timeline(), [approval({ approvedEndMs: 900 })]), /APPROVED_END_MISMATCH/);
  assert.throws(() => applyReviewedVowelSustain(timeline(), [approval({ accepted: false })]), /VOWEL_SUSTAIN_NOT_APPROVED/);
  assert.throws(() => applyReviewedVowelSustain(timeline(), [approval({ reviewedOn: "2026-02-31" })]), /REVIEW_DATE_INVALID/);
});
test("rejects duplicate approvals and missing note references", () => {
  assert.throws(() => applyReviewedVowelSustain(timeline(), [approval(), approval()]), /DUPLICATE_VOWEL_APPROVAL/);
  const source = timeline(); source.vowelHoldSuggestions[0].noteIds = ["missing"];
  assert.throws(() => applyReviewedVowelSustain(source, [approval()]), /SUGGESTION_NOTE_REFERENCE_INVALID/);
});
