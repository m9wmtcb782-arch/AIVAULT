import test from "node:test";
import assert from "node:assert/strict";
import {
  compileDh83PhoneDurationPrior,
  compileDh83PhoneDurationPriorForTrainingSplit
} from "./dh83-phone-duration-prior.mjs";

function manifest() {
  // DH-39 sample IDs require at least three characters; keep fixtures schema-valid.
  const samples = [];
  for (let s = 0; s < 4; s++) for (let n = 0; n < 2; n++) {
    const id = s * 2 + n;
    samples.push({
      schemaVersion:"1.0.0",sampleId:"sample-"+s+"-"+n,
      audio:{sha256:String(id+1).padStart(64,"0"),durationMs:250,sampleRateHz:16000,channels:1,container:"wav"},
      rights:{basis:"explicit_consent",evidenceRef:"consent-"+id,usageScope:"singing_model_training",consentConfirmed:true},
      recording:{language:"zh-TW",speakerId:"speaker-"+s,mode:"singing",recordedOn:"2026-12-20"},
      transcript:{text:"測試"},
      annotation:{status:"approved",provenance:{annotatorId:"a",annotatedOn:"2026-12-20",reviewerId:"r",reviewedOn:"2026-12-20"},
        units:[
          {startMs:0,endMs:100+s*5,text:"a",phone:"a",tone:1,confidence:1,kind:"phoneme"},
          {startMs:100+s*5,endMs:250,text:"b",phone:"b",tone:2,confidence:1,kind:"phoneme"}
        ]}
    });
  }
  return {schemaVersion:"1.0.0",datasetId:"dh83-test",samples};
}
function splitFor(m, speakers) {
 const samples=Object.fromEntries(["train","validation","test"].map(name=>[name,
   m.samples.filter(x=>speakers[name].includes(x.recording.speakerId)).map(x=>({
     sampleId:x.sampleId,speakerId:x.recording.speakerId,sourceAudioSha256:x.audio.sha256
   }))
 ]));
 return {leakageChecked:true,speakers,samples};
}
test("estimates per-phone lognormal priors from approved human-reviewed DH39 boundaries",()=>{
 const result=compileDh83PhoneDurationPrior(manifest());
 assert.equal(result.architecture,"AIVAULT_DH83_LOGNORMAL_PHONE_DURATION_V1");
 assert.deepEqual(result.phoneInventory,["a","b"]);
 assert.equal(result.statistics.length,2);
 assert.ok(result.statistics.every(x=>x.observationCount===8&&x.speakerCount===4&&x.varianceLogSeconds>0));
 assert.equal(result.modelTraining,false);
 assert.equal(result.modelEstimation,true);
 assert.equal(result.requiresHumanReview,true);
});
test("rejects a phone without enough independent speaker observations",()=>{
 const m=manifest();for(const sample of m.samples.filter(x=>x.recording.speakerId!=="speaker-0")) sample.annotation.units=sample.annotation.units.filter(x=>x.phone!=="b");
 assert.throws(()=>compileDh83PhoneDurationPrior(m),/DH83_INSUFFICIENT_PHONE_OBSERVATIONS:b|DH83_INSUFFICIENT_PHONE_SPEAKERS:b/);
});
test("excludes non-approved samples and refuses fabricated unseen-phone fallback",()=>{
 const m=manifest();for(const sample of m.samples.filter(x=>x.recording.speakerId!=="speaker-0")) sample.annotation.status="needs_review";
 assert.throws(()=>compileDh83PhoneDurationPrior(m),/DH83_INSUFFICIENT_PHONE_(OBSERVATIONS|SPEAKERS)/);
});
test("rejects invalid annotation timing and unsupported unit types",()=>{
 const m=manifest();m.samples[0].annotation.units[0].endMs=0;
 assert.throws(()=>compileDh83PhoneDurationPrior(m),/DH83_CORPUS_MANIFEST_INVALID/);
 const n=manifest();n.samples[0].annotation.units[0].kind="syllable";
 assert.throws(()=>compileDh83PhoneDurationPrior(n),/DH83_ONLY_PHONEME_UNITS_SUPPORTED/);
});

