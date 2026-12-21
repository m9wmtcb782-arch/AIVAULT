import test from "node:test";
import assert from "node:assert/strict";
import {extractDH45FeaturesFromPcm,trainDH45FromPcmManifest,inferDH45Pcm} from "./dh45-pcm-pipeline.mjs";

const hash="c".repeat(64);
function pcmTone(seconds,frequency,sampleRate=16000){
 const n=Math.round(seconds*sampleRate),out=new Float32Array(n);
 for(let i=0;i<n;i++)out[i]=0.35*Math.sin(2*Math.PI*frequency*i/sampleRate);
 return out;
}
function sample(){
 return {schemaVersion:"1.0.0",sampleId:"synthetic-singing-001",
  audio:{sha256:hash,durationMs:1000,sampleRateHz:16000,channels:1,container:"wav"},
  rights:{basis:"original_recording",evidenceRef:"synthetic-test-only",usageScope:"speech_model_training",consentConfirmed:true},
  recording:{language:"cmn-Hant-TW",speakerId:"synthetic-speaker",mode:"singing",recordedOn:"2026-12-20"},
  transcript:{text:"你好"},
  annotation:{status:"approved",provenance:{annotatorId:"synthetic-annotator",annotatedOn:"2026-12-20",reviewerId:"synthetic-reviewer",reviewedOn:"2026-12-20"},
   units:[{startMs:0,endMs:500,text:"你",phone:"n",tone:3,confidence:1},{startMs:500,endMs:1000,text:"好",phone:"h",tone:3,confidence:1}]}
 };
}
test("DH-42 PCM extraction emits timestamped finite DH-45 feature vectors",()=>{
 const pcm=pcmTone(1,220);
 const set=extractDH45FeaturesFromPcm({sampleId:"sample-001",audioSha256:hash,pcm,sampleRate:16000,melBins:16});
 assert.ok(set.frames.length>50);
 assert.equal(set.dimension,21);
 assert.ok(set.frames.every(f=>Number.isFinite(f.timeMs)&&f.features.length===21&&f.features.every(Number.isFinite)));
 assert.equal(set.source.method,"CPU_STFT_MEL_AUTOCORRELATION");
});
test("end-to-end PCM training composes DH-39, DH-42 and DH-45 using synthetic fixtures",()=>{
 const s=sample(),pcm=new Float32Array(16000);
 for(let i=0;i<8000;i++)pcm[i]=.3*Math.sin(2*Math.PI*180*i/16000);
 for(let i=8000;i<16000;i++)pcm[i]=.3*Math.sin(2*Math.PI*400*i/16000);
 const result=trainDH45FromPcmManifest({schemaVersion:"1.0.0",samples:[s]},[
  {sampleId:s.sampleId,audioSha256:hash,sampleRate:16000,pcm}
 ],{features:{melBins:16},training:{epochs:80}});
 assert.ok(result.model.training.frames>50);
 assert.equal(result.model.training.singingFrames,result.model.training.frames);
 assert.equal(result.featureSets[0].featureSchema,"dh42-mel-rms-centroid-flux-f0-v1");
});
test("rejects mismatched PCM source hash before feature extraction",()=>{
 const s=sample();
 assert.throws(()=>trainDH45FromPcmManifest({schemaVersion:"1.0.0",samples:[s]},[
  {sampleId:s.sampleId,audioSha256:"d".repeat(64),sampleRate:16000,pcm:pcmTone(1,220)}
 ]),/PCM provenance mismatch/);
});
test("rejects PCM sample-rate and duration metadata mismatches",()=>{
 const s=sample();
 assert.throws(()=>trainDH45FromPcmManifest({schemaVersion:"1.0.0",samples:[s]},[
  {sampleId:s.sampleId,audioSha256:hash,sampleRate:8000,pcm:pcmTone(1,220,8000)}
 ]),/sample rate does not match/);
 assert.throws(()=>trainDH45FromPcmManifest({schemaVersion:"1.0.0",samples:[s]},[
  {sampleId:s.sampleId,audioSha256:hash,sampleRate:16000,pcm:pcmTone(.5,220)}
 ]),/duration differs/);
});
test("inference runs PCM through the same DH-42 feature contract",()=>{
 const s=sample(),pcm=new Float32Array(16000);
 for(let i=0;i<8000;i++)pcm[i]=.3*Math.sin(2*Math.PI*180*i/16000);
 for(let i=8000;i<16000;i++)pcm[i]=.3*Math.sin(2*Math.PI*400*i/16000);
 const trained=trainDH45FromPcmManifest({schemaVersion:"1.0.0",samples:[s]},[
  {sampleId:s.sampleId,audioSha256:hash,sampleRate:16000,pcm}
 ],{features:{melBins:16},training:{epochs:80}});
 const result=inferDH45Pcm(trained.model,{pcm,sampleRate:16000,audioSha256:"e".repeat(64),sampleId:"test-inference",features:{melBins:16}});
 assert.ok(result.predictions.length>50);
 assert.ok(result.predictions.every(p=>p.timeMs>=0&&p.engine==="AIVAULT_DH45_NATIVE_ACOUSTIC"));
});
