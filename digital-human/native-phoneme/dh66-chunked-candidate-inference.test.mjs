import test from "node:test";
import assert from "node:assert/strict";
import {
  planDH66Chunks,
  mergeDH66ChunkCandidates
} from "./dh66-chunked-candidate-inference.mjs";

const fullHash = "a".repeat(64);
const chunkHashes = ["b".repeat(64), "c".repeat(64), "d".repeat(64)];

function segment(candidatePhone, startMs, endMs, confidence = 0.9, extra = {}) {
  return {
    candidatePhone,
    candidateTone: 1,
    startMs,
    endMs,
    meanConfidence: confidence,
    minConfidence: confidence - 0.05,
    frameCount: 10,
    predictedFrameCount: 10,
    unresolvedFrameCount: 0,
    reviewState: "high_confidence_candidate",
    status: "candidate",
    reviewRequired: true,
    ...extra
  };
}

function result(plan, chunkIndex, segments) {
  return {
    chunkIndex,
    sourceAudioSha256: chunkHashes[chunkIndex] ?? "e".repeat(64),
    durationMs: plan.chunks[chunkIndex].durationMs,
    segments
  };
}

test("plans overlapping bounded chunks and non-overlapping core ownership", () => {
  const plan = planDH66Chunks({ durationMs: 45_000 });
  assert.equal(plan.chunkCount, 3);
  assert.deepEqual(plan.chunks.map(chunk => [chunk.startMs, chunk.endMs]), [
    [0, 20_000], [19_600, 39_600], [39_200, 45_000]
  ]);
  assert.equal(plan.chunks[0].coreStartMs, 0);
  assert.equal(plan.chunks[0].coreEndMs, 19_800);
  assert.equal(plan.chunks[1].coreStartMs, 19_800);
  assert.equal(plan.chunks[1].coreEndMs, 39_400);
  assert.equal(plan.chunks[2].coreStartMs, 39_400);
  assert.equal(plan.chunks[2].coreEndMs, 45_000);
});

test("keeps a single chunk for audio within the model window", () => {
  const plan = planDH66Chunks({ durationMs: 19_999 });
  assert.equal(plan.chunkCount, 1);
  assert.equal(plan.chunks[0].startMs, 0);
  assert.equal(plan.chunks[0].endMs, 19_999);
  assert.equal(plan.chunks[0].coreStartMs, 0);
  assert.equal(plan.chunks[0].coreEndMs, 19_999);
});

test("extends a short final chunk to the minimum useful window", () => {
  const plan = planDH66Chunks({ durationMs: 20_001 });
  assert.equal(plan.chunkCount, 2);
  assert.equal(plan.chunks[1].durationMs, 500);
  assert.ok(plan.chunks[1].startMs < 19_601);
  assert.equal(plan.chunks[0].coreEndMs, plan.chunks[1].coreStartMs);
});

test("rejects duration, chunk, overlap and max-chunk bounds", () => {
  assert.throws(() => planDH66Chunks({ durationMs: 0 }), /DURATION_INVALID/);
  assert.throws(() => planDH66Chunks({ durationMs: 600_001 }), /DURATION_INVALID/);
  assert.throws(() => planDH66Chunks({ durationMs: 10_000, chunkDurationMs: 20_001 }), /CHUNK_DURATION_INVALID/);
  assert.throws(() => planDH66Chunks({ durationMs: 10_000, overlapMs: 0 }), /OVERLAP_INVALID/);
  assert.throws(() => planDH66Chunks({ durationMs: 600_000, chunkDurationMs: 2_000, overlapMs: 100 }), /CHUNK_LIMIT_EXCEEDED/);
});

test("merges same phone/tone predictions across chunk overlap", () => {
  const plan = planDH66Chunks({ durationMs: 45_000 });
  const merged = mergeDH66ChunkCandidates({
    chunkPlan: plan, sourceAudioSha256: fullHash,
    chunkResults: [
      result(plan, 0, [segment("a", 19_500, 20_000)]),
      result(plan, 1, [segment("a", 0, 400)]),
      result(plan, 2, [])
    ]
  });
  assert.equal(merged.segments.length, 1);
  const [item] = merged.segments;
  assert.equal(item.candidatePhone, "a");
  assert.equal(item.startMs, 19_500);
  assert.equal(item.endMs, 20_000);
  assert.deepEqual(item.chunkIndices, [0, 1]);
  assert.deepEqual(item.chunkSourceAudioSha256s, [chunkHashes[0], chunkHashes[1]]);
  assert.equal(item.frameCount, 20);
  assert.equal(item.status, "candidate");
  assert.equal(item.reviewRequired, true);
  assert.equal(item.reviewState, "chunk_merged_candidate");
  assert.equal("phone" in item, false);
  assert.equal("tone" in item, false);
  assert.equal(merged.approvalStatus, "CANDIDATE_ONLY");
  assert.equal(merged.automaticAlignment, false);
});

