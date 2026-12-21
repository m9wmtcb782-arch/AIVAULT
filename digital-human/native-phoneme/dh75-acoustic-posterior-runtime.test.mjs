import test from "node:test";
import assert from "node:assert/strict";
import { runDh75AcousticPosterior } from "./dh75-acoustic-posterior-runtime.mjs";
import { webcrypto } from "node:crypto";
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
function spectrum(overrides = {}) {
  const frames = [12.5,22.5,32.5,42.5].map((centerMs,i)=>({
    centerMs, mel: new Array(40).fill(0.1+i*0.01),
    rms:0.1,spectralCentroidHz:1200,spectralFlux:0.02,
    voiced:true,f0Hz:220,f0Confidence:0.8
  }));
  return {method:"CPU_STFT_MEL_AUTOCORRELATION",sampleRate:16000,
    frameMs:25,hopMs:10,nfft:512,melBins:40,durationMs:55,frames,...overrides};
}
const sourceAudioSha256="b".repeat(64);

test("uses DH-79 verified DH-78 CTC output and removes the blank class",()=>{
 const result=runDh75AcousticPosterior({spectrum:spectrum(),loadedCheckpoint:loadedCheckpoint(),sourceAudioSha256});
 assert.equal(result.method,"DH75_DH79_DH78_CTC_PHONE_POSTERIORS");
 assert.equal(result.frameProbabilities.length,4);
 assert.equal(result.frameProbabilities[0].length,3);
 assert.equal(result.blankProbabilities.length,4);
 for(const row of result.frameProbabilities) assert.ok(Math.abs(row.reduce((a,b)=>a+b,0)-1)<1e-10);
 assert.equal(result.frameTimesMs[0],12.5);
 assert.equal(result.requiresHumanReview,true);
 assert.equal(result.modelTrainingVerified,false);
});
test("rejects a caller-forged checkpoint without the integrity flag",()=>{
 const cp=loadedCheckpoint();cp.integrityVerified=false;
 assert.throws(()=>runDh75AcousticPosterior({spectrum:spectrum(),loadedCheckpoint:cp,sourceAudioSha256}),/DH75_DH79_VERIFIED_CTC_CHECKPOINT_REQUIRED/);
});
test("rejects mismatched DH-42 feature metadata",()=>{
 assert.throws(()=>runDh75AcousticPosterior({spectrum:spectrum({nfft:1024}),loadedCheckpoint:loadedCheckpoint(),sourceAudioSha256}),/DH75_FEATURE_SPEC_MISMATCH/);
});
test("rejects malformed source audio identity",()=>{
 assert.throws(()=>runDh75AcousticPosterior({spectrum:spectrum(),loadedCheckpoint:loadedCheckpoint(),sourceAudioSha256:"bad"}),/DH75_SOURCE_AUDIO_SHA256_REQUIRED/);
});
test("rejects malformed spectral frame features",()=>{
 const s=spectrum();s.frames[1].mel=[0.1];
 assert.throws(()=>runDh75AcousticPosterior({spectrum:s,loadedCheckpoint:loadedCheckpoint(),sourceAudioSha256}),/DH75_MEL_FEATURE_INVALID/);
});
