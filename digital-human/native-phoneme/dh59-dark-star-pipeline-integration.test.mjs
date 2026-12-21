import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createDH56FacialRigControls} from "./dh56-facial-rig-controls.mjs";
import {createDH57GltfMorphTimeline} from "./dh57-gltf-morph-target-adapter.mjs";
import {createDH59ThreeGltfSceneAdapter} from "./dh59-three-gltf-scene-adapter.mjs";

const manifest=JSON.parse(readFileSync(new URL("./dh57-dark-star-model-manifest.json",import.meta.url),"utf8"));
const bindingManifest=JSON.parse(readFileSync(new URL("./dh57-dark-star-channel-bindings.json",import.meta.url),"utf8"));
const sha="c".repeat(64);

function mockGltf(){
  const objects=manifest.nodes.map(spec=>({
    name:spec.nodeId,
    isMesh:true,
    morphTargetDictionary:Object.fromEntries(spec.morphTargets.map(t=>[t.name,t.index])),
    morphTargetInfluences:spec.morphTargets.map(t=>t.defaultWeight)
  }));
  return {scene:{traverse(fn){objects.forEach(fn);}}};
}

test("DH-55-shaped timeline flows through DH-56, DH-57, DH-58 and DH-59 into Dark Star face and teeth morphs",()=>{
  const bindings=bindingManifest.bindings;
  const rigControls=bindings.map(b=>({name:b.channel,min:0,max:1,neutral:0}));
  const visemeControls={
    AA:{
      face_ao_a:1,
      teeth_ao_a:1
    },
    I:{
      face_td_i:1,
      teeth_td_i:1
    }
  };
  const dh55={
    sourceAudioSha256:sha,
    durationMs:1000,
    frameRate:24,
    frameCount:24,
    frames:Array.from({length:24},(_,i)=>({
      frameIndex:i,
      timeMs:i*1000/24,
      phone:i<12?"AA":"I",
      phonemeStatus:"reviewed",
      viseme:i<12?"AA":"I",
      visemeStatus:"mapped",
      pitchEventType:null,
      medianF0Hz:null
    }))
  };
  const dh56=createDH56FacialRigControls({
    timeline:dh55,
    rig:{id:"dark-star-synthetic-integration",controls:rigControls},
    visemeControls,
    smoothingMs:0
  });
  const dh57=createDH57GltfMorphTimeline({
    faceControlTimeline:dh56,
    modelManifest:manifest,
    channelBindings:bindings
  });
  const adapter=createDH59ThreeGltfSceneAdapter({
    gltf:mockGltf(),
    modelManifest:manifest,
    channelBindings:bindings,
    assetGitBlobSha1:manifest.asset.gitBlobSha1
  });
  const player=adapter.createPlayer(dh57);
  const first=player.applyAtAudioTime(100);
  const applied=player.applyAtAudioTime(600);
  const face=adapter.resolveNode("H_DDS_HighRes");
  const teeth=adapter.resolveNode("h_TeethDown");
  assert.equal(first.appliedNodeCount,2);
  assert.equal(applied.appliedNodeCount,2);
  assert.equal(applied.sourceAudioSha256,sha);
  assert.equal(face.morphTargetInfluences[1],0);
  assert.equal(teeth.morphTargetInfluences[13],0);
  assert.equal(face.morphTargetInfluences[3],1);
  assert.equal(teeth.morphTargetInfluences[15],1);
  assert.equal(face.morphTargetInfluences.length,65);
  assert.equal(teeth.morphTargetInfluences.length,31);
});
