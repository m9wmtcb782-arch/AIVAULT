import test from "node:test";
import assert from "node:assert/strict";
import {decodeDH57GlbMorphTargets} from "./dh57-glb-morph-decoder.mjs";
const JSON_TYPE=0x4e4f534a,BIN_TYPE=0x004e4942,MAGIC=0x46546c67;
function makeGlb({targets=[{POSITION:1}],values=[.1,.2,.3,-.1,-.2,-.3],stride=12,binOverride=null}={}){
 const base=new Float32Array([0,0,0,1,1,1]);
 const morph=new Float32Array(values);
 const binRaw=new Uint8Array(base.byteLength+morph.byteLength);
 binRaw.set(new Uint8Array(base.buffer),0);binRaw.set(new Uint8Array(morph.buffer),base.byteLength);
 const bin=binOverride??binRaw;
 const json={asset:{version:"2.0"},buffers:[{byteLength:binRaw.byteLength}],
  bufferViews:[{buffer:0,byteOffset:0,byteLength:base.byteLength},{buffer:0,byteOffset:base.byteLength,byteLength:morph.byteLength,byteStride:stride}],
  accessors:[{bufferView:0,componentType:5126,count:2,type:"VEC3"},{bufferView:1,componentType:5126,count:2,type:"VEC3"}],
  meshes:[{name:"Head",primitives:[{attributes:{POSITION:0},targets}]}]};
 const jsonBytes=new TextEncoder().encode(JSON.stringify(json));
 const jsonLen=Math.ceil(jsonBytes.length/4)*4,binLen=Math.ceil(bin.byteLength/4)*4;
 const total=12+8+jsonLen+8+binLen,bytes=new Uint8Array(total),dv=new DataView(bytes.buffer);
 dv.setUint32(0,MAGIC,true);dv.setUint32(4,2,true);dv.setUint32(8,total,true);
 dv.setUint32(12,jsonLen,true);dv.setUint32(16,JSON_TYPE,true);bytes.fill(0x20,20,20+jsonLen);bytes.set(jsonBytes,20);
 const binHead=20+jsonLen;dv.setUint32(binHead,binLen,true);dv.setUint32(binHead+4,BIN_TYPE,true);bytes.set(bin,binHead+8);
 return {bytes,json,binRaw};
}
test("decodes FLOAT VEC3 morph deltas from embedded BIN chunk",()=>{
 const {bytes}=makeGlb(),r=decodeDH57GlbMorphTargets(bytes);
 assert.equal(r.status,"BINARY_MORPH_DATA_DECODED");assert.equal(r.decodedMorphAccessorCount,1);
 for(const [i,want] of [.1,.2,.3,-.1,-.2,-.3].entries())assert.ok(Math.abs(r.decoded[0].values[i]-want)<1e-6);
 assert.ok(Math.abs(r.decoded[0].min[0]+.1)<1e-6);assert.ok(Math.abs(r.decoded[0].max[2]-.3)<1e-6);
});
test("rejects missing BIN chunk",()=>{
 const {bytes}=makeGlb();const jsonEnd=20+new DataView(bytes.buffer).getUint32(12,true);
 const onlyJson=bytes.slice(0,jsonEnd);new DataView(onlyJson.buffer).setUint32(8,onlyJson.length,true);
 assert.throws(()=>decodeDH57GlbMorphTargets(onlyJson),/BIN_CHUNK_MISSING/);
});
test("rejects external buffers and sparse accessors",()=>{
 const a=makeGlb();a.json.buffers[0].uri="external.bin";
 const b=makeGlb();b.json.accessors[1].sparse={count:1};
 assert.throws(()=>decodeDH57GlbMorphTargets(makeGlbWithJson(a.json,a.binRaw)),/EMBEDDED_BUFFER_REQUIRED/);
 assert.throws(()=>decodeDH57GlbMorphTargets(makeGlbWithJson(b.json,b.binRaw)),/SPARSE_ACCESSOR_UNSUPPORTED/);
});
function makeGlbWithJson(json,bin){
 const base=makeGlb(),enc=new TextEncoder().encode(JSON.stringify(json)),jl=Math.ceil(enc.length/4)*4,bl=Math.ceil(bin.length/4)*4,total=12+8+jl+8+bl;
 const out=new Uint8Array(total),v=new DataView(out.buffer);v.setUint32(0,MAGIC,true);v.setUint32(4,2,true);v.setUint32(8,total,true);v.setUint32(12,jl,true);v.setUint32(16,JSON_TYPE,true);out.fill(32,20,20+jl);out.set(enc,20);const p=20+jl;v.setUint32(p,bl,true);v.setUint32(p+4,BIN_TYPE,true);out.set(bin,p+8);return out;
}
test("enforces total decoded component budget",()=>{
 const {bytes}=makeGlb();assert.throws(()=>decodeDH57GlbMorphTargets(bytes,{maxDecodedComponents:3}),/TOTAL_COMPONENT_LIMIT/);
});
test("rejects malformed GLB headers and invalid buffer lengths",()=>{
 const {bytes}=makeGlb();const bad=bytes.slice();new DataView(bad.buffer).setUint32(0,0,true);
 assert.throws(()=>decodeDH57GlbMorphTargets(bad),/MAGIC_INVALID/);
 const x=makeGlb();x.json.buffers[0].byteLength=999;
 assert.throws(()=>decodeDH57GlbMorphTargets(makeGlbWithJson(x.json,x.binRaw)),/BIN_BUFFER_LENGTH_INVALID/);
});
test("rejects non-finite morph values and malformed input",()=>{
 const values=new Float32Array([NaN,0,0,0,0,0]);const {json,binRaw}=makeGlb();
 const raw=new Uint8Array(binRaw.length);raw.set(new Uint8Array(binRaw.buffer,binRaw.byteOffset,binRaw.byteLength));raw.set(new Uint8Array(values.buffer),24);
 assert.throws(()=>decodeDH57GlbMorphTargets(makeGlbWithJson(json,raw)),/NON_FINITE_MORPH_VALUE/);
 assert.throws(()=>decodeDH57GlbMorphTargets("not bytes"),/BINARY_INPUT_REQUIRED/);
});
test("supports typed array views with byte offsets",()=>{
 const {bytes}=makeGlb(),container=new Uint8Array(bytes.length+8);container.set(bytes,4);
 const r=decodeDH57GlbMorphTargets(container.subarray(4,4+bytes.length));assert.equal(r.decodedVertexCount,2);
});
