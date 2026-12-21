import test from "node:test";
import assert from "node:assert/strict";
import {auditDH64LoadedAvatar} from "./dh64-loaded-avatar-audit.mjs";
const timeline={schema:"aivault.dh51.performance-timeline.v1",tracks:[{trackId:"face.mouth.viseme",events:[
 {viseme:"OPEN",startMs:0,endMs:100,blendInMs:0,blendOutMs:0,status:"READY"}
]}]};
function fixture({name="Head",targetNames=["jawOpen"],sourceName=name,sourceNames=targetNames}={}){
 const mesh={name,morphTargetDictionary:Object.fromEntries(targetNames.map((n,i)=>[n,i])),morphTargetInfluences:targetNames.map(()=>0),children:[]};
 const scene={children:[mesh]};
 const parser={json:{asset:{version:"2.0"},meshes:[{name:sourceName,primitives:[{targets:sourceNames.map(()=>({POSITION:0}))}],extras:{targetNames:sourceNames}}],
  nodes:[{name:sourceName,mesh:0}],scenes:[{nodes:[0]}],scene:0}};
 return {gltf:{scene,parser},mesh};
}
test("correlates loaded runtime mesh with source glTF and explicit mapping",()=>{
 const {gltf}=fixture();
 const r=auditDH64LoadedAvatar(gltf,timeline,{OPEN:"jawOpen"});
 assert.equal(r.status,"SOURCE_RUNTIME_AND_MAPPING_MATCH");
 assert.equal(r.correlation.matches.length,1);
 assert.equal(r.correlation.matches[0].targetNamesMatch,true);
});
test("does not guess viseme mapping when target mapping is absent",()=>{
 const {gltf}=fixture();
 const r=auditDH64LoadedAvatar(gltf,timeline,{});
 assert.equal(r.status,"RUNTIME_MORPH_MAPPING_REQUIRED");
});
test("flags source/runtime target-name disagreement",()=>{
 const {gltf}=fixture({targetNames:["jawOpen"],sourceNames:["mouthOpen"]});
 const r=auditDH64LoadedAvatar(gltf,timeline,{OPEN:"jawOpen"});
 assert.equal(r.status,"SOURCE_RUNTIME_CORRELATION_REQUIRES_REVIEW");
 assert.equal(r.correlation.matches[0].targetNamesMatch,false);
});
test("flags duplicate source node names as ambiguous",()=>{
 const {gltf}=fixture();
 gltf.parser.json.nodes.push({name:"Head",mesh:0});
 gltf.parser.json.scenes[0].nodes.push(1);
 const r=auditDH64LoadedAvatar(gltf,timeline,{OPEN:"jawOpen"});
 assert.equal(r.status,"SOURCE_RUNTIME_CORRELATION_REQUIRES_REVIEW");
 assert.equal(r.correlation.ambiguous.length,1);
});
test("reports runtime-only audit when source JSON is unavailable",()=>{
 const {gltf}=fixture();delete gltf.parser;
 const r=auditDH64LoadedAvatar(gltf,timeline,{OPEN:"jawOpen"});
 assert.equal(r.status,"RUNTIME_ONLY_SOURCE_JSON_UNAVAILABLE");
 assert.equal(r.source,null);
});
test("rejects missing loaded GLTF scene",()=>{
 assert.throws(()=>auditDH64LoadedAvatar({},timeline,{}),/LOADED_GLTF_REQUIRED/);
});
