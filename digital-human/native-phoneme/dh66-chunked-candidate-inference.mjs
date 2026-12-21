const MAX_DURATION_MS = 600_000;
const MAX_CHUNK_DURATION_MS = 20_000;
const MAX_CHUNKS = 32;
const MIN_FINAL_CHUNK_MS = 500;

const finite = Number.isFinite;
const isSha256 = value => typeof value === "string" && /^[a-f0-9]{64}$/i.test(value);
const round3 = value => Math.round(value * 1000) / 1000;

export function planDH66Chunks({
  durationMs,
  chunkDurationMs = MAX_CHUNK_DURATION_MS,
  overlapMs = 400,
  maxChunks = MAX_CHUNKS
} = {}) {
  if (!finite(durationMs) || durationMs <= 0 || durationMs > MAX_DURATION_MS) {
    throw new RangeError("DH66_DURATION_INVALID");
  }
  if (!Number.isInteger(chunkDurationMs) || chunkDurationMs < 2_000 ||
      chunkDurationMs > MAX_CHUNK_DURATION_MS) {
    throw new RangeError("DH66_CHUNK_DURATION_INVALID");
  }
  if (!Number.isInteger(overlapMs) || overlapMs < 100 ||
      overlapMs > 1_000 || overlapMs >= chunkDurationMs / 2) {
    throw new RangeError("DH66_OVERLAP_INVALID");
  }
  if (!Number.isInteger(maxChunks) || maxChunks < 1 || maxChunks > MAX_CHUNKS) {
    throw new RangeError("DH66_MAX_CHUNKS_INVALID");
  }

  const stepMs = chunkDurationMs - overlapMs;
  const starts = [0];
  while (true) {
    const start = starts[starts.length - 1];
    const end = Math.min(durationMs, start + chunkDurationMs);
    if (end >= durationMs) break;

    let nextStart = start + stepMs;
    if (durationMs - nextStart < MIN_FINAL_CHUNK_MS) {
      nextStart = Math.max(start + 1, durationMs - MIN_FINAL_CHUNK_MS);
    }
    if (nextStart <= start || nextStart >= durationMs) {
      throw new RangeError("DH66_CHUNK_PLAN_STALLED");
    }
    starts.push(round3(nextStart));
    if (starts.length > maxChunks) throw new RangeError("DH66_CHUNK_LIMIT_EXCEEDED");
  }

  const chunks = starts.map((startMs, index) => ({
    index,
    startMs: round3(startMs),
    endMs: round3(Math.min(durationMs, startMs + chunkDurationMs)),
    durationMs: round3(Math.min(durationMs, startMs + chunkDurationMs) - startMs),
    coreStartMs: 0,
    coreEndMs: 0
  }));

  for (let i = 0; i < chunks.length; i++) {
    chunks[i].coreStartMs = i === 0
      ? 0
      : round3((chunks[i - 1].endMs + chunks[i].startMs) / 2);
    chunks[i].coreEndMs = i === chunks.length - 1
      ? round3(durationMs)
      : round3((chunks[i].endMs + chunks[i + 1].startMs) / 2);
  }

  return {
    schemaVersion: "1.0.0",
    method: "DH66_OVERLAP_CHUNK_PLAN",
    durationMs: round3(durationMs),
    chunkDurationMs,
    overlapMs,
    stepMs,
    chunkCount: chunks.length,
    chunks
  };
}

function validateCandidateSegment(segment, chunk) {
  if (!segment || typeof segment !== "object" || Array.isArray(segment)) {
    throw new TypeError("DH66_SEGMENT_INVALID");
  }
  if (segment.status !== "candidate" || segment.reviewRequired !== true) {
    throw new Error("DH66_CANDIDATE_ONLY_REQUIRED");
  }
  if ("phone" in segment || "tone" in segment || segment.aligned === true ||
      segment.approved === true) {
    throw new Error("DH66_AUTO_ALIGNMENT_FORBIDDEN");
  }
  if (segment.candidatePhone !== null &&
      (typeof segment.candidatePhone !== "string" ||
       !segment.candidatePhone.trim() || /\s/u.test(segment.candidatePhone) ||
       segment.candidatePhone.length > 64)) {
    throw new TypeError("DH66_CANDIDATE_PHONE_INVALID");
  }
  if (segment.candidatePhone === null &&
      (segment.reviewState !== "unknown_candidate" ||
       (segment.candidateTone !== null && segment.candidateTone !== undefined))) {
    throw new TypeError("DH66_UNKNOWN_PHONE_STATE_INVALID");
  }
  if (segment.candidateTone !== null && segment.candidateTone !== undefined &&
      (!Number.isInteger(segment.candidateTone) || segment.candidateTone < 1 ||
       segment.candidateTone > 5)) {
    throw new RangeError("DH66_CANDIDATE_TONE_INVALID");
  }
  if (!finite(segment.startMs) || !finite(segment.endMs) ||
      segment.startMs < 0 || segment.endMs <= segment.startMs ||
      segment.endMs > chunk.durationMs + 1) {
    throw new RangeError("DH66_SEGMENT_TIME_INVALID");
  }
  if (segment.meanConfidence !== undefined &&
      (!finite(segment.meanConfidence) || segment.meanConfidence < 0 || segment.meanConfidence > 1)) {
    throw new RangeError("DH66_SEGMENT_CONFIDENCE_INVALID");
  }
  if (!Number.isInteger(segment.frameCount) || segment.frameCount < 1) {
    throw new RangeError("DH66_SEGMENT_FRAME_COUNT_INVALID");
  }
  if (!finite(segment.meanConfidence)) {
    throw new RangeError("DH66_SEGMENT_CONFIDENCE_REQUIRED");
  }
}

