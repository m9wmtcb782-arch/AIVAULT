import test from "node:test";
import assert from "node:assert/strict";
import {exportDH71MorphWeightAnimation,validateDH71MorphWeightAnimation} from "./dh71-gltf-morph-weight-animation.mjs";

function makeGlb() {
  const doc={asset:{version:"2.0"},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],
    meshes:[{primitives:[{attributes:{POSITION:0},targets:[{POSITION:1},{POSITION:2}]}],
      weights:[0,0],extras:{targetNames:["jawOpen","lipPurse"]}}],
    buffers:[{byteLength:36}],bufferViews:[{buffer:0,byteOffset:0,byteLength:36}],
    accessors:[{bufferView:0,componentType:5126,count:3,type:"VEC3"},
      {bufferView:0,componentType:5126,count:3,type:"VEC3"},
      {bufferView:0,componentType:5126,count:3,type:"VEC3"}]};
  const encoded=new TextEncoder().encode(JSON.stringify(doc)),jl=(encoded.length+3)&~3;
  const out=new Uint8Array(12+8+jl+8+36),v=new DataView(out.buffer);
  v.setUint32(0,0x46546c67,true);v.setUint32(4,2,true);v.setUint32(8,out.length,true);
  v.setUint32(12,jl,true);v.setUint32(16,0x4e4f534a,true);
  out.fill(0x20,20,20+jl);out.set(encoded,20);
  const h=20+jl;v.setUint32(h,36,true);v.setUint32(h+4,0x004e4942,true);
  return out;
}
const timeline=()=>({schema:"test.timeline",durationSeconds:1,tracks:[
  {channel:"AA",keyframes:[{time:0,weight:0},{time:1,weight:1}]},
  {channel:"MBP",keyframes:[{time:0,weight:0.2},{time:1,weight:0.4}]}
]});
const mapping={AA:"jawOpen",MBP:"lipPurse"};

test("exports standard glTF weights animation with flattened scalar output",()=>{
  const result=exportDH71MorphWeightAnimation(makeGlb(),timeline(),mapping);
  const valid=validateDH71MorphWeightAnimation(result);
  assert.equal(valid.valid,true);
  assert.equal(valid.animationPath,"weights");
  assert.equal(valid.keyframeCount,2);
  assert.equal(valid.morphTargetCount,2);
});
test("preserves target names and adds one weights animation channel",()=>{
  const result=exportDH71MorphWeightAnimation(makeGlb(),timeline(),mapping);
  const text=new TextDecoder().decode(result.glb);
  assert.ok(text.includes("AIVAULT_Facial_Morph_Weights"));
  assert.ok(text.includes('"path":"weights"'));
  assert.ok(text.includes("jawOpen"));
});
test("writes glTF-required min/max bounds for animation input timestamps",()=>{
  const result=exportDH71MorphWeightAnimation(makeGlb(),timeline(),mapping);
  const text=new TextDecoder().decode(result.glb);
  assert.ok(text.includes('"min":[0]'));
  assert.ok(text.includes('"max":[1]'));
});
test("supports fractional durations after float32 timestamp encoding",()=>{
  const t=timeline();t.durationSeconds=1.23456789;
  for(const track of t.tracks) track.keyframes[1].time=t.durationSeconds;
  const result=exportDH71MorphWeightAnimation(makeGlb(),t,mapping);
  assert.equal(validateDH71MorphWeightAnimation(result).valid,true);
});
test("rejects unmapped channels and invalid keyframe ordering",()=>{
  assert.throws(()=>exportDH71MorphWeightAnimation(makeGlb(),timeline(),{AA:"jawOpen"}),{code:"DH71_CHANNEL_TARGET_UNMAPPED"});
  const bad=timeline();bad.tracks[0].keyframes.reverse();
  assert.throws(()=>exportDH71MorphWeightAnimation(makeGlb(),bad,mapping),{code:"DH71_KEYFRAME_INVALID"});
});
test("clamps overlapping channel contributions to one",()=>{
  const t=timeline();t.tracks[1].channel="AA";
  const result=exportDH71MorphWeightAnimation(makeGlb(),t,{AA:"jawOpen"});
  assert.equal(validateDH71MorphWeightAnimation(result).valid,true);
});
test("rejects a GLB without morph targets",()=>{
  const glb=makeGlb(),v=new DataView(glb.buffer),jl=v.getUint32(12,true);
  const doc=JSON.parse(new TextDecoder().decode(glb.slice(20,20+jl)).trim());
  delete doc.meshes[0].primitives[0].targets;
  const json=new TextEncoder().encode(JSON.stringify(doc)),len=(json.length+3)&~3;
  const bin=glb.slice(20+jl+8),out=new Uint8Array(12+8+len+8+bin.length),w=new DataView(out.buffer);
  w.setUint32(0,0x46546c67,true);w.setUint32(4,2,true);w.setUint32(8,out.length,true);
  w.setUint32(12,len,true);w.setUint32(16,0x4e4f534a,true);out.fill(32,20,20+len);out.set(json,20);
  const h=20+len;w.setUint32(h,bin.length,true);w.setUint32(h+4,0x004e4942,true);out.set(bin,h+8);
  assert.throws(()=>exportDH71MorphWeightAnimation(out,timeline(),mapping),{code:"DH71_DH62_MORPH_TARGET_GLB_REQUIRED"});
});
test("does not mutate the supplied GLB or timeline",()=>{
  const glb=makeGlb(),t=timeline(),before=[...glb],timelineBefore=JSON.stringify(t);
  exportDH71MorphWeightAnimation(glb,t,mapping);
  assert.deepEqual([...glb],before);assert.equal(JSON.stringify(t),timelineBefore);
});