test("excludes speech duration samples by default and supports explicit mixed opt-in",()=>{
 const m=manifest();
 m.samples[0].recording.mode="speech";
 m.samples[2].recording.mode="mixed";
 const strict=compileDh83PhoneDurationPrior(m);
 assert.equal(strict.source.acceptedSampleIds.length,6);
 assert.deepEqual(strict.source.recordingModes,["singing"]);
 assert.equal(strict.source.rejectedSamples.filter(x=>x.reason==="RECORDING_MODE_NOT_ALLOWED_FOR_SINGING_DURATION_PRIOR").length,2);
 m.samples[2].rights.usageScope="mixed_speech_singing_model_training";
 const mixed=compileDh83PhoneDurationPrior(m,{includeMixed:true});
 assert.equal(mixed.source.acceptedSampleIds.length,7);
 assert.deepEqual(mixed.source.recordingModes,["singing","mixed"]);
 assert.equal(mixed.source.mixedModeIncluded,true);
});


test("restricts duration priors to DH78 training speakers and excludes validation/test singers",()=>{
 const m=manifest();
 const result=compileDh83PhoneDurationPriorForTrainingSplit(m,splitFor(m,{
   train:["speaker-0","speaker-1"],validation:["speaker-2"],test:["speaker-3"]
 }));
 assert.deepEqual(result.source.trainingSpeakerIds,["speaker-0","speaker-1"]);
 assert.equal(result.source.speakerCount,2);
 assert.equal(result.source.speakerScope,"EXPLICIT_DH78_TRAINING_SPEAKER_ALLOWLIST");
 assert.equal(result.source.splitBinding.method,"DH78_SPEAKER_AND_SAMPLE_PROVENANCE");
 assert.equal(result.source.splitBinding.trainingSampleIds.length,4);
 assert.equal(result.source.rejectedSamples.filter(x=>x.reason==="SPEAKER_NOT_IN_TRAINING_SPLIT").length,2);
 assert.ok(result.statistics.every(x=>x.speakerCount===2));
});
test("rejects overlapping DH78 speaker partitions and caller override of split allowlist",()=>{
 const m=manifest();
 assert.throws(()=>compileDh83PhoneDurationPriorForTrainingSplit(m,splitFor(m,{
   train:["speaker-0"],validation:["speaker-0"],test:["speaker-2","speaker-3"]
 })),/DH83_DH78_SPLIT_SPEAKER_LEAKAGE/);
 const valid=splitFor(m,{train:["speaker-0","speaker-1"],validation:["speaker-2"],test:["speaker-3"]});
 assert.throws(()=>compileDh83PhoneDurationPriorForTrainingSplit(m,valid,
   {speakerIds:["speaker-0"]}),/DH83_SPEAKER_ALLOWLIST_MUST_COME_FROM_DH78/);
 const tampered=structuredClone(valid);tampered.samples.test[0].sourceAudioSha256="f".repeat(64);
 assert.throws(()=>compileDh83PhoneDurationPriorForTrainingSplit(m,tampered),
   /DH83_DH78_SPLIT_SAMPLE_SOURCE_MISMATCH/);
 const bare={leakageChecked:true,speakers:valid.speakers};
 assert.throws(()=>compileDh83PhoneDurationPriorForTrainingSplit(m,bare),
   /DH83_DH78_SPLIT_SAMPLE_PROVENANCE_REQUIRED/);
});

test("rejects speech-only authorization for singing duration priors",()=>{
 const m=manifest();
 m.samples[0].rights.usageScope="speech model training";
 assert.throws(()=>compileDh83PhoneDurationPrior(m),/DH83_SINGING_TRAINING_SCOPE_REQUIRED/);
});
