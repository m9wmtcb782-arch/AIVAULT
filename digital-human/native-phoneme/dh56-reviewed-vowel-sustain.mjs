/**
 * DH-56 reviewed singing-vowel sustain timing adapter.
 * Applies only explicitly approved DH-55 vowel-hold suggestions to a derived phoneme timeline.
 */
const finite = Number.isFinite;
function assert(condition, code) { if (!condition) throw new TypeError(code); }
function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00.000Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function applyReviewedVowelSustain(syncTimeline, approvals = []) {
  assert(syncTimeline?.method === "DH55_THREE_LAYER_HUMAN_REVIEWED_SYNC",
    "DH55_SYNC_TIMELINE_REQUIRED");
  assert(syncTimeline.automaticTimingMutation === false, "DH55_SOURCE_MUST_BE_IMMUTABLE");
  assert(typeof syncTimeline.sourceAudioSha256 === "string" &&
    /^[a-f0-9]{64}$/i.test(syncTimeline.sourceAudioSha256), "SOURCE_AUDIO_HASH_REQUIRED");
  assert(Array.isArray(syncTimeline.layers?.syllables) &&
    Array.isArray(syncTimeline.layers?.phonemes) &&
    Array.isArray(syncTimeline.layers?.notes), "DH55_LAYERS_REQUIRED");
  assert(Array.isArray(syncTimeline.vowelHoldSuggestions), "DH55_VOWEL_SUGGESTIONS_REQUIRED");
  assert(Array.isArray(approvals), "APPROVALS_ARRAY_REQUIRED");

  const syllables = new Map(syncTimeline.layers.syllables.map(item => [item.syllableId, item]));
  const phonemes = syncTimeline.layers.phonemes.map(phone => ({ ...phone }));
  const notes = new Map(syncTimeline.layers.notes.map(note => [note.noteId, note]));
  const suggestions = new Map(syncTimeline.vowelHoldSuggestions.map(item =>
    [item.syllableId + ":" + item.phone, item]));
  const seen = new Set();
  const applied = [];
  const rejected = [];

  for (const approval of approvals) {
    assert(approval && typeof approval.syllableId === "string" &&
      typeof approval.phone === "string", "APPROVAL_TARGET_REQUIRED");
    const key = approval.syllableId + ":" + approval.phone;
    assert(!seen.has(key), "DUPLICATE_VOWEL_APPROVAL");
    seen.add(key);
    const suggestion = suggestions.get(key);
    assert(suggestion, "VOWEL_SUSTAIN_SUGGESTION_NOT_FOUND");
    assert(approval.status === "approved" && approval.accepted === true,
      "VOWEL_SUSTAIN_NOT_APPROVED");
    assert(typeof approval.reviewerId === "string" && approval.reviewerId.trim(),
      "REVIEWER_REQUIRED");
    assert(validDate(approval.reviewedOn), "REVIEW_DATE_INVALID");
    assert(finite(approval.approvedEndMs) &&
      approval.approvedEndMs === suggestion.suggestedEndMs, "APPROVED_END_MISMATCH");
    const syllable = syllables.get(approval.syllableId);
    assert(syllable && approval.approvedEndMs <= syllable.endMs,
      "APPROVED_END_OUTSIDE_SYLLABLE");
    const phoneIndex = phonemes.findIndex(phone =>
      phone.syllableId === approval.syllableId && phone.phone === approval.phone);
    assert(phoneIndex >= 0, "VOWEL_PHONE_NOT_FOUND");
    const phone = phonemes[phoneIndex];
    assert(phone.startMs === suggestion.originalStartMs &&
      phone.endMs === suggestion.originalEndMs, "SOURCE_PHONE_BOUNDARY_MISMATCH");
    const laterPhone = phonemes.slice(phoneIndex + 1).find(item =>
      item.syllableId === approval.syllableId && item.startMs < approval.approvedEndMs);
    if (laterPhone) {
      rejected.push({
        syllableId: approval.syllableId,
        phone: approval.phone,
        code: "EXTENSION_WOULD_OVERLAP_FOLLOWING_PHONE",
        blockedByPhone: laterPhone.phone,
        accepted: false
      });
      continue;
    }
    const mappedNotes = suggestion.noteIds.map(id => notes.get(id));
    assert(mappedNotes.every(Boolean), "SUGGESTION_NOTE_REFERENCE_INVALID");
    const finalNoteEnd = Math.max(...mappedNotes.map(note => note.endMs));
    assert(finalNoteEnd === approval.approvedEndMs, "APPROVED_END_NOT_MATCHING_NOTE_TIMELINE");
    phonemes[phoneIndex] = {
      ...phone,
      endMs: approval.approvedEndMs,
      durationMs: approval.approvedEndMs - phone.startMs,
      timingSource: "DH56_HUMAN_APPROVED_SINGING_SUSTAIN",
      originalEndMs: phone.endMs,
      reviewerId: approval.reviewerId,
      reviewedOn: approval.reviewedOn
    };
    applied.push({
      syllableId: approval.syllableId,
      phone: approval.phone,
      originalEndMs: phone.endMs,
      approvedEndMs: approval.approvedEndMs,
      reviewerId: approval.reviewerId,
      reviewedOn: approval.reviewedOn
    });
  }

  return Object.freeze({
    schemaVersion: "1.0.0",
    method: "DH56_REVIEWED_VOWEL_SUSTAIN_TIMELINE",
    sourceAudioSha256: syncTimeline.sourceAudioSha256,
    durationMs: syncTimeline.durationMs,
    phonemes,
    appliedExtensions: applied,
    blockedExtensions: rejected,
    summary: {
      phonemeCount: phonemes.length,
      appliedExtensions: applied.length,
      blockedExtensions: rejected.length,
      awaitingApproval: syncTimeline.vowelHoldSuggestions.length - seen.size
    },
    sourceTimelineMutated: false,
    modelInference: false,
    automaticTimingMutation: false,
    uploaded: false,
    limitations: [
      "Only explicitly approved DH-55 vowel-hold suggestions are applied.",
      "An extension is blocked if it would overlap a later phoneme in the same syllable.",
      "No phoneme boundary is inferred from audio; the reviewer approves the exact end time.",
      "This produces a derived timing timeline, not facial mesh deformation or rendered lip-sync.",
      "Review provenance is recorded as supplied and is not independently authenticated."
    ]
  });
}
