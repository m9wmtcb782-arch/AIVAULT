import test from "node:test";
import assert from "node:assert/strict";
import {inspectDH63MorphCompatibility,createDH63Selection} from "./dh63-morph-compatibility.mjs";
const timeline={schema:"aivault.dh51.performance-timeline.v1",tracks:[{trackId:"face.mouth.viseme",events:[
 {viseme:"OPEN",status:"READY"},{viseme:"ROUND",status:"READY"},{viseme:"UNKNOWN",status:"REQUIRES_REVIEW"}
]}]};
function scene(){
 const a={name:"Body",morphTargetDictionary:{blink:0},morphTargetInfluences:[0],children:[]};
 const b={name:"Head",morphTargetDictionary:{jawOpen:0,lipRound:1},morphTargetInfluences:[0,0],children:[]};
 return {scene:{children:[a,{children:[b]}]}};
}
test("inspects multiple morph meshes and only requires READY visemes",()=>{
 const r=inspectDH63MorphCompatibility(scene(),timeline,{OPEN:"jawOpen",ROUND:"lipRound"});
 assert.equal(r.meshCount,2);assert.deepEqual(r.requiredVisemes,["OPEN","ROUND"]);
 assert.equal(r.meshes[0].ready,false);assert.equal(r.meshes[1].ready,true);
});
test("returns explicit mesh index and map for compatible mesh",()=>{
 const r=inspectDH63MorphCompatibility(scene(),timeline,{OPEN:"jawOpen",ROUND:"lipRound"});
 assert.deepEqual(createDH63Selection(r,1),{meshIndex:1,meshName:"Head",visemeToMorphTarget:{OPEN:"jawOpen",ROUND:"lipRound"}});
});
test("never guesses semantic target names",()=>{
 const r=inspectDH63MorphCompatibility(scene(),timeline,{});
 assert.equal(r.status,"REQUIRES_MAPPING_OR_REVIEW");
 assert.equal(r.meshes[1].checks[0].status,"MAPPING_REQUIRED");
 assert.throws(()=>createDH63Selection(r,1),/NOT_COMPATIBLE/);
});
test("rejects invalid mesh selection and malformed inputs",()=>{
 const r=inspectDH63MorphCompatibility(scene(),timeline,{OPEN:"jawOpen",ROUND:"lipRound"});
 assert.throws(()=>createDH63Selection(r,2),/INDEX_INVALID/);
 assert.throws(()=>inspectDH63MorphCompatibility(null,timeline,{}),/SCENE_REQUIRED/);
 assert.throws(()=>inspectDH63MorphCompatibility(scene(),{},{}),/TIMELINE_REQUIRED/);
});

test("uses Three Object3D traverse callback without duplicating child meshes",()=>{
 const head={name:"Head",morphTargetDictionary:{jawOpen:0},morphTargetInfluences:[0],children:[]};
 const root={children:[head],traverse(fn){fn(this);fn(head)}};
 const r=inspectDH63MorphCompatibility({scene:root}, {schema:timeline.schema,tracks:[{trackId:"face.mouth.viseme",events:[{viseme:"OPEN",status:"READY"}]}]}, {OPEN:"jawOpen"});
 assert.equal(r.meshCount,1);assert.equal(r.meshes[0].meshIndex,0);assert.equal(r.meshes[0].ready,true);
});
