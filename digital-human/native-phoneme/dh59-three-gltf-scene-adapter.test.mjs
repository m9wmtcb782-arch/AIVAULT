import test from "node:test";
import assert from "node:assert/strict";
import {createDH59ThreeGltfSceneAdapter} from "./dh59-three-gltf-scene-adapter.mjs";
import {createDH57GltfMorphTimeline} from "./dh57-gltf-morph-target-adapter.mjs";
import {readFileSync} from "node:fs";
const manifest=JSON.parse(readFileSync(new URL("./dh57-dark-star-model-manifest.json",import.meta.url),"utf8"));
const bindings=JSON.parse(readFileSync(new URL("./dh57-dark-star-channel-bindings.json",import.meta.url),"utf8"));
const sha=manifest.asset.gitBlobSha1;
function mockGltf(){
 const make=(spec)=>({name:spec.nodeId,isMesh:true,morphTargetDictionary:Object.fromEntries(spec.morphTargets.map(t=>[t.name,t.index])),morphTargetInfluences:spec.morphTargets.map(t=>t.defaultWeight)});
 const objects=manifest.nodes.map(make);
 return {scene:{traverse(fn){objects.forEach(fn);}}};
}
test("binds the actual named GLTF morph meshes and verifies all Dark Star target indices",()=>{
 const adapter=createDH59ThreeGltfSceneAdapter({gltf:mockGltf(),modelManifest:manifest,channelBindings:bindings.bindings,assetGitBlobSha1:sha});
 assert.equal(adapter.resolvedNodeCount,2);assert.equal(adapter.verifiedBindingCount,96);
 assert.equal(adapter.resolveNode("H_DDS_HighRes").morphTargetInfluences.length,65);
 assert.equal(adapter.resolveNode("h_TeethDown").morphTargetInfluences.length,31);
});
test("rejects an asset fingerprint mismatch and absent morph meshes",()=>{
 assert.throws(()=>createDH59ThreeGltfSceneAdapter({gltf:mockGltf(),modelManifest:manifest,channelBindings:bindings.bindings,assetGitBlobSha1:"0".repeat(40)}),/ASSET_FINGERPRINT_MISMATCH/);
 const gltf={scene:{traverse(fn){fn({name:"H_DDS_HighRes",isMesh:false});}}};
 assert.throws(()=>createDH59ThreeGltfSceneAdapter({gltf,modelManifest:manifest,channelBindings:bindings.bindings,assetGitBlobSha1:sha}),/MORPH_MESH_NOT_FOUND/);
});
test("rejects dictionary index/name drift and duplicate node names",()=>{
 const bad=mockGltf();bad.scene.traverse(object=>{
  if(object.name==="H_DDS_HighRes")object.morphTargetDictionary["h_expressions.AE_AA_h"]=4;
 });
 assert.throws(()=>createDH59ThreeGltfSceneAdapter({gltf:bad,modelManifest:manifest,channelBindings:bindings.bindings,assetGitBlobSha1:sha}),/MORPH_TARGET_NAME_INDEX_MISMATCH/);
 const duplicate=mockGltf();
 const originalTraverse=duplicate.scene.traverse.bind(duplicate.scene);
 duplicate.scene.traverse=callback=>{
  originalTraverse(callback);
  callback({name:"H_DDS_HighRes",isMesh:true,morphTargetDictionary:{},morphTargetInfluences:[]});
 };
 assert.throws(()=>createDH59ThreeGltfSceneAdapter({gltf:duplicate,modelManifest:manifest,channelBindings:bindings.bindings,assetGitBlobSha1:sha}),/DUPLICATE_SCENE_NODE_NAME/);
});
test("connects DH57 frame output to the loaded scene morph influence arrays",()=>{
 const adapter=createDH59ThreeGltfSceneAdapter({gltf:mockGltf(),modelManifest:manifest,channelBindings:bindings.bindings,assetGitBlobSha1:sha});
 const controls=Object.fromEntries(bindings.bindings.map(b=>[b.channel,.75]));
 const timeline=createDH57GltfMorphTimeline({faceControlTimeline:{sourceAudioSha256:"b".repeat(64),durationMs:1000,frameRate:24,frames:Array.from({length:24},(_,i)=>({frameIndex:i,timeMs:i*1000/24,controls}))},modelManifest:manifest,channelBindings:bindings.bindings});
 const result=adapter.applyFrame({timeline,audioTimeMs:500});
 assert.equal(result.appliedNodeCount,2);
 assert.equal(adapter.resolveNode("H_DDS_HighRes").morphTargetInfluences[0],.75);
 assert.equal(adapter.resolveNode("h_TeethDown").morphTargetInfluences[12],.75);
});


test("routes bilabial closure controls to verified upper/lower lip and teeth targets",()=>{
 const adapter=createDH59ThreeGltfSceneAdapter({gltf:mockGltf(),modelManifest:manifest,channelBindings:bindings.bindings,assetGitBlobSha1:sha});
 const controls=Object.fromEntries(bindings.bindings.map(b=>[
  b.channel,b.channel==="face_mpb_up"||b.channel==="face_mpb_down"||b.channel==="teeth_mpb"?0.8:0
 ]));
 const timeline=createDH57GltfMorphTimeline({
  faceControlTimeline:{sourceAudioSha256:"f".repeat(64),durationMs:1000,frameRate:24,
   frames:Array.from({length:24},(_,i)=>({frameIndex:i,timeMs:i*1000/24,controls}))},
  modelManifest:manifest,channelBindings:bindings.bindings
 });
 adapter.applyFrame({timeline,audioTimeMs:250});
 const face=adapter.resolveNode("H_DDS_HighRes");
 const teeth=adapter.resolveNode("h_TeethDown");
 assert.equal(face.morphTargetInfluences[10],0.8);
 assert.equal(face.morphTargetInfluences[11],0.8);
 assert.equal(teeth.morphTargetInfluences[22],0.8);
});

test("rejects a DH-57 timeline whose morph binding names drift from the loaded model",()=>{
 const adapter=createDH59ThreeGltfSceneAdapter({gltf:mockGltf(),modelManifest:manifest,channelBindings:bindings.bindings,assetGitBlobSha1:sha});
 const controls=Object.fromEntries(bindings.bindings.map(b=>[b.channel,.2]));
 const timeline=createDH57GltfMorphTimeline({faceControlTimeline:{sourceAudioSha256:"c".repeat(64),durationMs:1000,frameRate:24,frames:Array.from({length:24},(_,i)=>({frameIndex:i,timeMs:i*1000/24,controls}))},modelManifest:manifest,channelBindings:bindings.bindings});
 timeline.bindings[0].targetName="unverified_target";
 assert.throws(()=>adapter.createPlayer(timeline),/TIMELINE_BINDING_NOT_IN_MANIFEST/);
});