function weightedMean(a, b, key) {
  const av = finite(a[key]) ? a[key] : 0;
  const bv = finite(b[key]) ? b[key] : 0;
  const aw = Number.isInteger(a.frameCount) && a.frameCount > 0 ? a.frameCount : 1;
  const bw = Number.isInteger(b.frameCount) && b.frameCount > 0 ? b.frameCount : 1;
  return round3((av * aw + bv * bw) / (aw + bw));
}

function mergeSameCandidate(a, b) {
  const merged = {
    ...a,
    startMs: Math.min(a.startMs, b.startMs),
    endMs: Math.max(a.endMs, b.endMs),
    meanConfidence: weightedMean(a, b, "meanConfidence"),
    minConfidence: Math.min(
      finite(a.minConfidence) ? a.minConfidence : (a.meanConfidence ?? 0),
      finite(b.minConfidence) ? b.minConfidence : (b.meanConfidence ?? 0)
    ),
    frameCount: (a.frameCount ?? 0) + (b.frameCount ?? 0),
    predictedFrameCount: (a.predictedFrameCount ?? 0) + (b.predictedFrameCount ?? 0),
    unresolvedFrameCount: (a.unresolvedFrameCount ?? 0) + (b.unresolvedFrameCount ?? 0),
    chunkIndices: [...new Set([...(a.chunkIndices ?? []), ...(b.chunkIndices ?? [])])].sort((x, y) => x - y),
    chunkSourceAudioSha256s: [...new Set([...(a.chunkSourceAudioSha256s ?? []), ...(b.chunkSourceAudioSha256s ?? [])])],
    reviewRequired: true,
    status: "candidate"
  };
  const conflictGroups = [...new Set([a.conflictGroup, b.conflictGroup].filter(Boolean))];
  if (a.reviewState === "chunk_boundary_conflict" || b.reviewState === "chunk_boundary_conflict") {
    merged.reviewState = "chunk_boundary_conflict";
    if (conflictGroups.length === 1) merged.conflictGroup = conflictGroups[0];
    else if (conflictGroups.length > 1) {
      merged.conflictGroups = conflictGroups;
      delete merged.conflictGroup;
    }
  } else if (["low_confidence", "low_confidence_candidate"].includes(a.reviewState) ||
      ["low_confidence", "low_confidence_candidate"].includes(b.reviewState)) {
    merged.reviewState = "low_confidence_candidate";
  } else if (a.reviewState === "model_abstained" || b.reviewState === "model_abstained") {
    merged.reviewState = "model_abstained";
  } else if (a.reviewState === "short_run" || b.reviewState === "short_run") {
    merged.reviewState = "short_run";
  } else {
    merged.reviewState = "chunk_merged_candidate";
  }
  return merged;
}