test("marks conflicting labels in the overlap for human review", () => {
  const plan = planDH66Chunks({ durationMs: 45_000 });
  const merged = mergeDH66ChunkCandidates({
    chunkPlan: plan, sourceAudioSha256: fullHash,
    chunkResults: [
      result(plan, 0, [segment("a", 19_500, 20_000)]),
      result(plan, 1, [segment("i", 0, 400)]),
      result(plan, 2, [])
    ]
  });
  assert.equal(merged.segments.length, 2);
  assert.equal(merged.summary.boundaryConflictCount, 1);
  assert.ok(merged.segments.every(item => item.reviewState === "chunk_boundary_conflict"));
  assert.equal(merged.segments[0].conflictGroup, merged.segments[1].conflictGroup);
});

test("uses core ownership to discard non-owner overlap duplicates", () => {
  const plan = planDH66Chunks({ durationMs: 45_000 });
  const merged = mergeDH66ChunkCandidates({
    chunkPlan: plan, sourceAudioSha256: fullHash,
    chunkResults: [
      result(plan, 0, [segment("a", 19_700, 20_000)]),
      result(plan, 1, [segment("a", 200, 600)]),
      result(plan, 2, [])
    ]
  });
  assert.equal(merged.segments.length, 1);
  assert.deepEqual(merged.segments[0].chunkIndices, [1]);
});

test("keeps separated same-phone segments separate when the gap is too large", () => {
  const plan = planDH66Chunks({ durationMs: 45_000 });
  const merged = mergeDH66ChunkCandidates({
    chunkPlan: plan, sourceAudioSha256: fullHash, mergeGapMs: 10,
    chunkResults: [
      result(plan, 0, [segment("a", 18_000, 18_200)]),
      result(plan, 1, [segment("a", 100, 300)]),
      result(plan, 2, [])
    ]
  });
  assert.equal(merged.segments.length, 2);
});

test("rejects aligned/approved fields, whitespace phones and invalid chunk provenance", () => {
  const plan = planDH66Chunks({ durationMs: 45_000 });
  assert.throws(() => mergeDH66ChunkCandidates({
    chunkPlan: plan, sourceAudioSha256: fullHash,
    chunkResults: [
      result(plan, 0, [segment("a", 1, 100, 0.9, { aligned: true })]),
      result(plan, 1, []), result(plan, 2, [])
    ]
  }), /AUTO_ALIGNMENT_FORBIDDEN/);
  assert.throws(() => mergeDH66ChunkCandidates({
    chunkPlan: plan, sourceAudioSha256: fullHash,
    chunkResults: [
      result(plan, 0, [segment("a b", 1, 100)]),
      result(plan, 1, []), result(plan, 2, [])
    ]
  }), /CANDIDATE_PHONE_INVALID/);
  const bad = result(plan, 0, []);
  bad.sourceAudioSha256 = "bad";
  assert.throws(() => mergeDH66ChunkCandidates({
    chunkPlan: plan, sourceAudioSha256: fullHash,
    chunkResults: [bad, result(plan, 1, []), result(plan, 2, [])]
  }), /CHUNK_SOURCE_SHA256_REQUIRED/);
});

test("rejects malformed chunk plan and result cardinality", () => {
  const plan = planDH66Chunks({ durationMs: 45_000 });
  assert.throws(() => mergeDH66ChunkCandidates({
    chunkPlan: { ...plan, chunkCount: 2 }, sourceAudioSha256: fullHash,
    chunkResults: [result(plan, 0, []), result(plan, 1, []), result(plan, 2, [])]
  }), /CHUNK_PLAN_REQUIRED/);
  assert.throws(() => mergeDH66ChunkCandidates({
    chunkPlan: plan, sourceAudioSha256: fullHash,
    chunkResults: [result(plan, 0, [])]
  }), /CHUNK_RESULTS_MISMATCH/);
  const wrongDuration = result(plan, 0, []);
  wrongDuration.durationMs += 5;
  assert.throws(() => mergeDH66ChunkCandidates({
    chunkPlan: plan, sourceAudioSha256: fullHash,
    chunkResults: [wrongDuration, result(plan, 1, []), result(plan, 2, [])]
  }), /CHUNK_DURATION_MISMATCH/);
});

test("remains deterministic and records full-source provenance", () => {
  const plan = planDH66Chunks({ durationMs: 45_000 });
  const chunkResults = [
    result(plan, 0, [segment("b", 100, 200)]),
    result(plan, 1, [segment("a", 100, 200)]),
    result(plan, 2, [])
  ];
  const first = mergeDH66ChunkCandidates({ chunkPlan: plan, chunkResults, sourceAudioSha256: fullHash });
  const second = mergeDH66ChunkCandidates({ chunkPlan: plan, chunkResults, sourceAudioSha256: fullHash });
  assert.deepEqual(first, second);
  assert.equal(first.sourceAudioSha256, fullHash);
  assert.equal(first.durationMs, 45_000);
  assert.equal(first.summary.candidateOnly, true);
  assert.equal(first.summary.reviewRequired, true);
  assert.equal(first.modelInferencePerformedHere, false);
  assert.equal(first.upstreamModelInference, true);
  assert.equal(first.meshDeformed, false);
});

