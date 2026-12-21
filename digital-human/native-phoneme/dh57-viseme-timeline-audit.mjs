/**
 * DH-57 — Structural audit for DH-56 reviewed viseme timelines.
 * Read-only diagnostics; never edits keyframes or phone boundaries.
 */
export const DH57_SCHEMA = "aivault.dh57.viseme-timeline-audit.v1";
const DH56_SCHEMA = "aivault.dh56.reviewed-viseme-timeline.v1";
const DH48_SCHEMA = "aivault.dh48.native-viseme-timeline.v1";
const fail = code => {
  const error = new TypeError(code);
  error.code = code;
  throw error;
};
const finite = Number.isFinite;

export function auditDH57VisemeTimeline(input) {
  if (input?.schema !== DH56_SCHEMA) fail("DH57_DH56_INPUT_REQUIRED");
  const timeline = input.timeline;
  const provenance = input.reviewProvenance;
  if (!timeline || timeline.schema !== DH48_SCHEMA) fail("DH57_DH48_TIMELINE_REQUIRED");
  if (!provenance || !/^[a-f0-9]{64}$/i.test(provenance.sourceAudioSha256 ?? "") ||
      timeline.sourceAudioSha256?.toLowerCase() !== provenance.sourceAudioSha256.toLowerCase()) {
    fail("DH57_SOURCE_HASH_MISMATCH");
  }
  if (!finite(timeline.durationSeconds) || timeline.durationSeconds <= 0 ||
      timeline.durationSeconds > 600) fail("DH57_DURATION_INVALID");
  if (!Array.isArray(timeline.phones) || !Array.isArray(input.reviewedPhones) ||
      timeline.phones.length !== input.reviewedPhones.length ||
      !Array.isArray(timeline.visemeTracks)) fail("DH57_TIMELINE_ARRAYS_INVALID");

  const findings = [];
  const add = (code, severity, index = null, detail = null) =>
    findings.push(Object.freeze({ code, severity, phoneIndex: index, detail }));

  const tracks = new Map();
  for (const [trackIndex, track] of timeline.visemeTracks.entries()) {
    if (!track || typeof track.channel !== "string" || !track.channel.trim() ||
        !Array.isArray(track.keyframes) || tracks.has(track.channel)) {
      add("TRACK_SCHEMA_OR_DUPLICATE_INVALID", "ERROR", null, String(trackIndex));
      continue;
    }
    tracks.set(track.channel, track);
    let previousTime = -Infinity;
    for (const [frameIndex, frame] of track.keyframes.entries()) {
      if (!frame || !finite(frame.time) || !finite(frame.weight) ||
          frame.time < 0 || frame.time > timeline.durationSeconds ||
          frame.weight < 0 || frame.weight > 1 || frame.time <= previousTime) {
        add("KEYFRAME_INVALID_OR_UNSORTED", "ERROR", null, track.channel + ":" + frameIndex);
        break;
      }
      previousTime = frame.time;
    }
    if (!track.keyframes.length) add("EMPTY_VISEME_TRACK", "WARNING", null, track.channel);
  }

  let silenceCount = 0;
  let voicedCount = 0;
  for (let index = 0; index < timeline.phones.length; index++) {
    const phone = timeline.phones[index];
    const reviewed = input.reviewedPhones[index];
    if (!phone || !reviewed || phone.phone !== reviewed.phone ||
        !finite(phone.startSeconds) || !finite(phone.endSeconds) ||
        Math.abs(phone.startSeconds - reviewed.startMs / 1000) > 1e-9 ||
        Math.abs(phone.endSeconds - reviewed.endMs / 1000) > 1e-9) {
      add("REVIEWED_PHONE_BOUNDARY_MISMATCH", "ERROR", index);
      continue;
    }
    if (phone.viseme === "sil") {
      silenceCount++;
      continue;
    }
    voicedCount++;
    const track = tracks.get(phone.viseme);
    if (!track) {
      add("PHONE_VISEME_TRACK_MISSING", "ERROR", index, String(phone.viseme));
      continue;
    }
    const active = track.keyframes.some(frame =>
      finite(frame.time) && finite(frame.weight) &&
      frame.time >= phone.startSeconds && frame.time <= phone.endSeconds &&
      frame.weight > 0
    );
    if (!active) add("PHONE_HAS_NO_ACTIVE_VISEME_KEYFRAME", "ERROR", index, String(phone.viseme));
  }

  const errors = findings.filter(item => item.severity === "ERROR").length;
  const warnings = findings.filter(item => item.severity === "WARNING").length;
  return Object.freeze({
    schema: DH57_SCHEMA,
    status: errors ? "STRUCTURAL_ISSUES_FOUND" : warnings ? "WARNINGS_ONLY" : "STRUCTURE_VALID",
    sourceAudioSha256: provenance.sourceAudioSha256.toLowerCase(),
    reviewBatchId: provenance.reviewBatchId,
    phoneCount: timeline.phones.length,
    voicedPhoneCount: voicedCount,
    silencePhoneCount: silenceCount,
    trackCount: timeline.visemeTracks.length,
    errorCount: errors,
    warningCount: warnings,
    findings: Object.freeze(findings),
    policy: "READ_ONLY_AUDIT; NO_BOUNDARY_OR_KEYFRAME_MUTATION",
    limitations: Object.freeze([
      "Structural validity does not establish phonetic correctness or perceptual lip-sync quality.",
      "The audit does not evaluate coarticulation, face mesh deformation or singing expressiveness.",
      "Rule-based DH-48 viseme assignments require phonetic review and real recording evaluation."
    ])
  });
}
