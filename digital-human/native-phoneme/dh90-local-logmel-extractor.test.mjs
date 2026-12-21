import test from "node:test";
import assert from "node:assert/strict";
import {
  DH90_FEATURE_SPEC,
  resampleDh86Pcm,
  extractDh86LogMelFrames,
  createDh86SampleFromPcm,
  createDh86SampleFromAudioFile,
  exportDh86TrainingSample
} from "./dh90-local-logmel-extractor.mjs";

const HASH="a".repeat(64);
const phones=["a","m"];
function tone(seconds=1,rate=16000,frequency=220){
  return Float32Array.from({length:Math.floor(seconds*rate)},(_,i)=>0.35*Math.sin(2*Math.PI*frequency*i/rate));
}
function sample(overrides={}){
  return createDh86SampleFromPcm({
    pcm:tone(),sampleRate:16000,sourceAudioSha256:HASH,sampleId:"sample-01",speakerId:"singer-01",
    phoneInventory:phones,targetPhones:["a"],rightsConfirmed:true,annotationConfirmed:true,
    ...overrides
  });
}

test("resamples 48 kHz mono PCM to 16 kHz without non-finite values",()=>{
  const input=tone(1,48000),output=resampleDh86Pcm(input,48000);
  assert.equal(output.length,16000);
  assert.ok(output.every(Number.isFinite));
  assert.notEqual(output,input);
});

test("extracts finite 80-bin Log-Mel frames on the 25 ms / 10 ms grid",()=>{
  const frames=extractDh86LogMelFrames(tone());
  assert.equal(frames.length,98);
  assert.equal(frames[0].features.length,80);
  assert.ok(frames.every(frame=>frame.features.length===DH90_FEATURE_SPEC.dimension&&frame.features.every(Number.isFinite)));
});

test("1 kHz tone energy peaks in the expected HTK Mel region",()=>{
  const frames=extractDh86LogMelFrames(tone(1,16000,1000));
  const means=Array(80).fill(0);
  for(const frame of frames)frame.features.forEach((value,index)=>means[index]+=value/frames.length);
  const peak=means.indexOf(Math.max(...means));
  assert.ok(peak>=26&&peak<=30,"Unexpected 1 kHz Mel peak: "+peak);
});

test("silence produces finite log-floor features",()=>{
  const frames=extractDh86LogMelFrames(new Float32Array(16000));
  assert.equal(frames.length,98);
  assert.ok(frames.flatMap(frame=>frame.features).every(Number.isFinite));
});

test("rejects too-short, invalid, or over-budget frame input",()=>{
  assert.throws(()=>extractDh86LogMelFrames(new Float32Array(200)),/AUDIO_SEGMENT_TOO_SHORT/);
  const bad=tone();bad[5]=Number.NaN;
  assert.throws(()=>extractDh86LogMelFrames(bad),/PCM_SAMPLE_NOT_FINITE/);
  assert.throws(()=>extractDh86LogMelFrames(tone(),{maxFrames:10}),/AUDIO_SEGMENT_EXCEEDS_FRAME_BUDGET/);
});

test("creates a DH-65-compatible sample with declaration and annotation gates",async()=>{
  const result=await sample();
  assert.equal(result.schemaVersion,"1.0.0");
  assert.equal(result.modelTraining,false);
  assert.equal(result.audioUploaded,false);
  assert.equal(result.rightsGate,"PASSED_DECLARATIONS_ONLY");
  assert.equal(result.annotationGate,"APPROVED_HUMAN_ANNOTATION");
  assert.equal(result.featureSpec.type,"LOG_MEL");
  assert.equal(result.featureSpec.dimension,80);
  assert.equal(result.frames[0].features.length,80);
  assert.equal(result.phoneInventory.length,2);
  assert.deepEqual(result.targetPhones,["a"]);
  const exported=JSON.parse(exportDh86TrainingSample(result));
  assert.equal(exported.length,1);
  assert.equal(exported[0].sampleId,"sample-01");
});

test("requires an explicit rights declaration",()=>{
  assert.throws(()=>sample({rightsConfirmed:false}),/RIGHTS_DECLARATION_REQUIRED/);
});

test("requires human-reviewed phone annotation",()=>{
  assert.throws(()=>sample({annotationConfirmed:false}),/HUMAN_PHONE_ANNOTATION_REQUIRED/);
});

test("rejects invalid phone inventories and target sequences",()=>{
  assert.throws(()=>sample({phoneInventory:["a","a"]}),/PHONE_INVENTORY_INVALID/);
  assert.throws(()=>sample({targetPhones:["unknown"]}),/TARGET_PHONE_SEQUENCE_INVALID/);
  assert.throws(()=>sample({targetPhones:[]}),/TARGET_PHONE_SEQUENCE_INVALID/);
});

test("requires a valid source audio hash and segment boundaries",()=>{
  assert.throws(()=>sample({sourceAudioSha256:"not-a-hash"}),/SOURCE_AUDIO_HASH_REQUIRED/);
  assert.throws(()=>sample({startSeconds:-1}),/SEGMENT_START_INVALID/);
  assert.throws(()=>sample({pcm:tone(60),startSeconds:0,endSeconds:56}),/SEGMENT_EXCEEDS_55_SECONDS/);
  assert.throws(()=>sample({sampleRate:0}),/SOURCE_SAMPLE_RATE_INVALID/);
});

test("decodes a local file, hashes original bytes, and exports its segment",async()=>{
  const original=globalThis.AudioContext;
  class MockAudioContext {
    async decodeAudioData(bytes) {
      assert.ok(bytes instanceof ArrayBuffer);
      return {duration:1,length:16000,numberOfChannels:1,sampleRate:16000,getChannelData:()=>tone()};
    }
    async close() {}
  }
  globalThis.AudioContext=MockAudioContext;
  try {
    const file=new Blob([new Uint8Array([1,2,3])],{type:"audio/wav"});
    const result=await createDh86SampleFromAudioFile(file,{
      sampleId:"file-sample",speakerId:"singer-file",phoneInventory:phones,targetPhones:["a"],
      rightsConfirmed:true,annotationConfirmed:true
    });
    assert.equal(result.sourceAudioSha256,"039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81");
    assert.equal(result.frames.length,98);
  } finally {
    if(original===undefined) delete globalThis.AudioContext;
    else globalThis.AudioContext=original;
  }
});

test("feature extraction is deterministic and does not mutate source PCM",()=>{
  const pcm=tone(),before=pcm.slice();
  const first=extractDh86LogMelFrames(pcm),second=extractDh86LogMelFrames(pcm);
  assert.deepEqual(first,second);
  assert.deepEqual(pcm,before);
});