export function mergeDH66ChunkCandidates({
  chunkPlan,
  chunkResults,
  sourceAudioSha256,
  durationMs = chunkPlan?.durationMs,
  mergeGapMs = 80
} = {}) {
  if (!chunkPlan || chunkPlan.method !== "DH66_OVERLAP_CHUNK_PLAN" ||
      !Array.isArray(chunkPlan.chunks) || chunkPlan.chunks.length === 0 ||
      chunkPlan.chunkCount !== chunkPlan.chunks.length) {
    throw new TypeError("DH66_CHUNK_PLAN_REQUIRED");
  }
  if (!isSha256(sourceAudioSha256)) throw new TypeError("DH66_SOURCE_AUDIO_SHA256_REQUIRED");
  if (!finite(durationMs) || durationMs <= 0 || durationMs > MAX_DURATION_MS ||
      Math.abs(durationMs - chunkPlan.durationMs) > 1) {
    throw new RangeError("DH66_DURATION_MISMATCH");
  }
  if (!Number.isInteger(mergeGapMs) || mergeGapMs < 0 || mergeGapMs > 500) {
    throw new RangeError("DH66_MERGE_GAP_INVALID");
  }
  if (!Array.isArray(chunkResults) || chunkResults.length !== chunkPlan.chunks.length) {
    throw new RangeError("DH66_CHUNK_RESULTS_MISMATCH");
  }

  const raw = [];
  let rawSegmentCount = 0;
  for (let i = 0; i < chunkPlan.chunks.length; i++) {
    const chunk = chunkPlan.chunks[i];
    const result = chunkResults[i];
    if (!result || result.chunkIndex !== chunk.index || !Array.isArray(result.segments)) {
      throw new TypeError("DH66_CHUNK_RESULT_INVALID:" + i);
    }
    if (!isSha256(result.sourceAudioSha256)) {
      throw new TypeError("DH66_CHUNK_SOURCE_SHA256_REQUIRED:" + i);
    }
    if (!finite(result.durationMs) || Math.abs(result.durationMs - chunk.durationMs) > 1) {
      throw new RangeError("DH66_CHUNK_DURATION_MISMATCH:" + i);
    }
    for (const segment of result.segments) {
      validateCandidateSegment(segment, chunk);
      rawSegmentCount++;
      const globalStartMs = round3(chunk.startMs + segment.startMs);
      const globalEndMs = round3(Math.min(durationMs, chunk.startMs + segment.endMs));
      const centerMs = (globalStartMs + globalEndMs) / 2;
      const isLast = i === chunkPlan.chunks.length - 1;
      const inCore = centerMs >= chunk.coreStartMs &&
        (centerMs < chunk.coreEndMs || (isLast && centerMs <= chunk.coreEndMs));
      if (!inCore) continue;
      raw.push({
        ...segment,
        startMs: globalStartMs,
        endMs: globalEndMs,
        chunkIndices: [chunk.index],
        chunkSourceAudioSha256s: [result.sourceAudioSha256],
        sourceAudioSha256,
        status: "candidate",
        reviewRequired: true
      });
    }
  }

  raw.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs ||
    a.chunkIndices[0] - b.chunkIndices[0]);

  const merged = [];
  let mergedSegmentCount = 0;
  let boundaryConflictCount = 0;
  let conflictId = 0;

  for (const candidate of raw) {
    let sameIndex = -1;
    const overlappingDifferent = [];
    for (let i = merged.length - 1; i >= 0; i--) {
      const existing = merged[i];
      if (existing.endMs < candidate.startMs - mergeGapMs) break;
      const sameLabel = existing.candidatePhone !== null &&
        candidate.candidatePhone !== null &&
        existing.candidatePhone === candidate.candidatePhone &&
        (existing.candidateTone ?? null) === (candidate.candidateTone ?? null);
      const crossesChunkBoundary = !(existing.chunkIndices ?? []).some(index =>
        (candidate.chunkIndices ?? []).includes(index));
      if (sameLabel && crossesChunkBoundary &&
          candidate.startMs <= existing.endMs + mergeGapMs) {
        sameIndex = i;
        break;
      }
      if (existing.candidatePhone !== null && candidate.candidatePhone !== null &&
          !sameLabel && candidate.startMs < existing.endMs && candidate.endMs > existing.startMs) {
        overlappingDifferent.push(i);
      }
    }

    if (sameIndex >= 0) {
      merged[sameIndex] = mergeSameCandidate(merged[sameIndex], candidate);
      mergedSegmentCount++;
      continue;
    }

    if (overlappingDifferent.length > 0) {
      conflictId++;
      const group = "DH66_BOUNDARY_CONFLICT_" + conflictId;
      candidate.reviewState = "chunk_boundary_conflict";
      candidate.conflictGroup = group;
      for (const index of overlappingDifferent) {
        merged[index].reviewState = "chunk_boundary_conflict";
        merged[index].conflictGroup = group;
      }
      boundaryConflictCount++;
    }
    merged.push(candidate);
  }

  merged.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const segments = merged.map((segment, index) => ({
    ...segment,
    segmentIndex: index,
    status: "candidate",
    reviewRequired: true
  }));

  return {
    schemaVersion: "1.0.0",
    method: "DH66_OVERLAP_CHUNKED_DH63_CANDIDATE_MERGE",
    sourceAudioSha256,
    durationMs: round3(durationMs),
    chunkCount: chunkPlan.chunkCount,
    chunkDurationMs: chunkPlan.chunkDurationMs,
    overlapMs: chunkPlan.overlapMs,
    chunkPlan: chunkPlan.chunks.map(chunk => ({ ...chunk })),
    segments,
    summary: {
      rawSegmentCount,
      retainedSegmentCount: segments.length,
      mergedSegmentCount,
      boundaryConflictCount,
      candidateOnly: true,
      reviewRequired: true
    },
    automaticAlignment: false,
    modelInferencePerformedHere: false,
    upstreamModelInference: true,
    meshDeformed: false,
    approvalStatus: "CANDIDATE_ONLY"
  };
}
