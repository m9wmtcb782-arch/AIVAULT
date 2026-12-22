import test from "node:test";
import assert from "node:assert/strict";
import {trainDh78CtcModel,predictDh78CtcFrames} from "./dh78-ctc-sequence-trainer.mjs";
const SYNTHETIC_POLICY={minSpeakersPerPartition:1,minSamplesPerSpeaker:1};
function fixture(){
 const inventory=["a","b"],out=[];
 for(let s=0;s<3;s++)for(let n=0;n<2;n++){
  const frames=[];for(let t=0;t<8;t++){const v=new Array(46).fill(0);v[0]=(t<3?1:0)+(s*.001);v[1]=(t>=4?1:0);frames.push(v);}
  out.push({schemaVersion:"1.0.0",sampleId:"s"+s+"-"+n,speakerId:"speaker"+s,sourceAudioSha256:String(s*2+n+1).padStart(64,"0"),rightsGate:"PASSED_DECLARATIONS_ONLY",annotationGate:"APPROVED_HUMAN_SEQUENCE_ANNOTATION",audioUploaded:false,trainingExecution:"LOCAL_IN_MEMORY",featureSpec:{type:"DH49_DH42_DH45_CPU_46D",dimension:46,melBins:40,sampleRate:16000,frameMs:25,hopMs:10,nfft:512,minF0Hz:65,maxF0Hz:800,minMelHz:40,maxMelHz:8000,vectorVersion:"DH49_FEATURE_VECTOR_V1",algorithm:"DH42_HANN_STFT_TRIANGULAR_MEL_LOG1P"},phoneInventory:inventory,frames,targetPhoneIds:[0,1]});
 }
 return out;
}
test("trains blank-inclusive CTC MLP and evaluates speaker-disjoint splits",()=>{
 const r=trainDh78CtcModel(fixture(),{epochs:2,hiddenSize:8,seed:3,readinessPolicy:SYNTHETIC_POLICY});
 assert.equal(r.model.classCount,3);assert.equal(r.model.blankIndex,2);
 assert.equal(r.splitManifest.leakageChecked,true);
 assert.equal(r.model.trainedEpochs,2);
 assert(r.metrics.test.recordings>0);
 assert.equal(Object.keys(r.metrics.test.perSpeaker).length,1);
 assert.ok(Object.values(r.metrics.test.perSpeaker).every(x=>Number.isFinite(x.greedyPhoneErrorRate)));
 assert.ok(r.metrics.test.phoneErrorCounts);
 assert.equal(typeof r.metrics.test.phoneErrorCounts.substitutions,"number");
 assert.ok(r.metrics.test.perPhone.a.referenceCount>0);
 assert.ok(r.metrics.test.perPhone.b.referenceCount>0);
 assert.ok(r.metrics.test.confusionMatrix&&typeof r.metrics.test.confusionMatrix==="object");
});
test("inference returns blank-inclusive posterior rows with explicit unverified status",()=>{
 const r=trainDh78CtcModel(fixture(),{epochs:1,hiddenSize:8,readinessPolicy:SYNTHETIC_POLICY});
 const p=predictDh78CtcFrames(fixture()[0].frames,r.model);
 assert.equal(p.frameProbabilities[0].length,3);
 assert.equal(p.blankIndex,2);
 assert.equal(p.trainingRunCompleted,true);
 assert.equal(p.evaluationVerified,false);
 assert.equal(p.checkpointIntegrityVerified,false);
 assert.equal(p.modelSha256,null);
});
test("rejects fewer than three speakers",()=>{
 const x=fixture().filter(s=>s.speakerId!=="speaker2");
 assert.throws(()=>trainDh78CtcModel(x),/CTC_NEEDS_THREE_SPEAKERS/);
});
test("rejects unreviewed sequence annotations",()=>{
 const x=fixture();x[0].annotationGate="AUTO";
 assert.throws(()=>trainDh78CtcModel(x),/CTC_HUMAN_SEQUENCE_ANNOTATION_REQUIRED/);
});
test("rejects repeated target sequence without enough frames",()=>{
 const x=fixture();x[0].frames=x[0].frames.slice(0,2);x[0].targetPhoneIds=[0,0];
 assert.throws(()=>trainDh78CtcModel(x),/CTC_SEQUENCE_TOO_SHORT/);
});
test("rejects audio hash reuse across speakers",()=>{
 const x=fixture();x[2].sourceAudioSha256=x[0].sourceAudioSha256;
 assert.throws(()=>trainDh78CtcModel(x),/CTC_AUDIO_HASH_CROSSES_SPEAKERS/);
});

