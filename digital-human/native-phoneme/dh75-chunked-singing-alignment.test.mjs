import test from "node:test";
import assert from "node:assert/strict";
import { runDh75ChunkedSingingAlignment } from "./dh75-chunked-singing-alignment.mjs";
import { buildDH48VisemeTimeline } from "./dh48-native-viseme-bridge.mjs";
import { createHash, webcrypto } from "node:crypto";
import { analyzeSpectrum } from "./dh42-cpu-spectrum-core.mjs";
if (!globalThis.crypto) globalThis.crypto = webcrypto;

const inventory = ["a", "m", "n"];
const featureSpec = {
  type: "DH49_DH42_DH45_CPU_46D", dimension: 46, melBins: 40,
  sampleRate: 16000, frameMs: 25, hopMs: 10, nfft: 512,
  minF0Hz: 65, maxF0Hz: 800, minMelHz: 40, maxMelHz: 8000,
  vectorVersion: "DH49_FEATURE_VECTOR_V1",
  algorithm: "DH42_HANN_STFT_TRIANGULAR_MEL_LOG1P"
};
function loadedCheckpoint() {
  const hiddenSize = 8, classCount = inventory.length + 1;
  return {
    integrityVerified: true, modelSha256: "a".repeat(64),
    model: {
      architecture: "AIVAULT_DH78_CTC_MLP_V1",
      featureSpec, inputDim: 46, hiddenSize,
      phoneInventory: inventory.slice(), classCount,
      blankIndex: inventory.length, blankLabel: "__CTC_BLANK__",
      normalization: { mean: new Array(46).fill(0), scale: new Array(46).fill(1) },
      w1: Array.from({length:hiddenSize},(_,i)=>Array.from({length:46},(_,j)=>(i+j+1)*0.0001)),
      b1: new Array(hiddenSize).fill(0),
      wOut: Array.from({length:classCount},(_,i)=>new Array(hiddenSize).fill((i+1)*0.001)),
      bOut: new Array(classCount).fill(0),
      trainedEpochs: 2, trainingSeed: 7801
    }
  };
}
function spectrum(durationMs, centers) {
  const frames = centers.map((centerMs,i)=>({
    centerMs, mel:new Array(40).fill(0.1+i*0.001),
    rms:0.1,spectralCentroidHz:1200,spectralFlux:0.02,
    voiced:true,f0Hz:220,f0Confidence:0.8
  }));
  return {method:"CPU_STFT_MEL_AUTOCORRELATION",sampleRate:16000,
    frameMs:25,hopMs:10,nfft:512,melBins:40,durationMs,frames};
}
const sourceAudioSha256 = "b".repeat(64);
const phonemes = inventory.map(symbol => ({symbol}));
function durationModel() {
  return {architecture:"AIVAULT_DH83_LOGNORMAL_PHONE_DURATION_V1",
    phoneInventory:inventory.slice(),hopMs:10,
    statistics:inventory.map((phone,phoneId)=>({
      phone,phoneId,meanLogSeconds:-3,varianceLogSeconds:0.5,
      observationCount:6,speakerCount:3,unseen:false
    }))};
}
const input = () => ({
  loadedCheckpoint:loadedCheckpoint(),
  sourceAudioSha256,
  durationModel:durationModel(),
  chunks:[
    {sourceStartMs:0,spectrum:spectrum(55,[12.5,22.5,32.5,42.5]),phonemes},
    {sourceStartMs:40,spectrum:spectrum(55,[12.5,22.5,32.5,42.5]),phonemes}
  ]
});

test("combines overlapping DH-42 analysis windows into one contiguous DH-48 long-song candidate timeline", () => {
  const result = runDh75ChunkedSingingAlignment(input());
  assert.equal(result.chunked,true);
  assert.equal(result.chunkManifest.length,2);
  assert.equal(result.sourceAudioDurationMs,95);
  assert.equal(result.alignmentCoverageDurationMs,80);
  assert.equal(result.audioCoverageDeltaMs,15);
  assert.equal(result.acoustic.frameProbabilities.length,8);
  assert.deepEqual(result.acoustic.frameTimesMs,[12.5,22.5,32.5,42.5,52.5,62.5,72.5,82.5]);
  assert.equal(result.chunkManifest[0].overlapWithNextMs,15);
  assert.equal(result.alignment.phonemes.length,6);
  assert.equal(result.alignment.phonemes[3].startFrame,4);
  assert.equal(result.alignment.phonemes[3].startMs,40);
  const dh48 = buildDH48VisemeTimeline(result);
  assert.equal(dh48.candidateOnly,true);
  assert.equal(dh48.durationSeconds,0.08);
  assert.deepEqual(dh48.phones.map(phone=>phone.phone),[...inventory,...inventory]);
});