test("preserves unresolved frames as explicit unknown candidates", () => {
  const plan = planDH66Chunks({ durationMs: 1_000 });
  const unknown = segment("a", 100, 500, 0.2, {
    candidatePhone: null,
    candidateTone: null,
    reviewState: "unknown_candidate"
  });
  const merged = mergeDH66ChunkCandidates({
    chunkPlan: plan,
    sourceAudioSha256: fullHash,
    chunkResults: [result(plan, 0, [unknown])]
  });
  assert.equal(merged.segments.length, 1);
  assert.equal(merged.segments[0].candidatePhone, null);
  assert.equal(merged.segments[0].candidateTone, null);
  assert.equal(merged.segments[0].reviewState, "unknown_candidate");
  assert.equal(merged.segments[0].status, "candidate");
});

test("does not merge unknown candidates across chunk boundaries", () => {
  const plan = planDH66Chunks({ durationMs: 45_000 });
  const unknown0 = segment("a", 19_500, 20_000, 0.2, {
    candidatePhone: null, candidateTone: null, reviewState: "unknown_candidate"
  });
  const unknown1 = segment("a", 0, 400, 0.1, {
    candidatePhone: null, candidateTone: null, reviewState: "unknown_candidate"
  });
  const merged = mergeDH66ChunkCandidates({
    chunkPlan: plan, sourceAudioSha256: fullHash,
    chunkResults: [
      result(plan, 0, [unknown0]),
      result(plan, 1, [unknown1]),
      result(plan, 2, [])
    ]
  });
  assert.equal(merged.segments.length, 2);
  assert.ok(merged.segments.every(item => item.candidatePhone === null));
});

test("preserves low-confidence candidate status when same label crosses a chunk seam", () => {
  const plan = planDH66Chunks({ durationMs: 45_000 });
  const first = segment("a", 19_500, 20_000, 0.8);
  const second = segment("a", 0, 400, 0.2, { reviewState: "low_confidence_candidate" });
  const merged = mergeDH66ChunkCandidates({
    chunkPlan: plan, sourceAudioSha256: fullHash,
    chunkResults: [
      result(plan, 0, [first]),
      result(plan, 1, [second]),
      result(plan, 2, [])
    ]
  });
  assert.equal(merged.segments.length, 1);
  assert.equal(merged.segments[0].reviewState, "low_confidence_candidate");
  assert.ok(merged.segments[0].minConfidence <= 0.2);
});


test("does not erase a boundary conflict when the same phone merges later", () => {
  const plan = planDH66Chunks({ durationMs: 45_000 });
  const merged = mergeDH66ChunkCandidates({
    chunkPlan: plan, sourceAudioSha256: fullHash,
    chunkResults: [
      result(plan, 0, [segment("a", 19_500, 20_000)]),
      result(plan, 1, [
        segment("i", 0, 400),
        segment("a", 400, 700)
      ]),
      result(plan, 2, [])
    ]
  });
  const a = merged.segments.find(item => item.candidatePhone === "a");
  const i = merged.segments.find(item => item.candidatePhone === "i");
  assert.equal(merged.segments.length, 2);
  assert.equal(a.reviewState, "chunk_boundary_conflict");
  assert.equal(i.reviewState, "chunk_boundary_conflict");
  assert.equal(a.conflictGroup, i.conflictGroup);
  assert.deepEqual(a.chunkIndices, [0, 1]);
});

test("rejects null phone candidates unless explicitly marked unknown", () => {
  const plan = planDH66Chunks({ durationMs: 1_000 });
  const invalid = segment("a", 100, 500, 0.2, {
    candidatePhone: null, candidateTone: null, reviewState: "high_confidence_candidate"
  });
  assert.throws(() => mergeDH66ChunkCandidates({
    chunkPlan: plan, sourceAudioSha256: fullHash,
    chunkResults: [result(plan, 0, [invalid])]
  }), /UNKNOWN_PHONE_STATE_INVALID/);
});

test("preserves model-abstained state across same-label chunk merges", () => {
  const plan = planDH66Chunks({ durationMs: 45_000 });
  const first = segment("a", 19_500, 20_000, 0.8);
  const second = segment("a", 0, 400, 0.8, { reviewState: "model_abstained" });
  const merged = mergeDH66ChunkCandidates({
    chunkPlan: plan, sourceAudioSha256: fullHash,
    chunkResults: [
      result(plan, 0, [first]),
      result(plan, 1, [second]),
      result(plan, 2, [])
    ]
  });
  assert.equal(merged.segments.length, 1);
  assert.equal(merged.segments[0].reviewState, "model_abstained");
});
