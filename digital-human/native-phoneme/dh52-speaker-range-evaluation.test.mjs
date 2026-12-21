import test from "node:test";
import assert from "node:assert/strict";
import {createDH52SpeakerDisjointSplit,classifyDH52PitchRange,evaluateDH52SpeakerAndRange} from "./dh52-speaker-range-evaluation.mjs";
function sample(index,speaker){
 return {schemaVersion:"1.0.0",sampleId:"dh52.sample."+String(index).padStart(3,"0"),
  audio:{sha256:String(index.toString(16)).padStart(64,"a"),durationMs:1000,sampleRateHz:16000,channels:1,container:"wav"},
  rights:{basis:"explicit_consent",evidenceRef:"SYNTHETIC_TEST_ONLY",usageScope:"training and evaluation synthetic unit test",consentConfirmed:true},
  recording:{language:"cmn-Hant-TW",speakerId:speaker,mode:"speech",recordedOn:"2026-12-20"},
  transcript:{text:"你好"},
  annotation:{status:"approved",provenance:{annotatorId:"annotator-test",annotatedOn:"2026-12-20",reviewerId:"reviewer-test",reviewedOn:"2026-12-20"},
   units:[{startMs:0,endMs:500,text:"你",phone:"n",tone:3,confidence:.95},{startMs:500,endMs:1000,text:"好",phone:"hao",tone:3,confidence:.95}]}};
}
const manifest=()=>({schemaVersion:"1.0.0",samples:[sample(1,"spk-a"),sample(2,"spk-b"),sample(3,"spk-c"),sample(4,"spk-d"),sample(5,"spk-e")]});
const pitch=(hz)=>({frames:Array.from({length:10},()=>({voiced:true,f0Hz:hz,f0Confidence:.95}))});
test("creates deterministic speaker-disjoint split without speaker leakage",()=>{
 const m=manifest(),a=createDH52SpeakerDisjointSplit(m,{testFraction:.4,seed:77}),b=createDH52SpeakerDisjointSplit(m,{testFraction:.4,seed:77});
 assert.deepEqual(a,b);assert.equal(a.speakerOverlap.length,0);
 assert.equal(a.testSpeakerIds.length,2);assert.equal(a.trainSpeakerIds.length,3);
 assert.equal(a.trainSampleIds.length+a.testSampleIds.length,5);
});
test("rejects one-speaker corpus and invalid split options",()=>{
 const m=manifest();m.samples=m.samples.slice(0,1);
 assert.throws(()=>createDH52SpeakerDisjointSplit(m),/AT_LEAST_TWO/);
 assert.throws(()=>createDH52SpeakerDisjointSplit(manifest(),{testFraction:1}),/SPLIT_OPTIONS/);
});
test("classifies pitch band from confident voiced F0 frames",()=>{
 assert.equal(classifyDH52PitchRange(pitch(120)).band,"low");
 assert.equal(classifyDH52PitchRange(pitch(210)).band,"mid");
 assert.equal(classifyDH52PitchRange(pitch(320)).band,"high");
 assert.equal(classifyDH52PitchRange({frames:[]}).band,"unknown");
});
test("evaluates held-out phone sequences by speaker and pitch band",()=>{
 const m=manifest(),split=createDH52SpeakerDisjointSplit(m,{testFraction:.4,seed:77});
 const predictions=split.testSampleIds.map((sampleId,i)=>({sampleId,predictedPhones:i===0?["n","hao"]:["n","ao"],
  pitchFeatures:pitch(i===0?120:320)}));
 const result=evaluateDH52SpeakerAndRange(m,split,predictions);
 assert.equal(result.overall.samples,2);assert.equal(result.overall.exactSequenceMatches,1);
 assert.equal(result.overall.substitutions,1);assert.equal(result.split.speakerOverlap.length,0);
 assert.ok(result.bySpeaker);assert.ok(result.byPitchRange.low||result.byPitchRange.high);
});
test("rejects training sample predictions and duplicate predictions",()=>{
 const m=manifest(),split=createDH52SpeakerDisjointSplit(m,{testFraction:.4,seed:77});
 assert.throws(()=>evaluateDH52SpeakerAndRange(m,split,[{sampleId:split.trainSampleIds[0],predictedPhones:["n","hao"],pitchFeatures:pitch(200)}]),/NOT_IN_HELD_OUT/);
 const id=split.testSampleIds[0],item={sampleId:id,predictedPhones:["n","hao"],pitchFeatures:pitch(200)};
 assert.throws(()=>evaluateDH52SpeakerAndRange(m,split,[item,item]),/DUPLICATE_PREDICTION/);
});
test("rejects tampered split with overlapping speaker IDs",()=>{
 const m=manifest(),split=createDH52SpeakerDisjointSplit(m,{testFraction:.4,seed:77});
 split.trainSpeakerIds.push(split.testSpeakerIds[0]);
 assert.throws(()=>evaluateDH52SpeakerAndRange(m,split,[]),/SPEAKER_LEAKAGE/);
});

test("rejects tampered sample partition that moves a training sample into test",()=>{
 const m=manifest(),split=createDH52SpeakerDisjointSplit(m,{testFraction:.4,seed:77});
 split.testSampleIds[0]=split.trainSampleIds[0];
 assert.throws(()=>evaluateDH52SpeakerAndRange(m,split,[]),/SAMPLE_SPLIT_INVALID/);
});
