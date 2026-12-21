import test from "node:test";
import assert from "node:assert/strict";
import { compileDH46FrameDataset,trainDH46,inferDH46 } from "./dh46-native-acoustic-neural-core.mjs";
import { analyzeSpectrum } from "./dh42-cpu-spectrum-core.mjs";

function corpusSample({sampleId="audio-train-001",status="approved",usageScope="speech_model_training",phoneA="a",phoneB="b"}={}){
 const frames=Array.from({length:12},(_,i)=>{
  const first=i<6,mel=Array(8).fill(0).map((_,k)=>first?(k===0?2:0.1):(k===7?2:0.1));
  return {centerMs:i*10+5,rms:first?0.4:0.2,spectralCentroidHz:first?500:3000,
    spectralFlux:.1,f0Hz:first?120:220,f0Confidence:.9,voiced:true,mel};
 });
 return {
  schemaVersion:"1.0.0",sampleId,
  audio:{sha256:"b".repeat(64),durationMs:200,sampleRateHz:16000,channels:1,container:"wav"},
  rights:{basis:"original_recording",evidenceRef:"FIXTURE_ONLY",usageScope,consentConfirmed:true},
  recording:{language:"cmn-Hant-TW",speakerId:"speaker-fixture-02",mode:"speech",recordedOn:"2026-12-20"},
  transcript:{text:"甲乙"},
  annotation:{status,provenance:{annotatorId:"annotator-fixture",annotatedOn:"2026-12-20",
    reviewerId:"reviewer-fixture",reviewedOn:"2026-12-20"},
    units:[
      {startMs:0,endMs:60,text:"甲",phone:phoneA,tone:1,confidence:1},
      {startMs:60,endMs:200,text:"乙",phone:phoneB,tone:1,confidence:1}
    ]},
  acoustic:{method:"CPU_STFT_MEL_AUTOCORRELATION",sourceAudioSha256:"b".repeat(64),durationMs:200,sampleRate:16000,frameMs:25,hopMs:20,nfft:512,frames}
 };
}
function makeModel(){
 const data=compileDH46FrameDataset([corpusSample()]);
 return trainDH46(data,{epochs:40,hiddenSize:16,learningRate:.03,seed:7});
}
test("compiles only approved rights-cleared DH39 samples with DH42 frames",()=>{
 const data=compileDH46FrameDataset([corpusSample(),corpusSample({sampleId:"audio-draft-002",status:"draft"})]);
 assert.equal(data.examples.length,12);
 assert.deepEqual(data.rejectedSamples,[{sampleId:"audio-draft-002",reason:"NOT_APPROVED"}]);
});
test("accepts real DH42 CPU spectrum output as acoustic training input",()=>{
 const sample=corpusSample();
 const pcm=Float32Array.from({length:3200},(_,i)=>0.3*Math.sin(2*Math.PI*(i<960?180:260)*i/16000));
 sample.acoustic=analyzeSpectrum(pcm,{sampleRate:16000,frameMs:25,hopMs:20,nfft:512,melBins:8,minF0Hz:65,maxF0Hz:500});
 sample.acoustic.sourceAudioSha256=sample.audio.sha256;
 const dataset=compileDH46FrameDataset([sample]);
 assert.ok(dataset.examples.length>0);
 assert.equal(dataset.acousticConfig.sampleRate,16000);
 assert.equal(dataset.melBins,8);
});
test("trains a native CPU MLP with deterministic provenance",()=>{
 const model=makeModel();
 assert.equal(model.schema,"aivault.dh46.native-acoustic-model.v1");
 assert.equal(model.training.examples,12);
 assert.deepEqual(model.training.sourceSampleIds,["audio-train-001"]);
 assert.deepEqual(model.training.sourceAudioSha256,["b".repeat(64)]);
 assert.equal(model.training.lossHistory.length,40);
 assert.ok(model.weights.w1.length>0);
});
test("infers frame-level phone labels from DH42 acoustic vectors",()=>{
 const sample=corpusSample(),model=makeModel();
 const result=inferDH46(model,sample.acoustic);
 assert.equal(result.frames.length,12);
 assert.equal(result.modelInference,true);
 assert.ok(result.frames.every(x=>["a","b"].includes(x.label)));
});
test("optionally exposes normalized class probabilities for DH47 alignment",()=>{
 const sample=corpusSample(),model=makeModel();
 const result=inferDH46(model,sample.acoustic,{includeScores:true});
 assert.ok(result.frames.every(frame=>Array.isArray(frame.classProbabilities)&&
  Math.abs(frame.classProbabilities.reduce((a,b)=>a+b,0)-1)<1e-9));
});
test("refuses unapproved training scope and malformed acoustic dimensions",()=>{
 assert.throws(()=>compileDH46FrameDataset([corpusSample({usageScope:"transcription_only"})]),/NO_LABELLED_ACOUSTIC_FRAMES/);
 const sample=corpusSample();sample.acoustic.frames[2].mel=[1,2];
 assert.throws(()=>compileDH46FrameDataset([sample]),/DH42_MEL_FRAME_INVALID/);
});
test("refuses duplicate source audio even when sample IDs differ",()=>{
 const first=corpusSample(),second=corpusSample();
 second.sampleId="audio-train-duplicate";
 assert.throws(()=>compileDH46FrameDataset([first,second]),/DUPLICATE_SOURCE_AUDIO_HASH/);
});
test("training is deterministic for a fixed seed and data order",()=>{
 const data=compileDH46FrameDataset([corpusSample()]);
 const a=trainDH46(data,{epochs:4,hiddenSize:8,learningRate:.03,seed:11});
 const b=trainDH46(data,{epochs:4,hiddenSize:8,learningRate:.03,seed:11});
 assert.deepEqual(a.weights,b.weights);
});
test("rejects DH42 features that do not match the source audio hash",()=>{
 const sample=corpusSample();sample.acoustic.sourceAudioSha256="c".repeat(64);
 assert.throws(()=>compileDH46FrameDataset([sample]),/DH42_SOURCE_AUDIO_HASH_MISMATCH/);
});
test("rejects changed acoustic configuration and corrupted serialized weights",()=>{
 const sample=corpusSample(),model=makeModel();
 assert.throws(()=>inferDH46(model,{...sample.acoustic,sampleRate:22050}),/DH42_ACOUSTIC_CONFIG_MISMATCH/);
 const corrupt=JSON.parse(JSON.stringify(model));corrupt.weights.w1.pop();
 assert.throws(()=>inferDH46(corrupt,sample.acoustic),/DH46_MODEL_SHAPE_INVALID/);
});
test("requires at least two phone classes and prevents invalid model sizes",()=>{
 const sample=corpusSample({phoneA:"a",phoneB:"a"});
 const data=compileDH46FrameDataset([sample]);
 assert.throws(()=>trainDH46(data),/ACOUSTIC_CLASS_COUNT/);
 assert.throws(()=>trainDH46(compileDH46FrameDataset([corpusSample()]),{hiddenSize:999}),/HIDDEN_SIZE_INVALID/);
});

