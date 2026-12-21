import test from "node:test";
import assert from "node:assert/strict";
import { importDh79ReviewEnvelope } from "./dh80-review-import-validation.mjs";

const ha = "a".repeat(64), hb = "b".repeat(64);
function event(overrides = {}) {
  return { reviewId:"r1", pairId:"p1", reviewerId:"person-a",
    reviewedAt:"2026-12-21T06:00:00Z", label:"DUPLICATE",
    audioAAssetId:"a.wav", audioBAssetId:"b.wav", audioASha256:ha,
    audioBSha256:hb, sourceGroupIds:["performance-1"],
    featureContractId:"dh76-logmel-v1", rationale:"Same recording performance.",
    ...overrides };
}
function envelope(events = [event(), event({reviewId:"r2",reviewerId:"person-b"})]) {
  return {schema:"DH78_REVIEW_EVENTS_V1",exportedAt:"2026-12-21T07:00:00Z",events};
}
test("imports a valid two-reviewer consensus only when distance is supplied", () => {
  const result = importDh79ReviewEnvelope(envelope(), {distances:[{pairId:"p1",distance:0.12}]});
  assert.equal(result.status,"READY_FOR_DH77_CALIBRATION_INPUT");
  assert.deepEqual(result.dh77CalibrationPairs,[{pairId:"p1",duplicate:true,distance:0.12,sourceGroupIds:["performance-1"]}]);
});
test("keeps resolved labels pending when DH-76 distance is absent", () => {
  const result = importDh79ReviewEnvelope(envelope());
  assert.equal(result.dh77CalibrationPairs.length,0);
  assert.equal(result.pendingDistance[0].status,"AWAITING_VALIDATED_DH76_DISTANCE");
});
test("groups many pairs before running per-pair consensus", () => {
  const events=[...envelope().events,event({reviewId:"r3",reviewerId:"person-c",pairId:"p2",sourceGroupIds:["performance-2"]}),event({reviewId:"r4",reviewerId:"person-d",pairId:"p2",sourceGroupIds:["performance-2"]})];
  const result=importDh79ReviewEnvelope(envelope(events),{distances:[{pairId:"p1",distance:0.1},{pairId:"p2",distance:0.2}]});
  assert.equal(result.reviewedPairCount,2);
  assert.equal(result.dh77CalibrationPairs.length,2);
});
test("preserves disagreement and uncertain labels as unresolved", () => {
  const events=[event(),event({reviewId:"r2",reviewerId:"person-b",label:"NOT_DUPLICATE",sourceGroupIds:["performance-1","performance-2"]}),event({reviewId:"r3",reviewerId:"person-c",pairId:"p2",label:"UNCERTAIN",sourceGroupIds:["performance-3","performance-4"]})];
  const result=importDh79ReviewEnvelope(envelope(events));
  assert.equal(result.unresolvedPairs.length,2);
  assert.equal(result.dh77CalibrationPairs.length,0);
});
test("rejects invalid envelope schema and timestamp", () => {
  assert.throws(()=>importDh79ReviewEnvelope({...envelope(),schema:"OTHER"}),/ENVELOPE_SCHEMA_UNSUPPORTED/);
  assert.throws(()=>importDh79ReviewEnvelope({...envelope(),exportedAt:"yesterday"}),/ENVELOPE_TIMESTAMP_INVALID/);
});
test("rejects duplicate review IDs across different pair groups", () => {
  assert.throws(()=>importDh79ReviewEnvelope(envelope([event(),event({pairId:"p2",reviewerId:"person-b"})])),/REVIEW_ID_DUPLICATE_IN_ENVELOPE/);
});
test("rejects pair evidence and source provenance conflicts", () => {
  assert.throws(()=>importDh79ReviewEnvelope(envelope([event(),event({reviewId:"r2",reviewerId:"person-b",audioASha256:"c".repeat(64)})])),/PAIR_EVIDENCE_CONFLICT/);
  assert.throws(()=>importDh79ReviewEnvelope(envelope([event(),event({reviewId:"r2",reviewerId:"person-b",sourceGroupIds:["different"]})])),/PAIR_SOURCE_GROUP_CONFLICT/);
});
test("rejects invalid, duplicate, or unrelated distance records", () => {
  assert.throws(()=>importDh79ReviewEnvelope(envelope(),{distances:[{pairId:"p1",distance:-1}]}),/PAIR_DISTANCE_INVALID/);
  assert.throws(()=>importDh79ReviewEnvelope(envelope(),{distances:[{pairId:"p1",distance:0.1},{pairId:"p1",distance:0.2}]}),/PAIR_DISTANCE_DUPLICATE/);
  assert.throws(()=>importDh79ReviewEnvelope(envelope(),{distances:[{pairId:"unknown",distance:0.1}]}),/DISTANCE_PAIR_NOT_IN_ENVELOPE/);
});
test("rejects malformed DH-78 review event", () => {
  assert.throws(()=>importDh79ReviewEnvelope(envelope([event({reviewedAt:"not-a-date"})])),/REVIEW_TIMESTAMP_INVALID/);
});
