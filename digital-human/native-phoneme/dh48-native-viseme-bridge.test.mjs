import test from "node:test";
import assert from "node:assert/strict";
import {buildDH48VisemeTimeline,createDH48AnimationClip,DH48_VISEMES} from "./dh48-native-viseme-bridge.mjs";

const hash="a".repeat(64);
function alignment(segments=[{phone:"zh",startMs:0,endMs:100,char:"中",pinyin:"zhong",tone:1,frameCount:5,meanScore:.8},{phone:"ong",startMs:100,endMs:240,char:"中",pinyin:"zhong",tone:1,frameCount:7,meanScore:.7}]){
 return {schema:"aivault.dh47.forced-alignment.v1",sourceAudioSha256:hash,modelVersion:"fixture",segments};
}

test("maps DH-37 Mandarin initial/final phones into DH-18 viseme channels",()=>{
 const result=buildDH48VisemeTimeline(alignment());
 assert.equal(result.phonemeCount,2);
 assert.deepEqual(result.visemeTracks.map(x=>x.channel),["CH","O"]);
 assert.equal(result.sourceAudioSha256,hash);
 assert.equal(result.phonemeEvents[0].char,"中");
});
test("maps explicit silence and preserves a deterministic sorted timeline",()=>{
 const result=buildDH48VisemeTimeline(alignment([{phone:"sil",startMs:0,endMs:80},{phone:"a",startMs:80,endMs:180}]));
 assert.deepEqual(result.visemeTracks.map(x=>x.channel),["sil","aa"]);
 for(const track of result.visemeTracks){
  const times=track.keyframes.map(x=>x.time);
  assert.deepEqual(times,[...times].sort((a,b)=>a-b));
 }
});
test("rejects unknown phones rather than guessing",()=>{
 assert.throws(()=>buildDH48VisemeTimeline(alignment([{phone:"mystery",startMs:0,endMs:100}])),/DH48_UNMAPPED_PHONE/);
});
test("supports a validated explicit custom mapping",()=>{
 const result=buildDH48VisemeTimeline(alignment([{phone:"custom",startMs:0,endMs:100}]),{customMap:{custom:"E"}});
 assert.equal(result.visemeTracks[0].channel,"E");
 assert.throws(()=>buildDH48VisemeTimeline(alignment([{phone:"custom",startMs:0,endMs:100}]),{customMap:{custom:"not-a-viseme"}}),/DH48_INVALID_VISEME_MAPPING/);
});
test("rejects bad provenance, invalid timing and overlapping segments",()=>{
 assert.throws(()=>buildDH48VisemeTimeline({...alignment(),sourceAudioSha256:"bad"}),/DH48_SOURCE_AUDIO_HASH_REQUIRED/);
 assert.throws(()=>buildDH48VisemeTimeline(alignment([{phone:"a",startMs:20,endMs:10}])),/DH48_INVALID_SEGMENT_TIME/);
 assert.throws(()=>buildDH48VisemeTimeline(alignment([{phone:"a",startMs:0,endMs:100},{phone:"i",startMs:90,endMs:150}])),/DH48_SEGMENTS_MUST_BE_SORTED/);
});
test("bounds coarticulation envelopes and clip duration",()=>{
 assert.throws(()=>buildDH48VisemeTimeline(alignment(),{attackMs:121}),/DH48_ENVELOPE_RANGE_INVALID/);
 assert.throws(()=>buildDH48VisemeTimeline(alignment(),{durationMs:0}),/DH48_DURATION_INVALID/);
});
test("bridges tracks through the injected DH-18 clip factory",()=>{
 let received=null;
 const clip=createDH48AnimationClip(alignment(),input=>(received=input,{...input,fixture:true}));
 assert.equal(clip.fixture,true);
 assert.equal(received.version,"aivault-human-animation-v1");
 assert.equal(received.sourceAudioSha256,hash);
 assert.equal(received.visemeTracks.length,2);
 assert.throws(()=>createDH48AnimationClip(alignment(),null),/DH48_DH18_CLIP_FACTORY_REQUIRED/);
});
test("only emits known DH-18 viseme channel names",()=>{
 const result=buildDH48VisemeTimeline(alignment());
 assert.ok(result.visemeTracks.every(x=>DH48_VISEMES.includes(x.channel)));
});
