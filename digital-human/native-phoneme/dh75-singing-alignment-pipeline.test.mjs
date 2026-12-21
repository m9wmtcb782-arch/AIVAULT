import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runDh75SingingAlignment } from "./dh75-singing-alignment-pipeline.mjs";
import { buildDH48VisemeTimeline } from "./dh48-native-viseme-bridge.mjs";
import { createDH48DH56CandidatePreview } from "./dh48-dh56-candidate-preview-adapter.mjs";
import { createDH59ThreeGltfSceneAdapter } from "./dh59-three-gltf-scene-adapter.mjs";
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
function makeFrames(count = 4) {
  return Array.from({length:count},(_,i)=>({
    centerMs:12.5+i*10, mel:new Array(40).fill(0.1+i*0.001),
    rms:0.1,spectralCentroidHz:1200,spectralFlux:0.02,
    voiced:true,f0Hz:220,f0Confidence:0.8
  }));
}
function spectrum(overrides = {}) {
  return {method:"CPU_STFT_MEL_AUTOCORRELATION",sampleRate:16000,
    frameMs:25,hopMs:10,nfft:512,melBins:40,durationMs:55,
    frames:makeFrames(),...overrides};
}
const sourceAudioSha256="b".repeat(64);

function durationModel() {
 return {architecture:"AIVAULT_DH83_LOGNORMAL_PHONE_DURATION_V1",
  phoneInventory:inventory.slice(),hopMs:10,
  statistics:inventory.map((phone,phoneId)=>({
   phone,phoneId,meanLogSeconds:-3,varianceLogSeconds:0.5,
   observationCount:6,speakerCount:3,unseen:false
  }))};
}
function run(overrides = {}) {
 return runDh75SingingAlignment({
  spectrum:spectrum(overrides),loadedCheckpoint:loadedCheckpoint(),
  sourceAudioSha256,phonemes:inventory.map(symbol=>({symbol})),
  durationModel:durationModel()
 });
}
const loadJson = name => readFile(new URL("./"+name,import.meta.url),"utf8").then(JSON.parse);
const [mappingSet,bindingManifest,modelManifest] = await Promise.all([
 loadJson("dh56-mandarin-darkstar-candidate-map.json"),
 loadJson("dh57-dark-star-channel-bindings.json"),
 loadJson("dh57-dark-star-model-manifest.json")
]);
function mockGltf() {
 const objects=modelManifest.nodes.map(spec=>({
  name:spec.nodeId,isMesh:true,
  morphTargetDictionary:Object.fromEntries(spec.morphTargets.map(t=>[t.name,t.index])),
  morphTargetInfluences:spec.morphTargets.map(t=>t.defaultWeight??0)
 }));
 return {scene:{traverse(fn){objects.forEach(fn);}}};
}

test("connects verified CTC posteriors to DH-74 for a caller-reviewed phone sequence",()=>{
 const result=run();
 assert.equal(result.status,"CANDIDATE_REQUIRES_HUMAN_REVIEW");
 assert.equal(result.automaticLyricRecognition,false);
 assert.equal(result.alignment.phonemes.length,3);
 assert.ok(result.alignment.phonemes.every(p=>Number.isFinite(p.startMs)&&Number.isFinite(p.endMs)));
});

test("emits the exact DH-48 candidate contract without shifting frame-edge timestamps",()=>{
 const result=run();
 assert.equal(result.method,"DH75_DH79_DH78_CTC_TO_DH74_KNOWN_SINGING_ALIGNMENT");
 assert.equal(result.durationMs,40);
 assert.equal(result.sourceAudioDurationMs,55);
 assert.equal(result.audioCoverageDeltaMs,15);
 assert.ok(result.alignment.phonemes.every(p=>
  p.startMs===p.startFrame*10 && p.endMs===p.endFrame*10 &&
  p.durationMs===p.durationFrames*10));
 const visemes=buildDH48VisemeTimeline(result);
 assert.equal(visemes.candidateOnly,true);
 assert.equal(visemes.productionEligible,false);
 assert.equal(visemes.durationSeconds,0.04);
 assert.deepEqual(visemes.phones.map(p=>p.phone),inventory);
});

test("runs DH-75 through DH-48, DH-56 candidate preview, DH-57 morph timeline and DH-59 scene playback",()=>{
 const result=run({durationMs:415,frames:makeFrames(40)});
 const dh48=buildDH48VisemeTimeline(result);
 const preview=createDH48DH56CandidatePreview({
  dh48Timeline:dh48,mappingSet,bindingManifest,modelManifest,
  includeCandidates:true,frameRate:30
 });
 assert.equal(preview.status,"PREVIEW_ONLY_CANDIDATES_INCLUDED");
 assert.equal(preview.previewOnly,true);
 assert.equal(preview.productionEligible,false);
 assert.ok(preview.morphTimeline.frames.length>0);
 assert.equal(preview.morphTimeline.bindings.length,27);

 const sceneAdapter=createDH59ThreeGltfSceneAdapter({
  gltf:mockGltf(),modelManifest,channelBindings:bindingManifest.bindings,
  assetGitBlobSha1:modelManifest.asset.gitBlobSha1
 });
 const applied=sceneAdapter.applyFrame({
  timeline:preview.morphTimeline,audioTimeMs:50
 });
 assert.equal(applied.appliedNodeCount,2);
 assert.equal(sceneAdapter.resolvedNodeCount,2);
 assert.equal(sceneAdapter.verifiedBindingCount,27);
 assert.ok(sceneAdapter.resolveNode("H_DDS_HighRes").morphTargetInfluences.every(Number.isFinite));
 assert.ok(sceneAdapter.resolveNode("h_TeethDown").morphTargetInfluences.every(Number.isFinite));
});

test("rejects audio/frame coverage gaps beyond the playback verifier tolerance",()=>{
 assert.throws(()=>run({durationMs:200}),/DH75_AUDIO_FRAME_COVERAGE_MISMATCH/);
});

test("rejects a duration model with a different phone inventory",()=>{
 const d=durationModel();d.phoneInventory=["a","x","n"];
 assert.throws(()=>runDh75SingingAlignment({spectrum:spectrum(),loadedCheckpoint:loadedCheckpoint(),
  sourceAudioSha256,phonemes:inventory.map(symbol=>({symbol})),durationModel:d}),/DH75_DURATION_PHONE_INVENTORY_MISMATCH/);
});

test("requires the caller to supply a reviewed phoneme sequence",()=>{
 assert.throws(()=>runDh75SingingAlignment({spectrum:spectrum(),loadedCheckpoint:loadedCheckpoint(),
  sourceAudioSha256,durationModel:durationModel()}),/DH75_KNOWN_PHONEME_SEQUENCE_REQUIRED/);
});
