import test from "node:test";
import assert from "node:assert/strict";
import { estimateDh71GapCandidates } from "./dh71-cpu-gap-candidate.mjs";

const hash = "c".repeat(64);
function frame(rms, spectralFlux = 0.01, spectralCentroidHz = 1200, voiced = false, centerMs = 0) {
  return { rms, spectralFlux, spectralCentroidHz, voiced, centerMs };
}
function spectrum(frames) {
  return {
    method: "CPU_STFT_MEL_AUTOCORRELATION",
    durationMs: frames.length * 10,
    hopMs: 10,
    frames
  };
}

test("scores low-energy quiet intervals as gap candidates", () => {
  const frames = [
    frame(0.25, 0.3, 1500, true),
    frame(0.24, 0.2, 1400, true),
    frame(0.001, 0.001, 800, false),
    frame(0.001, 0.001, 850, false),
    frame(0.23, 0.2, 1300, true)
  ];
  const result = estimateDh71GapCandidates({ spectrum: spectrum(frames), sourceAudioSha256: hash });
  assert.equal(result.method, "DH71_CPU_HEURISTIC_GAP_CANDIDATE");
  assert.ok(result.gapPosterior[2] > result.gapPosterior[0]);
  assert.ok(result.gapPosterior[3] > result.gapPosterior[4]);
  assert.equal(result.calibrated, false);
  assert.equal(result.modelInference, false);
});

test("does not call a constant loud signal silence", () => {
  const result = estimateDh71GapCandidates({
    spectrum: spectrum(Array.from({ length: 8 }, () => frame(0.3, 0.02, 900, true))),
    sourceAudioSha256: hash
  });
  assert.ok(result.gapPosterior.every(score => score < 0.7));
});

test("penalizes high spectral flux and high-centroid frames", () => {
  const frames = [
    frame(0.001, 0.001, 900, false),
    frame(0.001, 0.8, 900, false),
    frame(0.001, 0.001, 9000, false)
  ];
  const result = estimateDh71GapCandidates({ spectrum: spectrum(frames), sourceAudioSha256: hash });
  assert.ok(result.gapPosterior[1] < result.gapPosterior[0]);
  assert.ok(result.gapPosterior[2] < result.gapPosterior[0]);
});

test("preserves exact frame count and source audio hash", () => {
  const frames = Array.from({ length: 11 }, (_, i) => frame(0.01 + i / 1000, 0.02, 1200, false, i * 10));
  const result = estimateDh71GapCandidates({ spectrum: spectrum(frames), sourceAudioSha256: hash });
  assert.equal(result.gapPosterior.length, 11);
  assert.equal(result.frames.length, 11);
  assert.equal(result.sourceAudioSha256, hash);
});

test("rejects missing DH-42 features, invalid hashes, and malformed frames", () => {
  assert.throws(() => estimateDh71GapCandidates({ spectrum: {}, sourceAudioSha256: hash }), /DH42_SPECTRUM_REQUIRED/);
  assert.throws(() => estimateDh71GapCandidates({ spectrum: spectrum([frame(0)]), sourceAudioSha256: "bad" }), /SOURCE_AUDIO_SHA256_REQUIRED/);
  assert.throws(() => estimateDh71GapCandidates({
    spectrum: spectrum([{ ...frame(0), rms: -1 }]), sourceAudioSha256: hash
  }), /DH42_FRAME_INVALID/);
});

test("rejects unsafe thresholds", () => {
  assert.throws(() => estimateDh71GapCandidates({
    spectrum: spectrum([frame(0)]), sourceAudioSha256: hash, minRmsThreshold: -1
  }), /DH71_PARAMETER_INVALID:minRmsThreshold/);
});
