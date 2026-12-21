import test from "node:test";
import assert from "node:assert/strict";
import {exportDH73Dh69GlbAnimation,validateDH73Export} from "./dh73-dh69-glb-animation-export.mjs";
const ASSET="a".repeat(40),AUDIO="b".repeat(64);
function makeGlb(){
 const doc={asset:{version:"2.0"},scene:0,scenes:[{nodes:[0,1]}],nodes:[{name:"Face",mesh:0},{name:"Teeth",mesh:1}],
 meshes:[{name:"Face",extras:{targetNames:["jaw","mouth"]},primitives:[{attributes:{POSITION:0},targets:[{POSITION:1},{POSITION:2}]}]},{name:"Teeth",extras:{targetNames:["teeth"]},primitives:[{attributes:{POSITION:3},targets:[{POSITION:4}]}]}],
 buffers:[{byteLength:60}],bufferViews:[{buffer:0,byteOffset:0,byteLength:60}],
 accessors:[0,1,2,3,4].map(()=>({bufferView:0,componentType:5126,count:3,type:"VEC3"}))};
 const enc=new TextEncoder().encode(JSON.stringify(doc)),jl=(enc.length+3)&~3,out=new Uint8Array(12+8+jl+8+60),v=new DataView(out.buffer);
 v.setUint32(0,0x46546c67,true);v.setUint32(4,2,true);v.setUint32(8,out.length,true);v.setUint32(12,jl,true);v.setUint32(16,0x4e4f534a,true);out.fill(32,20,20+jl);out.set(enc,20);const h=20+jl;v.setUint32(h,60,true);v.setUint32(h+4,0x004e4942,true);return out;
}
function fixture(){
 const nodes=[{nodeId:"Face",morphTargets:[{index:0,name:"jaw"},{index:1,name:"mouth"}]},{nodeId:"Teeth",morphTargets:[{index:0,name:"teeth"}]}];
 const frames=[0,100,200].map((timeMs,i)=>({frameIndex:i,timeMs,nodes:[{nodeId:"Face",weights:[i/2,0.2]},{nodeId:"Teeth",weights:[0.1+i/10]}]}));
 const bindings=[{channel:"jawOpen",nodeId:"Face",targetIndex:0,targetName:"jaw"},{channel:"mouth",nodeId:"Face",targetIndex:1,targetName:"mouth"},{channel:"teeth",nodeId:"Teeth",targetIndex:0,targetName:"teeth"}];
 return {schema:"aivault.dh69.reviewed-viseme-morph-timeline.v1",status:"READY_FOR_DH59_SCENE_ADAPTER",morphTimelineReady:true,readyForDH59:true,playbackReady:false,uploaded:false,persisted:false,alignmentStatus:"human_reviewed_complete",sourceAudioSha256:AUDIO,durationMs:200,
 rightsEvidence:{sourceType:"explicit_consent",evidenceRef:"fixture-rights-evidence",usageScope:"inference and evaluation",rightsConfirmed:true,consentConfirmed:true},
 summary:{morphTimelineReady:true,allFramesMapped:true,partialTimeline:false,unmappedPhones:0,unmappedFrames:0},blockedReasons:[],
 mapping:{mappingStatus:"APPROVED_ENTRIES_ONLY",assetGitBlobSha1:ASSET,mappingSetId:"fixture"},
 morphTimeline:{schemaVersion:"1.0.0",method:"DH57_CALLER_VERIFIED_GLTF_MORPH_BINDINGS",rendererApplied:false,glbParsed:false,sourceAudioSha256:AUDIO,durationMs:200,frameRate:30,frameCount:3,bindings,frames}};
}
const manifest={asset:{gitBlobSha1:ASSET},nodes:[{nodeId:"Face",meshName:"Face",morphTargets:[{index:0,name:"jaw"},{index:1,name:"mouth"}]},{nodeId:"Teeth",meshName:"Teeth",morphTargets:[{index:0,name:"teeth"}]}]};
test("exports DH-69 reviewed frames to one standard weights channel per glTF node",()=>{
 const result=exportDH73Dh69GlbAnimation({baseGlb:makeGlb(),dh69Result:fixture(),glbAssetGitBlobSha1:ASSET,modelManifest:manifest});
 const audit=validateDH73Export(result);assert.equal(audit.valid,true);assert.equal(audit.nodeCount,2);assert.equal(audit.channelCount,2);assert.equal(audit.frameCount,3);
 const view=new DataView(result.glb.buffer,result.glb.byteOffset,result.glb.byteLength);
 const jsonLength=view.getUint32(12,true);
 const doc=JSON.parse(new TextDecoder().decode(result.glb.subarray(20,20+jsonLength)).trim());
 const animation=doc.animations.find(item=>item?.extras?.schema==="aivault.dh73.dh69-gltf-animation-export.v1");
 const input=doc.accessors[animation.samplers[0].input];
 assert.deepEqual(input.min,[0]);assert.deepEqual(input.max,[Math.fround(0.2)]);
});
test("preserves valid external glTF buffers while appending animation data to the GLB BIN buffer",()=>{
 const source=makeGlb(),jsonLength=new DataView(source.buffer).getUint32(12,true);
 const doc=JSON.parse(new TextDecoder().decode(source.subarray(20,20+jsonLength)).trim());
 doc.buffers.push({byteLength:4,uri:"data:application/octet-stream;base64,AAAAAA=="});
 const enc=new TextEncoder().encode(JSON.stringify(doc)),jl=(enc.length+3)&~3;
 const out=new Uint8Array(12+8+jl+8+60),v=new DataView(out.buffer);
 v.setUint32(0,0x46546c67,true);v.setUint32(4,2,true);v.setUint32(8,out.length,true);
 v.setUint32(12,jl,true);v.setUint32(16,0x4e4f534a,true);out.fill(32,20,20+jl);out.set(enc,20);
 const h=20+jl;v.setUint32(h,60,true);v.setUint32(h+4,0x004e4942,true);
 const result=exportDH73Dh69GlbAnimation({baseGlb:out,dh69Result:fixture(),glbAssetGitBlobSha1:ASSET,modelManifest:manifest});
 assert.equal(validateDH73Export(result).valid,true);
 const outJsonLength=new DataView(result.glb.buffer).getUint32(12,true);
 const outDoc=JSON.parse(new TextDecoder().decode(result.glb.subarray(20,20+outJsonLength)).trim());
 assert.deepEqual(outDoc.buffers[1],{byteLength:4,uri:"data:application/octet-stream;base64,AAAAAA=="});
});
test("preserves the Dark Star URI-less EXT_meshopt_compression fallback buffer",()=>{
 const source=makeGlb(),jsonLength=new DataView(source.buffer).getUint32(12,true);
 const doc=JSON.parse(new TextDecoder().decode(source.subarray(20,20+jsonLength)).trim());
 const fallback={byteLength:120,extensions:{EXT_meshopt_compression:{fallback:true}}};
 const fallbackView={buffer:1,byteOffset:0,byteLength:120,extensions:{
  EXT_meshopt_compression:{buffer:0,byteOffset:0,byteLength:60,mode:"ATTRIBUTES",byteStride:4,count:15}
 }};
 doc.buffers.push(fallback);doc.bufferViews.push(fallbackView);
 const enc=new TextEncoder().encode(JSON.stringify(doc)),jl=(enc.length+3)&~3;
 const out=new Uint8Array(12+8+jl+8+60),v=new DataView(out.buffer);
 v.setUint32(0,0x46546c67,true);v.setUint32(4,2,true);v.setUint32(8,out.length,true);
 v.setUint32(12,jl,true);v.setUint32(16,0x4e4f534a,true);out.fill(32,20,20+jl);out.set(enc,20);
 const h=20+jl;v.setUint32(h,60,true);v.setUint32(h+4,0x004e4942,true);
 const result=exportDH73Dh69GlbAnimation({baseGlb:out,dh69Result:fixture(),glbAssetGitBlobSha1:ASSET,modelManifest:manifest});
 assert.equal(validateDH73Export(result).valid,true);
 const outJsonLength=new DataView(result.glb.buffer).getUint32(12,true);
 const outDoc=JSON.parse(new TextDecoder().decode(result.glb.subarray(20,20+outJsonLength)).trim());
 assert.deepEqual(outDoc.buffers[1],fallback);
 assert.deepEqual(outDoc.bufferViews[1],fallbackView);
});
test("rejects extra URI-less buffers without the explicit meshopt fallback marker",()=>{
 const source=makeGlb(),jsonLength=new DataView(source.buffer).getUint32(12,true);
 const doc=JSON.parse(new TextDecoder().decode(source.subarray(20,20+jsonLength)).trim());
 doc.buffers.push({byteLength:120});
 const enc=new TextEncoder().encode(JSON.stringify(doc)),jl=(enc.length+3)&~3;
 const out=new Uint8Array(12+8+jl+8+60),v=new DataView(out.buffer);
 v.setUint32(0,0x46546c67,true);v.setUint32(4,2,true);v.setUint32(8,out.length,true);
 v.setUint32(12,jl,true);v.setUint32(16,0x4e4f534a,true);out.fill(32,20,20+jl);out.set(enc,20);
 const h=20+jl;v.setUint32(h,60,true);v.setUint32(h+4,0x004e4942,true);
 assert.throws(()=>exportDH73Dh69GlbAnimation({baseGlb:out,dh69Result:fixture(),glbAssetGitBlobSha1:ASSET,modelManifest:manifest}),{
  code:"DH73_GLB_BUFFER_LAYOUT_INVALID"
 });
});
test("refuses candidate-only or mismatched asset provenance",()=>{
 const bad=fixture();bad.status="BLOCKED_UNMAPPED_PHONES";bad.morphTimelineReady=false;
 assert.throws(()=>exportDH73Dh69GlbAnimation({baseGlb:makeGlb(),dh69Result:bad,glbAssetGitBlobSha1:ASSET,modelManifest:manifest}),{code:"DH73_DH69_APPROVED_RESULT_REQUIRED"});
 assert.throws(()=>exportDH73Dh69GlbAnimation({baseGlb:makeGlb(),dh69Result:fixture(),glbAssetGitBlobSha1:"c".repeat(40),modelManifest:manifest}),{code:"DH73_DH69_APPROVED_RESULT_REQUIRED"});
});
test("rejects missing node, morph layout mismatch and non-monotonic frame time",()=>{
 const f=fixture();f.morphTimeline.frames[1].nodes[0].weights.pop();
 assert.throws(()=>exportDH73Dh69GlbAnimation({baseGlb:makeGlb(),dh69Result:f,glbAssetGitBlobSha1:ASSET,modelManifest:manifest}),{code:"DH73_FRAME_MORPH_COUNT_INVALID_Face"});
 const g=fixture();g.morphTimeline.frames[1].timeMs=0;
 assert.throws(()=>exportDH73Dh69GlbAnimation({baseGlb:makeGlb(),dh69Result:g,glbAssetGitBlobSha1:ASSET,modelManifest:manifest}),{code:"DH73_FRAME_TIME_INVALID"});
});
test("rejects DH-69 output without rights evidence or a complete reviewed summary",()=>{
 const noRights=fixture();noRights.rightsEvidence.consentConfirmed=false;
 assert.throws(()=>exportDH73Dh69GlbAnimation({baseGlb:makeGlb(),dh69Result:noRights,glbAssetGitBlobSha1:ASSET,modelManifest:manifest}),{code:"DH73_DH69_APPROVED_RESULT_REQUIRED"});
 const incomplete=fixture();incomplete.summary.unmappedPhones=1;
 assert.throws(()=>exportDH73Dh69GlbAnimation({baseGlb:makeGlb(),dh69Result:incomplete,glbAssetGitBlobSha1:ASSET,modelManifest:manifest}),{code:"DH73_DH69_APPROVED_RESULT_REQUIRED"});
});
test("rejects GLB morph target names that differ from the reviewed manifest order",()=>{
 const glb=makeGlb();
 const jsonLength=new DataView(glb.buffer).getUint32(12,true);
 const doc=JSON.parse(new TextDecoder().decode(glb.subarray(20,20+jsonLength)).trim());
 doc.meshes[0].extras.targetNames=["mouth","jaw"];
 const enc=new TextEncoder().encode(JSON.stringify(doc)),padded=(enc.length+3)&~3;
 const out=new Uint8Array(12+8+padded+8+60),v=new DataView(out.buffer);
 v.setUint32(0,0x46546c67,true);v.setUint32(4,2,true);v.setUint32(8,out.length,true);
 v.setUint32(12,padded,true);v.setUint32(16,0x4e4f534a,true);out.fill(32,20,20+padded);out.set(enc,20);
 const h=20+padded;v.setUint32(h,60,true);v.setUint32(h+4,0x004e4942,true);
 assert.throws(()=>exportDH73Dh69GlbAnimation({baseGlb:out,dh69Result:fixture(),glbAssetGitBlobSha1:ASSET,modelManifest:manifest}),{code:"DH73_MORPH_TARGET_LAYOUT_UNSUPPORTED_Face"});
});
test("allows a frame-grid endpoint before audio duration and preserves the sampled endpoint",()=>{
 const f=fixture();f.durationMs=250;f.morphTimeline.durationMs=250;f.morphTimeline.frames[2].timeMs=200;
 const result=exportDH73Dh69GlbAnimation({baseGlb:makeGlb(),dh69Result:f,glbAssetGitBlobSha1:ASSET,modelManifest:manifest});
 assert.equal(validateDH73Export(result).valid,true);
 const jsonLength=new DataView(result.glb.buffer).getUint32(12,true);
 const doc=JSON.parse(new TextDecoder().decode(result.glb.subarray(20,20+jsonLength)).trim());
 const animation=doc.animations.find(item=>item?.extras?.schema==="aivault.dh73.dh69-gltf-animation-export.v1");
 assert.deepEqual(doc.accessors[animation.samplers[0].input].max,[Math.fround(0.2)]);
});
test("rejects a frame timestamp beyond the declared audio duration",()=>{
 const f=fixture();f.morphTimeline.frames[2].timeMs=250;
 assert.throws(()=>exportDH73Dh69GlbAnimation({baseGlb:makeGlb(),dh69Result:f,glbAssetGitBlobSha1:ASSET,modelManifest:manifest}),{code:"DH73_FRAME_TIME_INVALID"});
});
test("does not mutate the original GLB or DH-69 timeline",()=>{
 const glb=makeGlb(),dh69=fixture(),before=[...glb],timeline=JSON.stringify(dh69);
 exportDH73Dh69GlbAnimation({baseGlb:glb,dh69Result:dh69,glbAssetGitBlobSha1:ASSET,modelManifest:manifest});
 assert.deepEqual([...glb],before);assert.equal(JSON.stringify(dh69),timeline);
});
