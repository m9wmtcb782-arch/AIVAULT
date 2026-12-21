import test from "node:test";
import assert from "node:assert/strict";
import {createDH48VisemeTrackMorphController} from "./dh48-viseme-track-morph-runtime.mjs";

const hash="d".repeat(64);
function mesh(){return {morphTargetDictionary:{jawOpen:0,mouthWide:1,blink:2},morphTargetInfluences:[0,0,0]};}
const profiles={PP:{jawOpen:0.8},aa:{jawOpen:0.2,mouthWide:0.7}};
function timeline(){return {schema:"aivault.dh48.native-viseme-timeline.v1",durationSeconds:0.2,sourceAudioSha256:hash,
 visemeTracks:[
  {channel:"PP",keyframes:[{time:0,weight:0},{time:0.05,weight:1},{time:0.1,weight:0},{time:0.2,weight:0}]},
  {channel:"aa",keyframes:[{time:0,weight:0},{time:0.1,weight:0},{time:0.15,weight:1},{time:0.2,weight:0}]}
 ]};}

test("applies simultaneous DH-48 channels to caller-supplied morph targets",()=>{
 const m=mesh(),c=createDH48VisemeTrackMorphController({mesh:m,visemeProfiles:profiles,smoothingMs:0});
 c.setTimeline(timeline());c.updateAt(50);
 assert.equal(m.morphTargetInfluences[0],0.8);
 assert.equal(m.morphTargetInfluences[2],0);
});
test("interpolates track weights between keyframes",()=>{
 const m=mesh(),c=createDH48VisemeTrackMorphController({mesh:m,visemeProfiles:profiles,smoothingMs:0});
 c.setTimeline(timeline());c.updateAt(25);
 assert.ok(Math.abs(m.morphTargetInfluences[0]-0.4)<1e-12);
});
test("uses max aggregation for overlapping channel contributions by default",()=>{
 const m=mesh(),c=createDH48VisemeTrackMorphController({mesh:m,visemeProfiles:profiles,smoothingMs:0});
 c.setTimeline(timeline());c.updateAt(150);
 assert.equal(m.morphTargetInfluences[0],0.2);
 assert.equal(m.morphTargetInfluences[1],0.7);
});
test("supports explicit sum-clamped aggregation",()=>{
 const m=mesh(),c=createDH48VisemeTrackMorphController({mesh:m,visemeProfiles:{PP:{jawOpen:0.8},aa:{jawOpen:0.7}},aggregation:"sum-clamped",smoothingMs:0});
 const t=timeline();t.visemeTracks[0].keyframes[1].weight=1;t.visemeTracks[0].keyframes[2].weight=1;
 t.visemeTracks[1].keyframes[1].weight=1;t.visemeTracks[1].keyframes[2].weight=1;
 c.setTimeline(t);c.updateAt(75);assert.equal(m.morphTargetInfluences[0],1);
});
test("synchronizes to audio currentTime and preserves source hash",()=>{
 const c=createDH48VisemeTrackMorphController({mesh:mesh(),visemeProfiles:profiles,smoothingMs:0});
 c.setTimeline(timeline());const state=c.updateFromAudio({currentTime:0.05});
 assert.equal(state.timeMs,50);assert.equal(c.getState().sourceAudioSha256,hash);
});
test("leaves unrelated morph targets untouched",()=>{
 const m=mesh();m.morphTargetInfluences[2]=0.43;
 const c=createDH48VisemeTrackMorphController({mesh:m,visemeProfiles:profiles,smoothingMs:0});
 c.setTimeline(timeline());c.updateAt(50);assert.equal(m.morphTargetInfluences[2],0.43);
});
test("smooths transitions when smoothing is enabled",()=>{
 const m=mesh(),c=createDH48VisemeTrackMorphController({mesh:m,visemeProfiles:profiles,smoothingMs:35});
 c.setTimeline(timeline());c.updateAt(50,16);assert.ok(m.morphTargetInfluences[0]>0&&m.morphTargetInfluences[0]<0.8);
});
test("rejects missing channel profiles and malformed source provenance",()=>{
 const c=createDH48VisemeTrackMorphController({mesh:mesh(),visemeProfiles:profiles});
 assert.throws(()=>c.setTimeline({...timeline(),sourceAudioSha256:"bad"}),{code:"DH48_RUNTIME_SOURCE_HASH_REQUIRED"});
 assert.throws(()=>c.setTimeline({...timeline(),visemeTracks:[{channel:"unknown",keyframes:timeline().visemeTracks[0].keyframes}]}),error=>error.code==="DH48_RUNTIME_CHANNEL_PROFILE_MISSING"&&error.message.includes("unknown"));
});
test("rejects invalid, unsorted and out-of-range keyframes",()=>{
 const c=createDH48VisemeTrackMorphController({mesh:mesh(),visemeProfiles:profiles});
 const bad=timeline();bad.visemeTracks[0].keyframes[2].time=0.01;
 assert.throws(()=>c.setTimeline(bad),error=>error.code==="DH48_RUNTIME_KEYFRAME_INVALID"&&error.message.includes("PP"));
 const range=timeline();range.visemeTracks[0].keyframes[1].weight=1.5;
 assert.throws(()=>c.setTimeline(range),error=>error.code==="DH48_RUNTIME_KEYFRAME_INVALID"&&error.message.includes("PP"));
});
test("resets and clears timeline without touching unrelated targets",()=>{
 const m=mesh();m.morphTargetInfluences[2]=0.25;
 const c=createDH48VisemeTrackMorphController({mesh:m,visemeProfiles:profiles,smoothingMs:0});
 c.setTimeline(timeline());c.updateAt(50);c.reset();assert.equal(m.morphTargetInfluences[0],0);
 assert.equal(m.morphTargetInfluences[2],0.25);c.clearTimeline();assert.equal(c.getState().active,false);
});

