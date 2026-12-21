import test from "node:test";
import assert from "node:assert/strict";
import {deformDH60GlbPrimitive} from "./dh60-glb-primitive-deformer.mjs";
const MAGIC=0x46546c67,JSON_TYPE=0x4e4f534a,BIN_TYPE=0x004e4942;
function fixture(){
 const base=new Float32Array([0,0,0,1,1,1]),delta=new Float32Array([.1,.2,.3,-.1,-.2,-.3]);
 const bin=new Uint8Array(base.byteLength+delta.byteLength);bin.set(new Uint8Array(base.buffer));bin.set(new Uint8Array(delta.buffer),base.byteLength);
 const json={asset:{version:"2.0"},buffers:[{byteLength:bin.length}],
  bufferViews:[{buffer:0,byteOffset:0,byteLength:base.byteLength},{buffer:0,byteOffset:base.byteLength,byteLength:delta.byteLength}],
  accessors:[{bufferView:0,componentType:5126,count:2,type:"VEC3"},{bufferView:1,componentType:5126,count:2,type:"VEC3"}],
  meshes:[{name:"Head",primitives:[{attributes:{POSITION:0},targets:[{POSITION:1}]}]}]};
 const jb=new TextEncoder().encode(JSON.stringify(json)),jl=Math.ceil(jb.length/4)*4,bl=Math.ceil(bin.length/4)*4,total=12+8+jl+8+bl;
 const out=new Uint8Array(total),v=new DataView(out.buffer);v.setUint32(0,MAGIC,true);v.setUint32(4,2,true);v.setUint32(8,total,true);
 v.setUint32(12,jl,true);v.setUint32(16,JSON_TYPE,true);out.fill(32,20,20+jl);out.set(jb,20);
 const p=20+jl;v.setUint32(p,bl,true);v.setUint32(p+4,BIN_TYPE,true);out.set(bin,p+8);return out;
}
test("decodes base geometry and applies explicit morph weight end to end",()=>{
 const r=deformDH60GlbPrimitive(fixture(),{meshIndex:0,primitiveIndex:0,weights:{0:.5}});
 assert.equal(r.status,"GLB_PRIMITIVE_DEFORMED_CPU");assert.equal(r.vertexCount,2);
 for(const [i,want] of [.05,.1,.15,.95,.9,.85].entries())assert.ok(Math.abs(r.positions[i]-want)<1e-6);
 assert.deepEqual(r.appliedTargets,[{targetIndex:0,weight:.5}]);
});
test("zero weights preserve original base mesh",()=>{
 const r=deformDH60GlbPrimitive(fixture(),{meshIndex:0,primitiveIndex:0});
 assert.deepEqual([...r.positions],[0,0,0,1,1,1]);assert.equal(r.appliedTargets.length,0);
});
test("rejects missing primitive selectors and absent primitive",()=>{
 const bytes=fixture();assert.throws(()=>deformDH60GlbPrimitive(bytes),/MESH_INDEX_REQUIRED/);
 assert.throws(()=>deformDH60GlbPrimitive(bytes,{meshIndex:9,primitiveIndex:0}),/BASE_PRIMITIVE_NOT_FOUND/);
});
test("rejects weights outside the selected primitive target set",()=>{
 assert.throws(()=>deformDH60GlbPrimitive(fixture(),{meshIndex:0,primitiveIndex:0,weights:{1:.5}}),/UNKNOWN_TARGET_WEIGHT/);
});
