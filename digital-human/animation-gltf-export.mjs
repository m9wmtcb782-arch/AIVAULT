import {exportDigitalHumanGlb,validateDigitalHumanGlb} from './gltf-export.mjs';
import {AIVAULT_HUMAN_JOINTS,createHumanAnimationClip} from './animation-core.mjs';
const fail=s=>{throw new TypeError(s)},align=n=>(n+3)&~3;
function pack(values){const out=new Uint8Array(values.length*4),v=new DataView(out.buffer);for(let i=0;i<values.length;i++){if(!Number.isFinite(values[i]))fail('動畫 accessor 含非有限數');v.setFloat32(i*4,values[i],true);}return out;}
function parseGlb(bytes){
 if(!(bytes instanceof Uint8Array)||bytes.length<28)fail('Base GLB 無效');
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 if(v.getUint32(0,true)!==0x46546c67||v.getUint32(4,true)!==2||v.getUint32(8,true)!==bytes.length)fail('Base GLB header 無效');
 const jl=v.getUint32(12,true),jt=v.getUint32(16,true),jh=20;if(jt!==0x4e4f534a||jh+jl+8>bytes.length)fail('Base GLB JSON chunk 無效');
 const doc=JSON.parse(new TextDecoder().decode(bytes.slice(jh,jh+jl)).trim()),bh=jh+jl;
 if(v.getUint32(bh+4,true)!==0x004e4942||bh+8+v.getUint32(bh,true)!==bytes.length)fail('Base GLB BIN chunk 無效');
 return {doc,bin:bytes.slice(bh+8),jsonLength:jl};
}
function makeGlb(doc,bin){
 const paddedBin=new Uint8Array(align(bin.length));paddedBin.set(bin);
 doc.buffers[0].byteLength=bin.length;
 const enc=new TextEncoder().encode(JSON.stringify(doc)),json=new Uint8Array(align(enc.length));json.fill(0x20);json.set(enc);
 const total=12+8+json.length+8+paddedBin.length,out=new Uint8Array(total),v=new DataView(out.buffer);
 v.setUint32(0,0x46546c67,true);v.setUint32(4,2,true);v.setUint32(8,total,true);v.setUint32(12,json.length,true);v.setUint32(16,0x4e4f534a,true);out.set(json,20);
 const h=20+json.length;v.setUint32(h,paddedBin.length,true);v.setUint32(h+4,0x004e4942,true);out.set(paddedBin,h+8);return out;
}
/** Add standard glTF joint TRS animation; face/viseme curves remain explicit extras until morph targets exist. */
export function exportAnimatedDigitalHumanGlb(mesh,atlas,pngBytes,animationInput){
 const clip=createHumanAnimationClip(animationInput),base=exportDigitalHumanGlb(mesh,atlas,pngBytes),{doc,bin}=parseGlb(base.glb);
 if(!Array.isArray(doc.nodes)||doc.nodes.length<19||doc.skins?.[0]?.joints?.length!==17)fail('DH-17 GLB 缺少預期的 17 關節節點');
 const data=[...bin],samplers=[],channels=[],accessors=doc.accessors,views=doc.bufferViews;
 function addAccessor(values,count,type,{min,max}={}){
  while(data.length%4)data.push(0);
  const offset=data.length,bytes=pack(values);for(const x of bytes)data.push(x);
  const bv=views.push({buffer:0,byteOffset:offset,byteLength:bytes.length})-1;
  const a={bufferView:bv,componentType:5126,count,type,...(min?{min}:{}),...(max?{max}:{})};
  return accessors.push(a)-1;
 }
 for(const track of clip.jointTracks){
  const times=track.keyframes.map(k=>k.time),timeAccessor=addAccessor(times,times.length,'SCALAR',{min:[times[0]],max:[times[times.length-1]]});
  for(const path of ['translation','rotation','scale']){
   const stride=path==='rotation'?4:3,values=track.keyframes.flatMap(k=>k[path]),output=addAccessor(values,track.keyframes.length,stride===4?'VEC4':'VEC3');
   const sampler=samplers.push({input:timeAccessor,output,interpolation:'LINEAR'})-1;
   channels.push({sampler,target:{node:AIVAULT_HUMAN_JOINTS.indexOf(track.joint)+2,path}});
  }
 }
 if(channels.length)doc.animations=[...(doc.animations??[]),{name:'AIVAULT_Skeleton_Animation',samplers,channels,extras:{durationSeconds:clip.durationSeconds,loop:clip.loop,rotationFormat:'xyzw-unit-quaternion'}}];
 doc.extras={...(doc.extras??{}),aivaultAnimation:{version:clip.version,durationSeconds:clip.durationSeconds,loop:clip.loop,faceTracks:clip.faceTracks.map(t=>({channel:t.channel,keyframes:t.keyframes.map(k=>({time:k.time,weight:k.weight}))})),visemeTracks:clip.visemeTracks.map(t=>({channel:t.channel,keyframes:t.keyframes.map(k=>({time:k.time,weight:k.weight}))})),metadata:clip.metadata,faceMorphTargets:'NOT_PRESENT_IN_DH12_MESH',visemePlayback:'TIMELINE_DATA_ONLY'}};
 const glb=makeGlb(doc,new Uint8Array(data));
 const result=Object.freeze({format:'glTF-2.0-GLB',mimeType:'model/gltf-binary',byteLength:glb.length,glb,metadata:Object.freeze({...base.metadata,animationClipCount:channels.length?1:0,animatedJointCount:clip.jointTracks.length,animationChannelCount:channels.length,faceTrackCount:clip.faceTracks.length,visemeTrackCount:clip.visemeTracks.length})});
 validateAnimatedDigitalHumanGlb(result);return result;
}
export function validateAnimatedDigitalHumanGlb(result){
 const base=validateDigitalHumanGlb(result),{doc}=parseGlb(result.glb);
 let channelCount=0;
 for(const animation of doc.animations??[]){
  if(!Array.isArray(animation.samplers)||!Array.isArray(animation.channels))fail('glTF animation sampler/channel 無效');
  for(const c of animation.channels){if(!Number.isInteger(c.sampler)||!animation.samplers[c.sampler]||!Number.isInteger(c.target?.node)||!doc.nodes[c.target.node]||!['translation','rotation','scale'].includes(c.target.path))fail('glTF animation channel target 無效');const s=animation.samplers[c.sampler];if(!doc.accessors[s.input]||!doc.accessors[s.output]||s.interpolation!=='LINEAR')fail('glTF animation accessor 無效');channelCount++;}
 }
 const a=doc.extras?.aivaultAnimation;if(!a||a.version!=='aivault-human-animation-v1'||!Number.isFinite(a.durationSeconds)||!Array.isArray(a.faceTracks)||!Array.isArray(a.visemeTracks))fail('AIVAULT face/viseme timeline extras 缺漏');
 return Object.freeze({valid:true,byteLength:base.byteLength,standardJointAnimationChannels:channelCount,faceTrackCount:a.faceTracks.length,visemeTrackCount:a.visemeTracks.length,faceMorphTargetsAvailable:false});
}