test("feeds real DH-42 CPU spectra from overlapping PCM windows into the DH-75 chunker", () => {
  const sampleRate = 16000;
  const sourcePcm = new Float32Array(1520); // 95 ms at 16 kHz
  for (let i = 0; i < sourcePcm.length; i++) {
    sourcePcm[i] = 0.2 * Math.sin(2 * Math.PI * 220 * i / sampleRate);
  }
  const sourceAudioSha256 = createHash("sha256")
    .update(Buffer.from(sourcePcm.buffer, sourcePcm.byteOffset, sourcePcm.byteLength))
    .digest("hex");
  const options = {
    sampleRate, frameMs: 25, hopMs: 10, nfft: 512, melBins: 40,
    minF0Hz: 65, maxF0Hz: 800, minMelHz: 40, maxMelHz: 8000
  };
  const firstSpectrum = analyzeSpectrum(sourcePcm.slice(0, 880), options);
  const secondSpectrum = analyzeSpectrum(sourcePcm.slice(640, 1520), options);

  assert.equal(firstSpectrum.frames.length, 4);
  assert.equal(secondSpectrum.frames.length, 4);
  assert.deepEqual(firstSpectrum.frames.map(frame => frame.centerMs),
    [12.5, 22.5, 32.5, 42.5]);
  assert.deepEqual(secondSpectrum.frames.map(frame => frame.centerMs),
    [12.5, 22.5, 32.5, 42.5]);

  const result = runDh75ChunkedSingingAlignment({
    loadedCheckpoint: loadedCheckpoint(),
    sourceAudioSha256,
    durationModel: durationModel(),
    chunks: [
      { sourceStartMs: 0, spectrum: firstSpectrum, phonemes },
      { sourceStartMs: 40, spectrum: secondSpectrum, phonemes }
    ]
  });

  assert.equal(result.sourceAudioDurationMs, 95);
  assert.equal(result.alignmentCoverageDurationMs, 80);
  assert.equal(result.audioCoverageDeltaMs, 15);
  assert.deepEqual(result.acoustic.frameTimesMs,
    [12.5, 22.5, 32.5, 42.5, 52.5, 62.5, 72.5, 82.5]);
  assert.equal(result.chunkManifest[0].overlapWithNextMs, 15);
  assert.equal(result.acoustic.frameProbabilities.length, 8);
  assert.equal(buildDH48VisemeTimeline(result).candidateOnly, true);
});

test("rejects a chunk start that does not match the previous frame-coverage boundary", () => {
  const value = input();
  value.chunks[1].sourceStartMs = 41;
  assert.throws(() => runDh75ChunkedSingingAlignment(value),
    /DH75_CHUNK_SOURCE_RANGE_GAP_OR_OVERLAP/);
});

test("rejects an intermediate analysis-window tail beyond the playback tolerance", () => {
  const value = input();
  value.chunks[0].spectrum.durationMs = 200;
  assert.throws(() => runDh75ChunkedSingingAlignment(value),
    /DH75_NONFINAL_CHUNK_COVERAGE_MISMATCH/);
});

test("rejects a final uncovered audio tail beyond the playback tolerance", () => {
  const value = input();
  value.chunks[1].spectrum.durationMs = 200;
  assert.throws(() => runDh75ChunkedSingingAlignment(value),
    /DH75_CHUNK_AUDIO_COVERAGE_EXCEEDED/);
});

test("rejects a chunk phone that is outside the checkpoint inventory", () => {
  const value = input();
  value.chunks[1].phonemes = [{symbol:"a"},{symbol:"x"}];
  assert.throws(() => runDh75ChunkedSingingAlignment(value),
    /PHONEME_NOT_IN_INVENTORY:1/);
});
