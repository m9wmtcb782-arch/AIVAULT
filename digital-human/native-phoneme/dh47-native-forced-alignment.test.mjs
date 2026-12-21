import test from "node:test";
import assert from "node:assert/strict";
import { alignDH47Scores,deriveDH47TargetSequence,alignDH47FromText } from "./dh47-native-forced-alignment.mjs";
import { compileDH46FrameDataset,trainDH46 } from "./dh46-native-acoustic-neural-core.mjs";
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
function dh46ModelAndAcoustic(){
 const sourceHash="f".repeat(64),phones=["in","in","ve","k","uai","uai","l","e","e"];
 const phoneRanges=[
  {startMs:0,endMs:40,phone:"in",text:"音"},
  {startMs:40,endMs:60,phone:"ve",text:"樂"},
  {startMs:60,endMs:80,phone:"k",text:"快"},
  {startMs:80,endMs:120,phone:"uai",text:"快"},
  {startMs:120,endMs:140,phone:"l",text:"樂"},
  {startMs:140,endMs:200,phone:"e",text:"樂"}
 ];
 const frames=phones.map((phone,i)=>{
  const bin=["in","ve","k","uai","l","e"].indexOf(phone);
  return {centerMs:12.5+i*20,rms:.2,spectralCentroidHz:500+bin*300,
   spectralFlux:.1,f0Hz:120+bin*15,f0Confidence:.8,voiced:true,
   mel:Array.from({length:8},(_,k)=>k===bin?2:.1)};
 });
 const sample={
  schemaVersion:"1.0.0",sampleId:"dh47-acoustic-training-001",
  audio:{sha256:sourceHash,durationMs:200,sampleRateHz:16000,channels:1,container:"wav"},
  rights:{basis:"original_recording",evidenceRef:"FIXTURE_ONLY",usageScope:"speech_model_training",consentConfirmed:true},
  recording:{language:"cmn-Hant-TW",speakerId:"speaker-dh47-acoustic",mode:"speech",recordedOn:"2026-12-20"},
  transcript:{text:"音樂快樂"},
  annotation:{status:"approved",provenance:{annotatorId:"annotator-dh47-acoustic",annotatedOn:"2026-12-20",
   reviewerId:"reviewer-dh47-acoustic",reviewedOn:"2026-12-20"},
   units:phoneRanges.map((x,i)=>({id:"u"+i,startMs:x.startMs,endMs:x.endMs,text:x.text,
    phone:x.phone,tone:1,confidence:1}))},
  acoustic:{method:"CPU_STFT_MEL_AUTOCORRELATION",sourceAudioSha256:sourceHash,durationMs:200,
   sampleRate:16000,frameMs:25,hopMs:20,nfft:512,frames}
 };
 const dataset=compileDH46FrameDataset([sample],{contextRadius:0});
 const acousticModel=trainDH46(dataset,{epochs:40,hiddenSize:16,learningRate:.03,seed:19});
 return {acousticModel,acoustic:sample.acoustic};
}
test("runs end-to-end DH44 text phones through DH46 scores into DH47 timing",()=>{
 const {acousticModel,acoustic}=dh46ModelAndAcoustic();
 const result=alignDH47FromText(acousticModel,acoustic,dh44Model(),"音樂快樂");
 assert.deepEqual(result.segments.map(x=>x.phone),["in","ve","k","uai","l","e"]);
 assert.equal(result.sourceAudioSha256,acoustic.sourceAudioSha256);
 assert.equal(result.segments.length,6);
 assert.ok(result.segments.every(x=>x.endMs>x.startMs&&x.frameCount>0));
});
test("rejects unresolved characters rather than guessing alignment phones",()=>{
 assert.throws(()=>deriveDH47TargetSequence(dh44Model(),"音樂世"),/DH47_TEXT_HAS_UNRESOLVED_CHARACTER/);
});
