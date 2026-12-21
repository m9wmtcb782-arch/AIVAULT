/**
 * DH-73 — Export a fully human-reviewed DH-69 morph timeline to standard glTF weights animation.
 * Requires caller-verified Git blob SHA-1 for the exact input GLB; never trusts candidate-only timelines.
 */
export const DH73_SCHEMA="aivault.dh73.dh69-gltf-animation-export.v1";
const SHA1=/^[a-f0-9]{40}$/i, SHA256=/^[a-f0-9]{64}$/i, finite=Number.isFinite;
function fail(code,Type=TypeError){const e=new Type(code);e.code=code;throw e;}
const align4=n=>(n+3)&~3;
function parseGlb(bytes){
 if(!(bytes instanceof Uint8Array)||bytes.length<28)fail("DH73_GLB_INVALID");
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 if(v.getUint32(0,true)!==0x46546c67||v.getUint32(4,true)!==2||v.getUint32(8,true)!==bytes.length)fail("DH73_GLB_HEADER_INVALID");
 const jl=v.getUint32(12,true);
 if(v.getUint32(16,true)!==0x4e4f534a||20+jl+8>bytes.length)fail("DH73_JSON_CHUNK_INVALID");
 let doc;try{doc=JSON.parse(new TextDecoder().decode(bytes.subarray(20,20+jl)).trim());}catch{fail("DH73_JSON_PARSE_FAILED");}
 const h=20+jl,bl=v.getUint32(h,true);
 if(v.getUint32(h+4,true)!==0x004e4942||h+8+bl!==bytes.length)fail("DH73_BIN_CHUNK_INVALID");
 const buffers=doc.buffers;
 const invalidPrimary=!Array.isArray(buffers)||buffers.length<1||
  !buffers[0]||!Number.isSafeInteger(buffers[0].byteLength)||buffers[0].byteLength<0||
  buffers[0].byteLength>bl||Object.prototype.hasOwnProperty.call(buffers[0],"uri");
 if(invalidPrimary)fail("DH73_GLB_BUFFER_LAYOUT_INVALID");
 for(let index=1;index<buffers.length;index++){
  const buffer=buffers[index];
  if(!buffer||!Number.isSafeInteger(buffer.byteLength)||buffer.byteLength<0)
   fail("DH73_GLB_BUFFER_LAYOUT_INVALID");
  if(Object.prototype.hasOwnProperty.call(buffer,"uri")){
   // Inline data is self-contained. Never preserve a remote or relative URI
   // that could make a browser fetch media from an unreviewed origin.
   if(typeof buffer.uri!=="string"||!buffer.uri.startsWith("data:"))
    fail("DH73_GLB_EXTERNAL_BUFFER_URI_FORBIDDEN");
   continue;
  }
  // The pinned Dark Star GLB has a logical URI-less fallback buffer. It is
  // safe only when every view using it has an EXT_meshopt_compression source
  // in buffer 0; arbitrary missing buffers are rejected.
  const fallback=buffer.extensions?.EXT_meshopt_compression?.fallback===true;
  const references=Array.isArray(doc.bufferViews)
   ?doc.bufferViews.filter(view=>view?.buffer===index):[];
  if(!fallback||!Array.isArray(doc.extensionsUsed)||
   !doc.extensionsUsed.includes("EXT_meshopt_compression")||!references.length||
   references.some(view=>view.extensions?.EXT_meshopt_compression?.buffer!==0))
   fail("DH73_GLB_BUFFER_LAYOUT_INVALID");
 }
 return {doc,bin:bytes.slice(h+8),binLength:bl};
}
function buildGlb(doc,bin){
 const logical=bin.length,padded=new Uint8Array(align4(logical));padded.set(bin);doc.buffers[0].byteLength=logical;
 const encoded=new TextEncoder().encode(JSON.stringify(doc)),json=new Uint8Array(align4(encoded.length));json.fill(0x20);json.set(encoded);
 const total=12+8+json.length+8+padded.length,out=new Uint8Array(total),v=new DataView(out.buffer);
 v.setUint32(0,0x46546c67,true);v.setUint32(4,2,true);v.setUint32(8,total,true);v.setUint32(12,json.length,true);v.setUint32(16,0x4e4f534a,true);out.set(json,20);
 const h=20+json.length;v.setUint32(h,padded.length,true);v.setUint32(h+4,0x004e4942,true);out.set(padded,h+8);return out;
}
function appendFloats(doc,bin,values,range=null){
 while(bin.length%4)bin.push(0);
 const offset=bin.length,raw=new Uint8Array(values.length*4),v=new DataView(raw.buffer);
 for(let i=0;i<values.length;i++){if(!finite(values[i]))fail("DH73_NONFINITE_WEIGHT");v.setFloat32(i*4,values[i],true);}
 for(const b of raw)bin.push(b);
 const bufferView=doc.bufferViews.push({buffer:0,byteOffset:offset,byteLength:raw.length})-1;
 const accessor={bufferView,byteOffset:0,componentType:5126,count:values.length,type:"SCALAR"};
 if(range){accessor.min=[range.min];accessor.max=[range.max];}
 return doc.accessors.push(accessor)-1;
}
function validateDh69(result,assetSha){
 if(!result||result.schema!=="aivault.dh69.reviewed-viseme-morph-timeline.v1"||
 result.status!=="READY_FOR_DH59_SCENE_ADAPTER"||result.morphTimelineReady!==true||
 result.readyForDH59!==true||result.playbackReady!==false||result.uploaded!==false||result.persisted!==false||
 result.alignmentStatus!=="human_reviewed_complete"||!SHA256.test(result.sourceAudioSha256??"")||
 !result.rightsEvidence||result.rightsEvidence.rightsConfirmed!==true||result.rightsEvidence.consentConfirmed!==true||
 !["original_recording","explicit_consent","public_domain","licensed"].includes(result.rightsEvidence.sourceType)||
 typeof result.rightsEvidence.evidenceRef!=="string"||!result.rightsEvidence.evidenceRef.trim()||
 !result.summary||result.summary.morphTimelineReady!==true||result.summary.allFramesMapped!==true||
 result.summary.partialTimeline===true||result.summary.unmappedPhones!==0||result.summary.unmappedFrames!==0||
 !Array.isArray(result.blockedReasons)||result.blockedReasons.length!==0||
 !result.mapping||typeof result.mapping.mappingSetId!=="string"||!result.mapping.mappingSetId.trim()||
 result.mapping.mappingStatus!=="APPROVED_ENTRIES_ONLY"||
 !SHA1.test(result.mapping.assetGitBlobSha1??"")||!SHA1.test(assetSha??"")||
 result.mapping.assetGitBlobSha1.toLowerCase()!==assetSha.toLowerCase())fail("DH73_DH69_APPROVED_RESULT_REQUIRED");
 const t=result.morphTimeline;
 if(!t||t.schemaVersion!=="1.0.0"||t.method!=="DH57_CALLER_VERIFIED_GLTF_MORPH_BINDINGS"||
 t.rendererApplied!==false||t.glbParsed!==false||
 t.sourceAudioSha256?.toLowerCase()!==result.sourceAudioSha256.toLowerCase()||
 t.durationMs!==result.durationMs||!finite(t.durationMs)||t.durationMs<=0||t.durationMs>600_000||
 !Number.isInteger(t.frameRate)||t.frameRate<24||t.frameRate>60||
 !Array.isArray(t.frames)||!t.frames.length||t.frameCount!==t.frames.length||
 !Array.isArray(t.bindings)||!t.bindings.length)fail("DH73_DH69_MORPH_TIMELINE_INVALID");
 return t;
}
export function exportDH73Dh69GlbAnimation({baseGlb,dh69Result,glbAssetGitBlobSha1,modelManifest}={}){
 const timeline=validateDh69(dh69Result,glbAssetGitBlobSha1),parsed=parseGlb(baseGlb),doc=parsed.doc;
 if(!modelManifest||modelManifest.asset?.gitBlobSha1?.toLowerCase()!==glbAssetGitBlobSha1?.toLowerCase()||
 !Array.isArray(modelManifest.nodes)||!modelManifest.nodes.length)fail("DH73_MODEL_MANIFEST_MISMATCH");
 if(!Array.isArray(doc.nodes)||!Array.isArray(doc.meshes)||!Array.isArray(doc.bufferViews)||!Array.isArray(doc.accessors))fail("DH73_GLTF_STRUCTURE_INVALID");
 const nodeByName=new Map();
 for(let i=0;i<doc.nodes.length;i++){const n=doc.nodes[i];if(typeof n.name==="string"){if(nodeByName.has(n.name))fail("DH73_DUPLICATE_GLTF_NODE_NAME");nodeByName.set(n.name,{node:n,index:i});}}
 const manifestById=new Map();
 for(const node of modelManifest.nodes){
  if(!node||typeof node.nodeId!=="string"||!node.nodeId.trim()||
   typeof node.meshName!=="string"||!node.meshName.trim()||
   !Array.isArray(node.morphTargets)||manifestById.has(node.nodeId))fail("DH73_MODEL_MANIFEST_NODE_INVALID");
  manifestById.set(node.nodeId,node);
 }
 const timelineNodes=timeline.frames[0]?.nodes;
 if(!Array.isArray(timelineNodes)||!timelineNodes.length)fail("DH73_FRAME_NODE_SET_INVALID");
 const nodeSpecs=[];
 const seenNodeIds=new Set(),seenMeshIndices=new Set();
 for(const item of timelineNodes){
  if(!item||typeof item.nodeId!=="string"||seenNodeIds.has(item.nodeId)||!Array.isArray(item.weights)||!item.weights.length)fail("DH73_FRAME_NODE_INVALID");
  seenNodeIds.add(item.nodeId);
  const spec=manifestById.get(item.nodeId),actual=nodeByName.get(item.nodeId);
  if(!spec||!actual||actual.node.name!==spec.nodeId||!Number.isInteger(actual.node.mesh)||actual.node.mesh<0)fail("DH73_GLTF_NODE_NOT_FOUND_"+item.nodeId);
  const meshIndex=actual.node.mesh,mesh=doc.meshes[meshIndex];
  if(mesh?.name!==spec.meshName)fail("DH73_GLTF_MESH_NAME_MISMATCH_"+item.nodeId);
  const manifestTargetNames=spec.morphTargets.map((target,index)=>{
   if(!target||target.index!==index||typeof target.name!=="string"||!target.name.trim())fail("DH73_MANIFEST_MORPH_TARGET_INVALID_"+item.nodeId);
   return target.name;
  });
  if(!mesh||!Array.isArray(mesh.primitives)||mesh.primitives.length!==1||
  !Array.isArray(mesh.primitives[0].targets)||mesh.primitives[0].targets.length!==spec.morphTargets.length||
  !Array.isArray(mesh.extras?.targetNames)||
  mesh.extras.targetNames.length!==manifestTargetNames.length||
  mesh.extras.targetNames.some((name,index)=>name!==manifestTargetNames[index])||
  item.weights.length!==spec.morphTargets.length||seenMeshIndices.has(meshIndex))fail("DH73_MORPH_TARGET_LAYOUT_UNSUPPORTED_"+item.nodeId);
  seenMeshIndices.add(meshIndex);
  nodeSpecs.push({nodeId:item.nodeId,nodeIndex:actual.index,meshIndex,targetCount:spec.morphTargets.length});
 }
 const expectedIds=[...manifestById.keys()].filter(id=>nodeSpecs.some(n=>n.nodeId===id));
 if(expectedIds.length!==nodeSpecs.length)fail("DH73_MANIFEST_NODE_SET_MISMATCH");
 let previous=-Infinity;
 const times=timeline.frames.map((frame,i)=>{
  if(!frame||frame.frameIndex!==i||!finite(frame.timeMs)||frame.timeMs<0||frame.timeMs>timeline.durationMs||
  frame.timeMs<=previous&&i>0)fail("DH73_FRAME_TIME_INVALID");
  previous=frame.timeMs;
  if(!Array.isArray(frame.nodes)||frame.nodes.length!==nodeSpecs.length)fail("DH73_FRAME_NODE_SET_INVALID");
  const byId=new Map(frame.nodes.map(n=>[n?.nodeId,n]));
  if(byId.size!==nodeSpecs.length)fail("DH73_FRAME_NODE_DUPLICATE");
  for(const spec of nodeSpecs){const node=byId.get(spec.nodeId);if(!node||!Array.isArray(node.weights)||node.weights.length!==spec.targetCount)fail("DH73_FRAME_MORPH_COUNT_INVALID_"+spec.nodeId);
   for(const weight of node.weights)if(!finite(weight)||weight<0||weight>1)fail("DH73_MORPH_WEIGHT_RANGE_INVALID_"+spec.nodeId);}
  return frame.timeMs/1000;
 });
 if(times.length<2||times[0]!==0)fail("DH73_TIMELINE_NEEDS_TWO_FRAMES_FROM_ZERO");
 for(const binding of timeline.bindings){
  if(!binding||typeof binding.channel!=="string"||typeof binding.nodeId!=="string"||
  !Number.isInteger(binding.targetIndex)||typeof binding.targetName!=="string")fail("DH73_BINDING_INVALID");
  const spec=manifestById.get(binding.nodeId),target=spec?.morphTargets?.[binding.targetIndex];
  if(!target||target.name!==binding.targetName)fail("DH73_BINDING_MANIFEST_MISMATCH");
 }
 const bin=[...parsed.bin.subarray(0,doc.buffers[0].byteLength)];
 const input=appendFloats(doc,bin,times,{min:Math.fround(times[0]),max:Math.fround(times[times.length-1])}),samplers=[],channels=[];
 for(const spec of nodeSpecs){
  const flat=[];
  for(const frame of timeline.frames){const node=frame.nodes.find(n=>n.nodeId===spec.nodeId);flat.push(...node.weights);}
  const output=appendFloats(doc,bin,flat),sampler=samplers.length;
  samplers.push({input,output,interpolation:"LINEAR"});
  channels.push({sampler,target:{node:spec.nodeIndex,path:"weights"}});
 }
 const animations=doc.animations??(doc.animations=[]);
 animations.push({name:"AIVAULT_DH69_Reviewed_Facial_Morph_Animation",samplers,channels,
 extras:{schema:DH73_SCHEMA,sourceSchema:dh69Result.schema,sourceAudioSha256:dh69Result.sourceAudioSha256,
 durationMs:timeline.durationMs,frameRate:timeline.frameRate,frameCount:timeline.frames.length,
 assetGitBlobSha1:glbAssetGitBlobSha1.toLowerCase(),mappingSetId:dh69Result.mapping.mappingSetId,
 mappingStatus:dh69Result.mapping.mappingStatus,alignmentStatus:dh69Result.alignmentStatus}});
 const glb=buildGlb(doc,new Uint8Array(bin));
 const result={schema:DH73_SCHEMA,format:"glTF-2.0-GLB",mimeType:"model/gltf-binary",glb,byteLength:glb.length,
 metadata:{nodeCount:nodeSpecs.length,channelCount:channels.length,frameCount:times.length,
 durationMs:timeline.durationMs,sourceAudioSha256:dh69Result.sourceAudioSha256,assetGitBlobSha1:glbAssetGitBlobSha1.toLowerCase()}};
 validateDH73Export(result);
 return Object.freeze(result);
}
export function validateDH73Export(result){
 if(result?.schema!==DH73_SCHEMA||!(result.glb instanceof Uint8Array)||result.byteLength!==result.glb.length)fail("DH73_RESULT_INVALID");
 const {doc,bin}=parseGlb(result.glb),animation=doc.animations?.find(a=>a?.extras?.schema===DH73_SCHEMA);
 if(!animation||!Array.isArray(animation.channels)||!animation.channels.length||animation.channels.length!==result.metadata.channelCount||
 animation.channels.some(c=>c?.target?.path!=="weights"||!Number.isInteger(c.target.node))||
 !Array.isArray(animation.samplers)||animation.samplers.length!==animation.channels.length)fail("DH73_ANIMATION_STRUCTURE_INVALID");
 for(let i=0;i<animation.samplers.length;i++){
  const s=animation.samplers[i],input=doc.accessors[s.input],output=doc.accessors[s.output];
  if(animation.channels[i].sampler!==i||s.interpolation!=="LINEAR"||!input||!output||input.type!=="SCALAR"||output.type!=="SCALAR"||
  input.componentType!==5126||output.componentType!==5126||input.count!==result.metadata.frameCount||
  output.count%input.count!==0||!Array.isArray(input.min)||!Array.isArray(input.max)||
  input.min.length!==1||input.max.length!==1)fail("DH73_ANIMATION_ACCESSOR_INVALID");
  for(const accessor of [input,output]){
   const view=doc.bufferViews[accessor.bufferView],accessorOffset=accessor.byteOffset??0;
   if(!view||view.buffer!==0||!Number.isInteger(view.byteOffset)||!Number.isInteger(view.byteLength)||
   !Number.isInteger(accessorOffset)||accessorOffset<0||view.byteOffset<0||
   accessorOffset+accessor.count*4>view.byteLength||
   view.byteOffset+view.byteLength>doc.buffers[0].byteLength||
   view.byteOffset+view.byteLength>bin.length)fail("DH73_ACCESSOR_RANGE_INVALID");
  }
  const inputView=doc.bufferViews[input.bufferView],outputView=doc.bufferViews[output.bufferView];
  const data=new DataView(bin.buffer,bin.byteOffset,bin.byteLength);
  const inputStart=inputView.byteOffset+(input.byteOffset??0),outputStart=outputView.byteOffset+(output.byteOffset??0);
  let previous=-Infinity;
  for(let frame=0;frame<input.count;frame++){
   const time=data.getFloat32(inputStart+frame*4,true);
   if(!finite(time)||time<=previous)fail("DH73_ANIMATION_TIME_INVALID");
   previous=time;
  }
  if(data.getFloat32(inputStart,true)!==0||input.min[0]!==0||
   !finite(animation.extras?.durationMs)||animation.extras.durationMs<=0||
   result.metadata.durationMs!==animation.extras.durationMs||
   previous>Math.fround(animation.extras.durationMs/1000)||input.max[0]!==previous) {
   fail("DH73_ANIMATION_TIME_RANGE_INVALID");
  }
  const node=doc.nodes[animation.channels[i].target.node],mesh=doc.meshes[node?.mesh];
  const targetCount=mesh?.primitives?.[0]?.targets?.length;
  if(!Number.isInteger(targetCount)||targetCount<1||output.count!==input.count*targetCount)fail("DH73_ANIMATION_MORPH_COUNT_INVALID");
  for(let weightIndex=0;weightIndex<output.count;weightIndex++){
   const weight=data.getFloat32(outputStart+weightIndex*4,true);
   if(!finite(weight)||weight<0||weight>1)fail("DH73_ANIMATION_WEIGHT_INVALID");
  }
 }
 return {valid:true,channelCount:animation.channels.length,frameCount:result.metadata.frameCount,
 nodeCount:result.metadata.nodeCount,animationPath:"weights",sourceAudioSha256:animation.extras.sourceAudioSha256};
}
