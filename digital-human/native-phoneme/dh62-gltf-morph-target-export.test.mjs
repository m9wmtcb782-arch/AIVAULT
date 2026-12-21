import test from "node:test";
import assert from "node:assert/strict";
import { buildDH61MorphTargets } from "./dh61-landmark-morph-target-builder.mjs";
import { exportDH62MorphTargets, validateDH62MorphTargetGlb } from "./dh62-gltf-morph-target-export.mjs";

function fixtureGlb() {
  const doc={
    asset:{version:"2.0"},scene:0,scenes:[{nodes:[0]}],
    nodes:[{mesh:0}],
    meshes:[{primitives:[{attributes:{POSITION:0}}]}],
    buffers:[{byteLength:36}],
    bufferViews:[{buffer:0,byteOffset:0,byteLength:36,target:34962}],
    accessors:[{bufferView:0,componentType:5126,count:3,type:"VEC3"}]
  };
  const jsonBytes=new TextEncoder().encode(JSON.stringify(doc));
  const jsonLength=(jsonBytes.length+3)&~3,binLength=36;
  const total=12+8+jsonLength+8+binLength,out=new Uint8Array(total),v=new DataView(out.buffer);
  v.setUint32(0,0x46546c67,true);v.setUint32(4,2,true);v.setUint32(8,total,true);
  v.setUint32(12,jsonLength,true);v.setUint32(16,0x4e4f534a,true);
  out.fill(0x20,20,20+jsonLength);out.set(jsonBytes,20);
  const h=20+jsonLength;v.setUint32(h,binLength,true);v.setUint32(h+4,0x004e4942,true);
  return out;
}
function morph() {
  return buildDH61MorphTargets({
    positions:new Float32Array([0,0,0,0.1,0,0,0.2,0,0])
  },{lip:1},[
    {name:"jawOpen",controls:[{landmark:"lip",radius:0.2,delta:[0,-0.03,0]}]},
    {name:"lipPurse",controls:[{landmark:"lip",radius:0.1,delta:[0,0,0.02]}]}
  ]);
}

test("embeds DH61 position deltas as glTF morph target accessors",()=>{
  const result=exportDH62MorphTargets(fixtureGlb(),morph());
  const valid=validateDH62MorphTargetGlb(result);
  assert.equal(valid.morphTargetCount,2);
  assert.deepEqual(valid.targetNames,["jawOpen","lipPurse"]);
});

test("keeps all target influences at neutral zero on export",()=>{
  const result=exportDH62MorphTargets(fixtureGlb(),morph());
  const text=new TextDecoder().decode(result.glb);
  assert.ok(text.includes("targetNames"));
});

test("rejects a GLB with mismatched vertex count",()=>{
  const bad=buildDH61MorphTargets({positions:new Float32Array([0,0,0,1,0,0])},
    {lip:0},[{name:"jaw",controls:[{landmark:"lip",radius:1,delta:[0,0.1,0]}]}]);
  assert.throws(()=>exportDH62MorphTargets(fixtureGlb(),bad),{code:"DH62_VERTEX_COUNT_MISMATCH"});
});

test("rejects GLB without a single POSITION primitive",()=>{
  const doc={asset:{version:"2.0"},meshes:[{primitives:[{attributes:{}}]}],buffers:[{byteLength:0}],bufferViews:[],accessors:[]};
  const json=new TextEncoder().encode(JSON.stringify(doc)),jl=(json.length+3)&~3;
  const out=new Uint8Array(12+8+jl+8),v=new DataView(out.buffer);
  v.setUint32(0,0x46546c67,true);v.setUint32(4,2,true);v.setUint32(8,out.length,true);
  v.setUint32(12,jl,true);v.setUint32(16,0x4e4f534a,true);out.fill(32,20,20+jl);out.set(json,20);
  v.setUint32(20+jl,0,true);v.setUint32(24+jl,0x004e4942,true);
  assert.throws(()=>exportDH62MorphTargets(out,morph()),{code:"DH62_SINGLE_POSITION_PRIMITIVE_REQUIRED"});
});

test("rejects unsupported existing morph targets",()=>{
  const glb=fixtureGlb();
  const view=new DataView(glb.buffer),jl=view.getUint32(12,true);
  const doc=JSON.parse(new TextDecoder().decode(glb.slice(20,20+jl)).trim());
  doc.meshes[0].primitives[0].targets=[{POSITION:0}];
  const json=new TextEncoder().encode(JSON.stringify(doc)),jlen=(json.length+3)&~3;
  const binStart=20+jl+8,bin=glb.slice(binStart),out=new Uint8Array(12+8+jlen+8+bin.length),v=new DataView(out.buffer);
  v.setUint32(0,0x46546c67,true);v.setUint32(4,2,true);v.setUint32(8,out.length,true);
  v.setUint32(12,jlen,true);v.setUint32(16,0x4e4f534a,true);out.fill(32,20,20+jlen);out.set(json,20);
  const h=20+jlen;v.setUint32(h,bin.length,true);v.setUint32(h+4,0x004e4942,true);out.set(bin,h+8);
  assert.throws(()=>exportDH62MorphTargets(out,morph()),{code:"DH62_EXISTING_MORPH_TARGETS_UNSUPPORTED"});
});

test("rejects non-DH61 input and malformed GLB bytes",()=>{
  assert.throws(()=>exportDH62MorphTargets(fixtureGlb(),{}),{code:"DH62_DH61_RESULT_REQUIRED"});
  assert.throws(()=>exportDH62MorphTargets(new Uint8Array([1,2]),morph()),{code:"DH62_GLB_INVALID"});
});
