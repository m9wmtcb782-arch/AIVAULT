import test from "node:test";
import assert from "node:assert/strict";
import { trainAndEvaluateDH45, inferDH45 } from "./dh45-native-acoustic-evaluator.mjs";

function fixture(sampleId, frequencyA=180, frequencyB=420) {
  const sampleRate=16000,durationMs=1000,length=sampleRate;
  const pcm=new Float32Array(length);
  for(let i=0;i<length;i++){
    const t=i/sampleRate,frequency=t<0.5?frequencyA:frequencyB;
    pcm[i]=0.35*Math.sin(2*Math.PI*frequency*t);
  }
  return {
    sample:{
      schemaVersion:"1.0.0",sampleId,
      audio:{sha256:(sampleId.charCodeAt(0).toString(16).padStart(2,"0")).repeat(32).slice(0,64),
        durationMs,sampleRateHz:sampleRate,channels:1,container:"wav"},
      rights:{basis:"original_recording",evidenceRef:"FIXTURE_ONLY",
        usageScope:"speech_model_training",consentConfirmed:true},
      recording:{language:"cmn-Hant-TW",speakerId:"speaker-fixture",mode:"speech",recordedOn:"2026-12-20"},
      transcript:{text:"啊衣"},
      annotation:{status:"approved",provenance:{annotatorId:"annotator-fixture",
        annotatedOn:"2026-12-20",reviewerId:"reviewer-fixture",reviewedOn:"2026-12-20"},
        units:[
          {startMs:0,endMs:500,text:"啊",phone:"a",tone:1,confidence:1},
          {startMs:500,endMs:1000,text:"衣",phone:"i",tone:1,confidence:1}
        ]}
    },
    pcm:{pcm,sampleRate,sourceAudioSha256:(sampleId.charCodeAt(0).toString(16).padStart(2,"0")).repeat(32).slice(0,64)}
  };
}
function buildCorpus(){
  const a=fixture("sample-a"),b=fixture("sample-b",185,415);
  return {
    manifest:{schemaVersion:"1.0.0",datasetId:"dh45-test-fixture",samples:[a.sample,b.sample]},
    pcmBySampleId:{"sample-a":a.pcm,"sample-b":b.pcm}
  };
}

test("trains CPU acoustic baseline and evaluates on a separate recording",()=>{
  const {manifest,pcmBySampleId}=buildCorpus();
  const result=trainAndEvaluateDH45(manifest,pcmBySampleId,{epochs:20});
  assert.equal(result.model.training.recordingCount,1);
  assert.equal(result.model.evaluation.recordingCount,1);
  assert.deepEqual(result.model.training.sourceSampleIds,["sample-a"]);
  assert.deepEqual(result.model.evaluation.sourceSampleIds,["sample-b"]);
  assert.equal(result.metrics.frames>0,true);
  assert.equal(result.model.feature.dimensions,46);
});
test("runs local PCM inference and exposes confidence/abstention",()=>{
  const {manifest,pcmBySampleId}=buildCorpus();
  const {model}=trainAndEvaluateDH45(manifest,pcmBySampleId,{epochs:20});
  const result=inferDH45(model,pcmBySampleId["sample-b"].pcm,16000,{abstainThreshold:0.99});
  assert.equal(result.uploaded,false);
  assert.ok(result.frameCount>0);
  assert.ok(result.frames.every(frame=>frame.status==="unresolved"||frame.status==="predicted"));
});
test("refuses one recording because it cannot produce a held-out evaluation",()=>{
  const {manifest,pcmBySampleId}=buildCorpus();
  manifest.samples.pop();
  delete pcmBySampleId["sample-b"];
  assert.throws(()=>trainAndEvaluateDH45(manifest,pcmBySampleId),/AT_LEAST_TWO_APPROVED_RECORDINGS/);
});
test("refuses samples without model-training permission",()=>{
  const {manifest,pcmBySampleId}=buildCorpus();
  manifest.samples[0].rights.usageScope="transcription_only";
  assert.throws(()=>trainAndEvaluateDH45(manifest,pcmBySampleId),/AT_LEAST_TWO_APPROVED_RECORDINGS/);
});
test("rejects PCM metadata mismatch",()=>{
  const {manifest,pcmBySampleId}=buildCorpus();
  pcmBySampleId["sample-a"].sampleRate=8000;
  assert.throws(()=>trainAndEvaluateDH45(manifest,pcmBySampleId),/PCM_SAMPLE_RATE_MISMATCH/);
});
test("rejects PCM mapped to a different source-audio hash",()=>{\n  const {manifest,pcmBySampleId}=buildCorpus();\n  pcmBySampleId["sample-a"].sourceAudioSha256="f".repeat(64);\n  assert.throws(()=>trainAndEvaluateDH45(manifest,pcmBySampleId),/PCM_SOURCE_HASH_ATTESTATION_MISMATCH/);\n});\ntest("unknown or untrained labels are not fabricated",()=>{
  const {manifest,pcmBySampleId}=buildCorpus();
  const result=trainAndEvaluateDH45(manifest,pcmBySampleId);
  assert.ok(Array.isArray(result.unseenTestLabels));
  assert.equal(result.modelInference,undefined);
});
