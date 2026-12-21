import test from "node:test";
import assert from "node:assert/strict";
import { alignDH47Scores,deriveDH47TargetSequence } from "./dh47-native-forced-alignment.mjs";
import { trainDH44FromManifest } from "./dh44-native-pronunciation-model.mjs";

function scores(labels,classes){
 return labels.map((label,i)=>{
  const values=classes.map(x=>x===label?0.9:0.1/(classes.length-1));
  return {centerMs:12.5+i*20,classProbabilities:values};
 });
}
function dh44Model(){
 const text="音樂快樂",pinyins=["yin","yue","kuai","le"],tones=[1,4,4,4];
 const sample={
  schemaVersion:"1.0.0",sampleId:"dh47-training-001",
  audio:{sha256:"d".repeat(64),durationMs:3000,sampleRateHz:16000,channels:1,container:"wav"},
  rights:{basis:"original_recording",evidenceRef:"FIXTURE_ONLY",usageScope:"speech_model_training",consentConfirmed:true},
  recording:{language:"cmn-Hant-TW",speakerId:"speaker-dh47-fixture",mode:"speech",recordedOn:"2026-12-20"},
  transcript:{text},
  annotation:{status:"approved",provenance:{annotatorId:"annotator-dh47",annotatedOn:"2026-12-20",
   reviewerId:"reviewer-dh47",reviewedOn:"2026-12-20"},
   units:Array.from(text).map((char,i)=>({startMs:i*500,endMs:(i+1)*500,text:char,
    phone:"fixture-phone",pinyin:pinyins[i],tone:tones[i],confidence:1}))}
 };
 return trainDH44FromManifest({schemaVersion:"1.0.0",datasetId:"dh47-fixture",samples:[sample]}).model;
}

test("aligns monotonic target phones to frame scores and returns contiguous boundaries",()=>{
 const classes=["a","b"],frames=scores(["a","a","b","b"],classes);
 const result=alignDH47Scores(frames,classes,["a","b"],{hopMs:20,frameMs:25,sourceAudioSha256:"e".repeat(64)});
 assert.deepEqual(result.segments.map(x=>x.phone),["a","b"]);
 assert.deepEqual(result.segments.map(x=>x.frameCount),[2,2]);
 assert.ok(result.segments[0].endMs===result.segments[1].startMs);
 assert.equal(result.sourceAudioSha256,"e".repeat(64));
});
test("refuses target phones absent from acoustic model classes",()=>{
 assert.throws(()=>alignDH47Scores(scores(["a","b"],["a","b"]),["a","b"],["c"],{hopMs:20,frameMs:25}),/DH47_PHONE_NOT_IN_ACOUSTIC_MODEL/);
});
test("refuses fewer frames than target phones and invalid frame times",()=>{
 assert.throws(()=>alignDH47Scores(scores(["a"],["a","b"]),["a","b"],["a","b"],{hopMs:20,frameMs:25}),/DH47_NOT_ENOUGH_FRAMES/);
 const bad=scores(["a","b"],["a","b"]);bad[1].centerMs=bad[0].centerMs;
 assert.throws(()=>alignDH47Scores(bad,["a","b"],["a"],{hopMs:20,frameMs:25}),/DH47_FRAME_TIMES_INVALID/);
});
test("derives phone sequence from the AIVAULT-owned DH44 model",()=>{
 const target=deriveDH47TargetSequence(dh44Model(),"音樂快樂");
 assert.deepEqual(target.map(x=>x.phone),["in","ve","k","uai","l","e"]);
 assert.equal(target[0].char,"音");
 assert.equal(target[1].pinyin,"yue4");
});
test("rejects unresolved characters rather than guessing alignment phones",()=>{
 assert.throws(()=>deriveDH47TargetSequence(dh44Model(),"音樂世"),/DH47_TEXT_HAS_UNRESOLVED_CHARACTER/);
});