test("copies validated timeline and profile data to prevent caller mutation",()=>{
 const m=mesh(),t=timeline(),p={PP:{jawOpen:0.8},aa:{jawOpen:0.2,mouthWide:0.7}};
 const c=createDH48VisemeTrackMorphController({mesh:m,visemeProfiles:p,smoothingMs:0});
 c.setTimeline(t);
 t.visemeTracks[0].keyframes[1].weight=0;
 p.PP.jawOpen=0;
 c.updateAt(50);
 assert.equal(m.morphTargetInfluences[0],0.8);
});

test("rejects empty viseme profiles",()=>{
 assert.throws(()=>createDH48VisemeTrackMorphController({mesh:mesh(),visemeProfiles:{PP:{},aa:{jawOpen:0.2}}}),{code:"DH48_RUNTIME_PROFILE_EMPTY"});
});

test("returns all controlled morph targets to neutral at and after audio duration",()=>{
 const m=mesh(),c=createDH48VisemeTrackMorphController({mesh:m,visemeProfiles:profiles,smoothingMs:0});
 c.setTimeline(timeline());c.updateAt(50);
 assert.ok(m.morphTargetInfluences[0]>0);
 const atEnd=c.updateAt(200);
 assert.equal(atEnd.timeSeconds,0.2);
 assert.equal(m.morphTargetInfluences[0],0);
 assert.equal(m.morphTargetInfluences[1],0);
 c.updateAt(500);
 assert.equal(m.morphTargetInfluences[0],0);
 assert.equal(m.morphTargetInfluences[1],0);
});

test("rejects invalid audio clock time and frame delta",()=>{
 const c=createDH48VisemeTrackMorphController({mesh:mesh(),visemeProfiles:profiles});
 c.setTimeline(timeline());
 assert.throws(()=>c.updateAt(-1),{code:"DH48_RUNTIME_CLOCK_INVALID"});
 assert.throws(()=>c.updateAt(10,-1),{code:"DH48_RUNTIME_CLOCK_INVALID"});
 assert.throws(()=>c.updateAt(10,1001),{code:"DH48_RUNTIME_CLOCK_INVALID"});
 assert.throws(()=>c.updateFromAudio({currentTime:NaN}),{code:"DH48_RUNTIME_AUDIO_CLOCK_REQUIRED"});
});


test("accepts a silence-only timeline from DH-48 and keeps controlled targets neutral",()=>{
 const m=mesh(),c=createDH48VisemeTrackMorphController({mesh:m,visemeProfiles:profiles,smoothingMs:0});
 const silent={schema:"aivault.dh48.native-viseme-timeline.v1",durationSeconds:0.2,sourceAudioSha256:hash,visemeTracks:[]};
 c.setTimeline(silent);
 c.updateAt(100);
 assert.equal(m.morphTargetInfluences[0],0);
 assert.equal(m.morphTargetInfluences[1],0);
 assert.equal(c.getState().active,true);
});

test("still rejects a DH-48 timeline with a missing visemeTracks array",()=>{
 const c=createDH48VisemeTrackMorphController({mesh:mesh(),visemeProfiles:profiles});
 const malformed={schema:"aivault.dh48.native-viseme-timeline.v1",durationSeconds:0.2,sourceAudioSha256:hash};
 assert.throws(()=>c.setTimeline(malformed),{code:"DH48_RUNTIME_TRACKS_INVALID"});
});
