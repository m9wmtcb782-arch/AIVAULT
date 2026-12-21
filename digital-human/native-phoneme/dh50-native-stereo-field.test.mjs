import test from "node:test";
import assert from "node:assert/strict";
import {decomposeDH50Stereo,reconstructDH50Stereo,DH50_SCHEMA} from "./dh50-native-stereo-field.mjs";
const hash="c".repeat(64);
function stereo(seconds=1,sr=16000){
 const n=Math.floor(seconds*sr),left=new Float32Array(n),right=new Float32Array(n);
 for(let i=0;i<n;i++){
  const t=i/sr,center=.35*Math.sin(2*Math.PI*220*t),side=.2*Math.sin(2*Math.PI*440*t);
  left[i]=center+side;right[i]=center-side;
 }
 return {left,right,sr};
}

test("decomposes center and side components and preserves source provenance",()=>{
 const x=stereo(),out=decomposeDH50Stereo(x.left,x.right,{sampleRate:x.sr,sourceAudioSha256:hash});
 assert.equal(out.schema,DH50_SCHEMA);
 assert.equal(out.sourceAudioSha256,hash);
 assert.ok(out.diagnostics.midEnergyShare>out.diagnostics.sideEnergyShare);
 assert.ok(out.frames.length>5);
});

test("reconstructs original left and right signals within Float32 tolerance",()=>{
 const x=stereo(),out=decomposeDH50Stereo(x.left,x.right,{sampleRate:x.sr,sourceAudioSha256:hash});
 const rebuilt=reconstructDH50Stereo(out.centerMid,out.sideDifference);
 for(let i=0;i<x.left.length;i++){
  assert.ok(Math.abs(rebuilt.left[i]-x.left[i])<1e-6);
  assert.ok(Math.abs(rebuilt.right[i]-x.right[i])<1e-6);
 }
});

test("identifies a mono-compatible center signal without claiming it is vocals",()=>{
 const sr=16000,n=sr,left=new Float32Array(n),right=new Float32Array(n);
 for(let i=0;i<n;i++)left[i]=right[i]=.4*Math.sin(2*Math.PI*200*i/sr);
 const out=decomposeDH50Stereo(left,right,{sampleRate:sr,sourceAudioSha256:hash});
 assert.ok(out.diagnostics.midEnergyShare>.999);
 assert.ok(out.diagnostics.sideEnergyShare<.001);
 assert.equal(out.interpretation,"MID_SIDE_STEREO_COMPONENTS_ONLY_NOT_VOCAL_STEMS");
});

test("rejects malformed channels, mismatched lengths and invalid samples",()=>{
 assert.throws(()=>decomposeDH50Stereo([0],[0],{sampleRate:16000,sourceAudioSha256:hash}),e=>e.code==="DH50_STEREO_FLOAT_ARRAYS_REQUIRED");
 assert.throws(()=>decomposeDH50Stereo(new Float32Array(2),new Float32Array(1),{sampleRate:16000,sourceAudioSha256:hash}),e=>e.code==="DH50_CHANNEL_LENGTH_MISMATCH");
 const bad=new Float32Array([0,NaN]);
 assert.throws(()=>decomposeDH50Stereo(bad,new Float32Array(2),{sampleRate:16000,sourceAudioSha256:hash}),e=>e.code==="DH50_PCM_SAMPLE_INVALID");
});

test("requires source provenance and valid analysis configuration",()=>{
 const x=stereo();
 assert.throws(()=>decomposeDH50Stereo(x.left,x.right,{sampleRate:x.sr}),e=>e.code==="DH50_SOURCE_AUDIO_HASH_REQUIRED");
 assert.throws(()=>decomposeDH50Stereo(x.left,x.right,{sampleRate:x.sr,sourceAudioSha256:hash,hopMs:200,frameMs:100}),e=>e.code==="DH50_FRAME_CONFIG_INVALID");
});

test("rejects unsupported mono sample rate and excessive duration",()=>{
 assert.throws(()=>decomposeDH50Stereo(new Float32Array(100),new Float32Array(100),{sampleRate:4000,sourceAudioSha256:hash}),e=>e.code==="DH50_SAMPLE_RATE_INVALID");
 assert.throws(()=>decomposeDH50Stereo(new Float32Array(16000*301),new Float32Array(16000*301),{sampleRate:16000,sourceAudioSha256:hash}),e=>e.code==="DH50_DURATION_LIMIT_EXCEEDED");
});
