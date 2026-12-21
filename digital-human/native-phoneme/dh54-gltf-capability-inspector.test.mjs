import test from "node:test";
import assert from "node:assert/strict";
import {inspectDH54GltfAsset,createDH54ExplicitVisemeMap} from "./dh54-gltf-capability-inspector.mjs";
function fixture(){
 const head={name:"HeadMesh",isMesh:true,isSkinnedMesh:true,
  morphTargetDictionary:{mouthOpen:0,mouthPucker:1,viseme_aa:2,smile:3},
  morphTargetInfluences:[0,0,0,0],children:[]};
 const body={name:"BodyMesh",isMesh:true,morphTargetDictionary:{},morphTargetInfluences:[],children:[]};
 const root={name:"Root",children:[head,body,{name:"Hips",isBone:true,children:[{name:"Head",isBone:true,children:[]}]}]};
 return {scene:root,animations:[{name:"Idle"},{name:"Face_LipSync"}]};
}
test("inspects meshes, skeleton, clips and existing morph target names",()=>{
 const report=inspectDH54GltfAsset(fixture());
 assert.equal(report.meshCount,2);assert.equal(report.skinnedMeshCount,1);
 assert.equal(report.boneCount,2);assert.equal(report.animationClipCount,2);
 assert.equal(report.hasMorphTargets,true);
 assert.equal(report.facialAnimationClipNames[0],"Face_LipSync");
});
test("offers exact normalized aliases only as suggestions",()=>{
 const report=inspectDH54GltfAsset(fixture());
 assert.deepEqual(report.meshes[0].suggestions.OPEN,[{name:"mouthOpen",index:0}]);
 assert.deepEqual(report.meshes[0].suggestions.ROUND,[{name:"mouthPucker",index:1}]);
 assert.deepEqual(report.meshes[0].suggestions.CLOSED,[]);
});
test("requires explicit caller approval before creating viseme map",()=>{
 const report=inspectDH54GltfAsset(fixture());
 assert.throws(()=>createDH54ExplicitVisemeMap(report,"HeadMesh",[]),/APPROVED_MAP_REQUIRED/);
 const map=createDH54ExplicitVisemeMap(report,"HeadMesh",[
  {viseme:"OPEN",morphTarget:"mouthOpen"},{viseme:"ROUND",morphTarget:"mouthPucker"}]);
 assert.equal(map.approval,"CALLER_CONFIRMED");assert.equal(map.mapping.OPEN.index,0);
});
test("rejects targets from another mesh and duplicate viseme entries",()=>{
 const report=inspectDH54GltfAsset(fixture());
 assert.throws(()=>createDH54ExplicitVisemeMap(report,"BodyMesh",[
  {viseme:"OPEN",morphTarget:"mouthOpen"}]),/APPROVED_TARGET_INVALID/);
 assert.throws(()=>createDH54ExplicitVisemeMap(report,"HeadMesh",[
  {viseme:"OPEN",morphTarget:"mouthOpen"},{viseme:"OPEN",morphTarget:"smile"}]),/DUPLICATE_VISEME/);
});
test("clearly reports a rigged model that has no face morph targets",()=>{
 const gltf={scene:{name:"Root",children:[{name:"Body",isSkinnedMesh:true,
  morphTargetDictionary:{},morphTargetInfluences:[],children:[]}]},animations:[{name:"Walk"}]};
 const report=inspectDH54GltfAsset(gltf);
 assert.equal(report.boneCount,0);assert.equal(report.hasMorphTargets,false);
 assert.equal(report.facialCapability,"NOT_PRESENT_IN_INSPECTED_GLTF");
 assert.equal(report.status,"NO_MORPH_TARGETS_FOUND");
});
test("validates GLTF scene and rejects malformed target indices",()=>{
 assert.throws(()=>inspectDH54GltfAsset({}),/GLTF_SCENE_REQUIRED/);
 const gltf={scene:{children:[{name:"Head",isMesh:true,
  morphTargetDictionary:{bad:4},morphTargetInfluences:[0],children:[]}]},animations:[]};
 const report=inspectDH54GltfAsset(gltf);
 assert.equal(report.meshes[0].targets[0].valid,false);
 assert.deepEqual(report.meshes[0].suggestions,{});
});
