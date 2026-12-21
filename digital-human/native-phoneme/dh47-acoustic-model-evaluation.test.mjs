import test from "node:test";
import assert from "node:assert/strict";
import { trainDH46FromSamples } from "./dh46-native-acoustic-neural-core.mjs";
import { evaluateDH47AcousticModel } from "./dh47-acoustic-model-evaluation.mjs";

function corpusSample({sampleId="audio-train-001",sha="b".repeat(64),speakerId="speaker-fixture-02",scope="speech_model_training"}={}){
 const frames=Array.from({length:12},(_,i)=>{
  const first=i<6,mel=Array(8).fill(0).map((_,k)=>first?(k===0?2:0.1):(k===7?2:0.1));
  return {centerMs:i*10+5,rms:first?0.4:0.2,spectralCentroidHz:first?500:3000,
   spectralFlux:.1,f0Hz:first?120:220,f0Confidence:.9,voiced:true,mel};
 });
 return {
  schemaVersion:"1.0.0",sampleId,
  audio:{sha256:sha,durationMs:200,sampleRateHz:16000,channels:1,container:"wav"},
  rights:{basis:"original_recording",evidenceRef:"FIXTURE_ONLY",usageScope:scope,consentConfirmed:true},
  recording:{language:"cmn-Hant-TW",speakerId,mode:"speech",recordedOn:"2026-12-20"},
  transcript:{text:"甲乙"},
  annotation:{status:"approved",provenance:{annotatorId:"annotator-fixture",annotatedOn:"2026-12-20",
   reviewerId:"reviewer-fixture",reviewedOn:"2026-12-20"},
   units:[
    {startMs:0,endMs:60,text:"甲",phone:"a",tone:1,confidence:1},
    {startMs:60,endMs:200,text:"乙",phone:"b",tone:1,confidence:1}
   ]},
  acoustic:{method:"CPU_STFT_MEL_AUTOCORRELATION",sourceAudioSha256:sha,durationMs:200,
   sampleRate:16000,frameMs:25,hopMs:20,nfft:512,melBins:8,frames}
 };
}
function model(){
 const train=corpusSample();
 return trainDH46FromSamples([train],{epochs:40,hiddenSize:16,learningRate:.03,seed:7}).model;
}
function heldout(options={}){
 return corpusSample({sampleId:"audio-heldout-001",sha:"c".repeat(64),scope:"speech_model_evaluation",...options});
}

test("evaluates a rights-cleared held-out recording at frame level",()=>{
 const report=evaluateDH47AcousticModel(model(),[heldout()]);
 assert.equal(report.samples,1);
 assert.equal(report.totalFrames,12);
 assert.equal(report.frameAccuracy,1);
 assert.equal(report.exactSampleAccuracy,1);
 assert.equal(report.coverage,1);
 assert.equal(report.leakageCheck,"PASSED_SAMPLE_AND_AUDIO_HASH_DISJOINTNESS");
});
test("rejects training sample ID and source audio hash leakage",()=>{
 const trained=model();
 assert.throws(()=>evaluateDH47AcousticModel(trained,[heldout({sampleId:"audio-train-001"})]),/DH47_SAMPLE_LEAKAGE/);
 assert.throws(()=>evaluateDH47AcousticModel(trained,[heldout({sha:"b".repeat(64)})]),/DH47_AUDIO_LEAKAGE/);
});
test("requires explicit evaluation rights and consent",()=>{
 const row=heldout({scope:"transcription_only"});
 row.rights.consentConfirmed=true;
 assert.throws(()=>evaluateDH47AcousticModel(model(),[row]),/DH47_EVALUATION_RIGHTS_OR_CONSENT_MISSING/);
 const noConsent=heldout();noConsent.rights.consentConfirmed=false;
 assert.throws(()=>evaluateDH47AcousticModel(model(),[noConsent]),/DH39_HELDOUT_SAMPLES_REQUIRED|DH47_EVALUATION_RIGHTS_OR_CONSENT_MISSING/);
});
test("rejects feature-to-audio hash mismatch",()=>{
 const row=heldout();row.acoustic.sourceAudioSha256="d".repeat(64);
 assert.throws(()=>evaluateDH47AcousticModel(model(),[row]),/DH47_SOURCE_AUDIO_HASH_MISMATCH/);
});
test("supports low-confidence rejection and reports coverage",()=>{
 const report=evaluateDH47AcousticModel(model(),[heldout()],{minConfidence:1});
 assert.equal(report.coverage,0);
 assert.equal(report.rejectedFrames,12);
 assert.equal(report.acceptedFrameAccuracy,0);
});
test("does not claim speaker independence without retaining speaker IDs",()=>{
 const report=evaluateDH47AcousticModel(model(),[heldout()]);
 assert.equal(report.speakerIndependent,null);
 assert.equal(report.speakerIndependenceStatus,"NOT_VERIFIED_MODEL_DOES_NOT_RETAIN_SPEAKER_IDENTIFIERS");
});
