/**
 * DH-53 — Native singing/lyric prosody bridge.
 * Joins already-computed DH-47 forced-alignment segments with DH-49
 * singing-analysis frames. It does not perform alignment or voice detection.
 */
export const DH53_SCHEMA = "aivault.dh53.singing-lyric-prosody.v1";
const fail = code => { const e = new TypeError(code); e.code = code; throw e; };
const finite = Number.isFinite;
function validate(alignment, singing) {
  if (!alignment || alignment.schema !== "aivault.dh47.forced-alignment.v1") fail("DH53_DH47_ALIGNMENT_REQUIRED");
  if (!singing || singing.schema !== "aivault.dh49.native-singing-analysis.v1") fail("DH53_DH49_ANALYSIS_REQUIRED");
  const aHash = alignment.sourceAudioSha256, sHash = singing.sourceAudioSha256;
  if (!/^[a-f0-9]{64}$/.test(aHash ?? "") || !/^[a-f0-9]{64}$/.test(sHash ?? "")) fail("DH53_SOURCE_HASH_REQUIRED");
  if (aHash !== sHash) fail("DH53_SOURCE_AUDIO_HASH_MISMATCH");
  if (!Array.isArray(alignment.segments) || !alignment.segments.length) fail("DH53_ALIGNMENT_SEGMENTS_REQUIRED");
  if (!Array.isArray(singing.frames) || !singing.frames.length) fail("DH53_SINGING_FRAMES_REQUIRED");
  if (!finite(singing.frameMs) || singing.frameMs <= 0 || !finite(singing.hopMs) || singing.hopMs <= 0) fail("DH53_FRAME_TIMING_INVALID");
  if (!Number.isInteger(singing.sampleRate) || singing.sampleRate < 8000 || singing.sampleRate > 192000) fail("DH53_SAMPLE_RATE_INVALID");
  if (alignment.segments.length > 10000 || singing.frames.length > 50000) fail("DH53_INPUT_BUDGET_EXCEEDED");
  let previousEnd = -Infinity;
  for (const [i, segment] of alignment.segments.entries()) {
    if (!finite(segment.startMs) || !finite(segment.endMs) || segment.startMs < 0 || segment.endMs <= segment.startMs || segment.startMs < previousEnd) fail("DH53_SEGMENT_TIME_INVALID_" + i);
    if (typeof segment.phone !== "string" || !segment.phone.trim()) fail("DH53_SEGMENT_PHONE_INVALID_" + i);
    previousEnd = segment.endMs;
  }
  let previousCenter = -Infinity;
  for (const [i, frame] of singing.frames.entries()) {
    if (!finite(frame.centerMs) || frame.centerMs <= previousCenter) fail("DH53_FRAME_TIME_INVALID_" + i);
    if (frame.f0Hz !== null && (!finite(frame.f0Hz) || frame.f0Hz <= 0)) fail("DH53_F0_INVALID_" + i);
    if (typeof frame.voiced !== "boolean") fail("DH53_VOICED_FLAG_INVALID_" + i);
    if (!finite(frame.accompanimentRiskScore) || frame.accompanimentRiskScore < 0 || frame.accompanimentRiskScore > 1) fail("DH53_ACCOMPANIMENT_RISK_INVALID_" + i);
    previousCenter = frame.centerMs;
  }
}
function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a,b)=>a-b), middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle-1] + sorted[middle]) / 2;
}
function overlap(aStart,aEnd,bStart,bEnd) {
  return Math.max(0, Math.min(aEnd,bEnd) - Math.max(aStart,bStart));
}
export function buildDH53SingingLyricProsody(alignment, singing) {
  validate(alignment, singing);
  const segments = alignment.segments.map(segment => {
    const selected = singing.frames.filter(frame => frame.centerMs >= segment.startMs && frame.centerMs < segment.endMs);
    const voiced = selected.filter(frame => frame.voiced && finite(frame.f0Hz) && frame.f0Hz > 0);
    const pitches = voiced.map(frame => frame.f0Hz);
    const segmentMedian = median(pitches);
    const notes = (singing.notes ?? []).filter(note => finite(note.startMs) && finite(note.endMs) && overlap(segment.startMs,segment.endMs,note.startMs,note.endMs) > 0);
    const risk = selected.map(frame => frame.accompanimentRiskScore);
    const vibratoCount = selected.filter(frame => frame.vibratoDetected === true).length;
    return {
      ...segment,
      singingProsody: {
        frameCount: selected.length,
        voicedFrameCount: voiced.length,
        voicedFrameRatio: selected.length ? Number((voiced.length / selected.length).toFixed(4)) : null,
        medianF0Hz: segmentMedian === null ? null : Number(segmentMedian.toFixed(2)),
        minF0Hz: pitches.length ? Number(Math.min(...pitches).toFixed(2)) : null,
        maxF0Hz: pitches.length ? Number(Math.max(...pitches).toFixed(2)) : null,
        vibratoFrameRatio: selected.length ? Number((vibratoCount / selected.length).toFixed(4)) : null,
        meanAccompanimentRisk: risk.length ? Number((risk.reduce((a,b)=>a+b,0) / risk.length).toFixed(4)) : null,
        overlappingNoteEvents: notes.map(note => ({
          startMs: Math.max(segment.startMs,note.startMs),
          endMs: Math.min(segment.endMs,note.endMs),
          midi: finite(note.midi) ? note.midi : null,
          frequencyHz: finite(note.frequencyHz) ? note.frequencyHz : null
        })),
        status: selected.length ? "PROSODY_ESTIMATE_ATTACHED" : "NO_OVERLAPPING_SINGING_FRAMES"
      }
    };
  });
  const voicedSegments = segments.filter(x => x.singingProsody.voicedFrameCount > 0).length;
  return {
    schema: DH53_SCHEMA,
    engine: "AIVAULT_DH53_NATIVE_SINGING_LYRIC_PROSODY_BRIDGE",
    sourceAudioSha256: alignment.sourceAudioSha256,
    alignmentSchema: alignment.schema,
    singingSchema: singing.schema,
    sampleRate: singing.sampleRate,
    frameMs: singing.frameMs,
    hopMs: singing.hopMs,
    segmentCount: segments.length,
    segmentsWithVoicedEvidence: voicedSegments,
    segments,
    interpretation: "DH47_TEXT_ALIGNMENT_ENRICHED_WITH_DH49_MIXED_AUDIO_PROSODY_ESTIMATES",
    limitations: [
      "The DH-47 alignment is accepted as supplied; DH-53 does not verify or improve its phone boundaries.",
      "DH-49 pitch may track instruments as well as a singer because the input is a mixed mono signal.",
      "Vibrato and accompaniment-risk fields remain heuristic and are not calibrated probabilities.",
      "No vocal isolation, ASR, speaker identification, lyric correction or facial animation is performed.",
      "Real singing recordings and perceptual alignment quality require rights-cleared evaluation."
    ]
  };
}
