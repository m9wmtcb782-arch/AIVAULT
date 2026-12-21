import test from "node:test";
import assert from "node:assert/strict";
import { analyzeDH52HarmonicCandidates, DH52_SCHEMA } from "./dh52-harmonic-candidate-audit.mjs";
const hash = "a".repeat(64);
function fixture(h, p, sampleRate = 8000) {
  return { schema: "aivault.dh51.hpss.v1", harmonic: Float32Array.from(h), percussive: Float32Array.from(p), sampleRate, sourceAudioSha256: hash };
}
test("finds sustained harmonic-dominant synthetic region", () => {
  const h = new Float32Array(8000), p = new Float32Array(8000);
  for (let i = 0; i < h.length; i++) { h[i] = .2 * Math.sin(2 * Math.PI * 220 * i / 8000); p[i] = .01 * Math.sin(2 * Math.PI * 1700 * i / 8000); }
  const out = analyzeDH52HarmonicCandidates(fixture(h, p));
  assert.equal(out.schema, DH52_SCHEMA);
  assert.ok(out.regions.length > 0);
  assert.equal(out.regions[0].interpretation, "HARMONIC_DOMINANT_REGION_NOT_CONFIRMED_VOCAL");
});
test("does not label silence as a candidate", () => {
  const zeros = new Float32Array(4000);
  const out = analyzeDH52HarmonicCandidates(fixture(zeros, zeros));
  assert.equal(out.candidateFrameCount, 0);
  assert.equal(out.regions.length, 0);
});
test("preserves source provenance and frame timing", () => {
  const h = new Float32Array(8000).fill(.1), p = new Float32Array(8000).fill(.01);
  const out = analyzeDH52HarmonicCandidates(fixture(h, p), { frameMs: 40, hopMs: 10 });
  assert.equal(out.sourceAudioSha256, hash);
  assert.equal(out.frameMs, 40);
  assert.equal(out.hopMs, 10);
  assert.ok(out.frames[0].endMs > out.frames[0].startMs);
});
test("rejects wrong schema, hash and unequal stem lengths", () => {
  const zeros = new Float32Array(1000);
  assert.throws(() => analyzeDH52HarmonicCandidates({ ...fixture(zeros, zeros), schema: "wrong" }), e => e.code === "DH52_DH51_RESULT_REQUIRED");
  assert.throws(() => analyzeDH52HarmonicCandidates({ ...fixture(zeros, zeros), sourceAudioSha256: "bad" }), e => e.code === "DH52_SOURCE_HASH_REQUIRED");
  assert.throws(() => analyzeDH52HarmonicCandidates(fixture(zeros, new Float32Array(999))), e => e.code === "DH52_STEM_LENGTH_MISMATCH");
});
test("rejects invalid thresholds and excessive duration", () => {
  const zeros = new Float32Array(1000);
  assert.throws(() => analyzeDH52HarmonicCandidates(fixture(zeros, zeros), { harmonicShareThreshold: 1.5 }), e => e.code === "DH52_HARMONIC_THRESHOLD_INVALID");
  const long = new Float32Array(31 * 8000);
  assert.throws(() => analyzeDH52HarmonicCandidates(fixture(long, long)), e => e.code === "DH52_DURATION_LIMIT_30_SECONDS");
});
test("rejects non-finite stems and oversized frame budgets", () => {
  const bad = new Float32Array([0, NaN]);
  assert.throws(() => analyzeDH52HarmonicCandidates(fixture(bad, bad)), e => e.code === "DH52_NON_FINITE_STEM_SAMPLE");
  const huge = new Float32Array(8000);
  assert.throws(() => analyzeDH52HarmonicCandidates(fixture(huge, huge), { hopMs: 5 }), e => e.code === "DH52_HOP_MS_INVALID" === false ? false : true);
});
