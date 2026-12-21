import test from "node:test";
import assert from "node:assert/strict";
import {bindDH52MorphTargets,sampleDH52MorphFrame,applyDH52MorphFrame} from "./dh52-morph-target-binding.mjs";
const hash="c".repeat(64);
function fixture(){
 const timeline={schema:"aivault.dh51.performance-timeline.v1",sourceAudioSha256:hash,
  tracks:[{trackId:"face.mouth.viseme",events:[
   {cueIndex:0,viseme:"OPEN",startMs:100,endMs:200,blendInMs:20,blendOutMs:20,status:"READY"},
   {cueIndex:1,viseme:"ROUND",startMs:200,endMs:300,blendInMs:25,blendOutMs:25,status:"READY"},
   {cueIndex:2,viseme:"UNMAPPED",startMs:300,endMs:350,blendInMs:0,blendOutMs:0,status:"REQUIRES_REVIEW"}
  ]}]};
 const mesh={name:"Head",morphTargetDictionary:{mouthOpen:0,mouthRound:1,blink:2},
  morphTargetInfluences:[0,0,0]};
 return {timeline,mesh};
}
const map={OPEN:"mouthOpen",ROUND:"mouthRound",UNMAPPED:"missingTarget"};

test("binds explicit viseme names to actual morph target indices",()=>{
 const {timeline,mesh}=fixture(),binding=bindDH52MorphTargets(mesh,timeline,map);
 assert.equal(binding.mapping.OPEN.index,0);
 assert.equal(binding.mapping.ROUND.index,1);
 assert.equal(binding.status,"BOUND");
});

test("flags missing morph target names without guessing alternatives",()=>{
 const {timeline,mesh}=fixture(),binding=bindDH52MorphTargets(mesh,timeline,map);
 assert.equal(binding.missing[0].reason,"TARGET_NOT_FOUND");
 assert.equal(binding.missing[0].viseme,"UNMAPPED");
 assert.equal(binding.unresolvedReadyEventCount,0);
});

test("samples blend-in, plateau and blend-out weights",()=>{
 const {timeline,mesh}=fixture(),binding=bindDH52MorphTargets(mesh,timeline,map);
 assert.equal(sampleDH52MorphFrame(binding,timeline,100).weights[0],0);
 assert.equal(sampleDH52MorphFrame(binding,timeline,110).weights[0],0.5);
 assert.equal(sampleDH52MorphFrame(binding,timeline,150).weights[0],1);
 assert.equal(sampleDH52MorphFrame(binding,timeline,195).weights[0],0.25);
 assert.equal(sampleDH52MorphFrame(binding,timeline,200).weights[0],0);
});

test("applies sampled weights to a GLTF-style mesh influence array",()=>{
 const {timeline,mesh}=fixture(),binding=bindDH52MorphTargets(mesh,timeline,map);
 const frame=applyDH52MorphFrame(mesh,binding,timeline,150);
 assert.equal(mesh.morphTargetInfluences[0],1);
 assert.equal(mesh.morphTargetInfluences[1],0);
 assert.equal(frame.active[0].morphTarget,"mouthOpen");
});

test("keeps review-only cues inactive and zeroes stale target weights",()=>{
 const {timeline,mesh}=fixture(),binding=bindDH52MorphTargets(mesh,timeline,map);
 mesh.morphTargetInfluences=[0.7,0.6,0.9];
 applyDH52MorphFrame(mesh,binding,timeline,320);
 assert.deepEqual(mesh.morphTargetInfluences,[0,0,0]);
});

test("rejects missing mesh shape, malformed mapping and mismatched provenance",()=>{
 const {timeline,mesh}=fixture();
 assert.throws(()=>bindDH52MorphTargets({},timeline,map),/MORPH_MESH_REQUIRED/);
 assert.throws(()=>bindDH52MorphTargets(mesh,timeline,[]),/VISEME_MAP_REQUIRED/);
 const binding=bindDH52MorphTargets(mesh,timeline,map);
 assert.throws(()=>sampleDH52MorphFrame(binding,{...timeline,sourceAudioSha256:"d".repeat(64)},150),/SOURCE_AUDIO_MISMATCH/);
 assert.throws(()=>sampleDH52MorphFrame(binding,timeline,-1),/TIME_INVALID/);
});

test("validates timeline event intervals and mesh array lengths",()=>{
 const {timeline,mesh}=fixture(),binding=bindDH52MorphTargets(mesh,timeline,map);
 const bad=structuredClone(timeline);bad.tracks[0].events[0].endMs=bad.tracks[0].events[0].startMs;
 assert.throws(()=>sampleDH52MorphFrame(binding,bad,150),/EVENT_INVALID/);
 assert.throws(()=>applyDH52MorphFrame({...mesh,morphTargetInfluences:[0]},binding,timeline,150),/MESH_BINDING_MISMATCH/);
});