test("blocks default training when each split has only one singer",()=>{
 const result=trainDh78CtcModel(fixture(),{epochs:1,hiddenSize:8});
 assert.equal(result.status,"BLOCKED");
 assert.equal(result.modelTraining,false);
 assert.equal(result.readiness.failures.filter(x=>x.code==="INSUFFICIENT_SPEAKERS").length,3);
});
test("readiness gate requires two singers and two recordings per singer in every split",()=>{
 const samples=[];
 for(let speaker=0;speaker<14;speaker++)for(let take=0;take<2;take++){
  const source=fixture()[0];
  samples.push({...source,sampleId:"s"+speaker+"-"+take,speakerId:"speaker"+speaker,
   sourceAudioSha256:(speaker*2+take+1).toString(16).padStart(64,"0")});
 }
 const result=trainDh78CtcModel(samples,{epochs:1,hiddenSize:8,seed:3});
 assert.equal(result.status,"EXPERIMENTAL_TRAINING_COMPLETED");
 assert.equal(result.modelTraining,true);
 for(const name of ["train","validation","test"]){
  assert.ok(result.readiness.partitions[name].speakerCount>=2);
  assert.ok(result.readiness.partitions[name].speakerCounts.every(x=>x.recordings>=2));
 }
});

test("rejects byte-identical audio duplicated under another sample ID for the same singer",()=>{
 const x=fixture();
 x[1].sourceAudioSha256=x[0].sourceAudioSha256;
 assert.throws(()=>trainDh78CtcModel(x),/CTC_DUPLICATE_AUDIO_CONTENT/);
});

test("uses target-length mean CTC updates and exposes gradient clipping telemetry",()=>{
 const result=trainDh78CtcModel(fixture(),{epochs:2,hiddenSize:8,seed:31,
  readinessPolicy:SYNTHETIC_POLICY,gradientClipNorm:0.000001});
 assert.equal(result.trainingConfig.lossReduction,"MEAN_PER_TARGET_PHONE");
 assert.equal(result.trainingConfig.gradientClipNorm,0.000001);
 assert.ok(result.history.every(x=>x.clippedUpdates>0));
 assert.ok(result.history.every(x=>Number.isFinite(x.maxGradientNorm)&&x.maxGradientNorm>0));
});
test("rejects invalid gradient clipping thresholds",()=>{
 assert.throws(()=>trainDh78CtcModel(fixture(),{
  epochs:1,hiddenSize:8,readinessPolicy:SYNTHETIC_POLICY,gradientClipNorm:0
 }),/CTC_GRADIENT_CLIP_NORM_INVALID/);
});

test("selects the lowest validation CTC-loss checkpoint and records its epoch",()=>{
 const result=trainDh78CtcModel(fixture(),{epochs:8,hiddenSize:8,seed:91,
  readinessPolicy:SYNTHETIC_POLICY,earlyStoppingPatience:2,validationMinDelta:0});
 assert.ok(result.selection.bestEpoch>=1);
 assert.equal(result.model.selectedEpoch,result.selection.bestEpoch);
 assert.equal(result.trainingConfig.epochsCompleted,result.model.trainedEpochs);
 assert.equal(result.selection.metric,"VALIDATION_MEAN_CTC_LOSS");
 const selected=result.history.find(x=>x.epoch===result.selection.bestEpoch);
 assert.equal(selected.selectedAsBest,true);
 assert.equal(result.metrics.validation.meanCtcLoss,result.selection.bestValidationLoss);
});
test("rejects invalid early-stopping configuration",()=>{
 assert.throws(()=>trainDh78CtcModel(fixture(),{
  epochs:2,hiddenSize:8,readinessPolicy:SYNTHETIC_POLICY,earlyStoppingPatience:0
 }),/CTC_EARLY_STOPPING_PATIENCE_INVALID/);
});