test("refuses acoustic features bound to a different source recording",()=>{
 const sample=corpusSample();sample.acoustic.sourceAudioSha256="c".repeat(64);
 assert.throws(()=>compileDH46FrameDataset([sample]),/DH42_SOURCE_AUDIO_HASH_MISMATCH/);
});
test("refuses acoustic metadata with a mismatched duration",()=>{
 const sample=corpusSample();sample.acoustic.durationMs=500;
 assert.throws(()=>compileDH46FrameDataset([sample]),/DH42_DURATION_MISMATCH/);
});

test("rejects substring-only training scope and accepts case-insensitive source hashes",()=>{
 assert.throws(()=>compileDH46FrameDataset([corpusSample({usageScope:"nottraining"})]),/NO_LABELLED_ACOUSTIC_FRAMES/);
 const sample=corpusSample();sample.acoustic.sourceAudioSha256=sample.audio.sha256.toUpperCase();
 const data=compileDH46FrameDataset([sample]);
 assert.equal(data.examples.length,12);
});
test("rejects invalid DH-42 configuration and non-monotonic frame times",()=>{
 const config=corpusSample();config.acoustic.frameMs=0;
 assert.throws(()=>compileDH46FrameDataset([config]),/DH42_CONFIG_INVALID/);
 const times=corpusSample();times.acoustic.frames[4].centerMs=times.acoustic.frames[3].centerMs;
 assert.throws(()=>compileDH46FrameDataset([times]),/DH42_FRAME_TIMES_NOT_INCREASING/);
});
test("rejects out-of-range scalar acoustic descriptors",()=>{
 const sample=corpusSample();sample.acoustic.frames[0].rms=-0.1;
 assert.throws(()=>compileDH46FrameDataset([sample]),/DH42_SCALAR_FEATURE_RANGE_INVALID/);
});
test("validates training seed and enforces a CPU compute budget",()=>{
 const data=compileDH46FrameDataset([corpusSample()]);
 assert.throws(()=>trainDH46(data,{seed:-1}),/SEED_INVALID/);
 assert.throws(()=>trainDH46(data,{epochs:500,hiddenSize:256}),/TRAINING_COMPUTE_BUDGET_EXCEEDED/);
});
test("rejects non-monotonic inference frame timestamps",()=>{
 const sample=corpusSample(),model=makeModel();
 const acoustic=structuredClone(sample.acoustic);
 acoustic.frames[5].centerMs=acoustic.frames[4].centerMs;
 assert.throws(()=>inferDH46(model,acoustic),/DH42_FRAME_TIMES_NOT_INCREASING/);
});
