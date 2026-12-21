import test from "node:test";
import assert from "node:assert/strict";
import {buildDH49SingingArticulation} from "./dh49-singing-articulation.mjs";
const hash="b".repeat(64);
function makeInputs({mismatchedHash=false}={}){
 const frames=Array.from({length:50},(_,i)=>({centerMs:5+i*10,rms:.08+(i%8)*.01,f0Hz:220+Math.sin(i*.4)*4,f0Confidence:.9,voiced:true}));
 const acoustic={method:"CPU_STFT_MEL_AUTOCORRELATION",sourceAudioSha256:mismatchedHash?"c".repeat(64):hash,hopMs:10,durationMs:500,frames};
 const timeline={schema:"aivault.dh48.native-viseme-bridge.v1",sourceAudioSha256:hash,durationSeconds:.5,phonemeEvents:[
  {targetIndex:0,phone:"m",viseme:"PP",startMs:0,endMs:100},{targetIndex:1,phone:"a",viseme:"aa",startMs:100,endMs:400},{targetIndex:2,phone:"sil",viseme:"sil",startMs:400,endMs:500}]};
 return {timeline,acoustic};
}
test("reports vowel sustain and pitch features",()=>{const {timeline,acoustic}=makeInputs(),r=buildDH49SingingArticulation(timeline,acoustic);assert.equal(r.schema,"aivault.dh49.singing-articulation.v1");assert.equal(r.summary.phonemeEvents,3);assert.equal(r.summary.sustainedVowels,1);assert.ok(r.eventReports[1].medianF0Hz>200);assert.equal(r.eventReports[0].vowelSustain,false)});
test("emits auxiliary jaw curve only for vowel intervals",()=>{const {timeline,acoustic}=makeInputs(),r=buildDH49SingingArticulation(timeline,acoustic);assert.equal(r.auxiliaryTracks[0].channel,"jawOpen");assert.ok(r.auxiliaryTracks[0].keyframes.every(k=>k.value>=0&&k.value<=1&&k.sourceViseme==="aa"))});
test("does not claim vibrato with too few frames",()=>{const {timeline,acoustic}=makeInputs();acoustic.frames=acoustic.frames.slice(10,20);const r=buildDH49SingingArticulation(timeline,acoustic);assert.equal(r.eventReports[1].vibrato.rateHz,null)});
test("rejects mismatched audio provenance",()=>{const {timeline,acoustic}=makeInputs({mismatchedHash:true});assert.throws(()=>buildDH49SingingArticulation(timeline,acoustic),/DH49_SOURCE_AUDIO_HASH_MISMATCH/)});
test("rejects non-monotonic acoustic frame times",()=>{const {timeline,acoustic}=makeInputs();acoustic.frames[4].centerMs=acoustic.frames[3].centerMs;assert.throws(()=>buildDH49SingingArticulation(timeline,acoustic),/DH49_FRAME_TIME_INVALID/)});
test("rejects audio duration mismatch",()=>{const {timeline,acoustic}=makeInputs();acoustic.durationMs=900;assert.throws(()=>buildDH49SingingArticulation(timeline,acoustic),/DH49_AUDIO_DURATION_MISMATCH/)});
test("labels analysis as assist, not classification or rendering",()=>{const {timeline,acoustic}=makeInputs(),r=buildDH49SingingArticulation(timeline,acoustic);assert.match(r.mode,/NOT_SINGING_CLASSIFICATION/);assert.ok(r.limitations.includes("NO_VOCAL_SOURCE_SEPARATION"));assert.ok(r.limitations.includes("JAW_OPEN_IS_AUXILIARY_CURVE_NOT_FACIAL_DEFORMATION"))});
