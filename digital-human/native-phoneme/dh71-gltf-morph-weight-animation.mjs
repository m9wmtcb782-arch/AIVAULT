/**
 * DH-71 — Export facial morph-target weights as standard glTF animation.
 * Accepts a DH-62 GLB and an explicitly mapped, reviewed viseme timeline.
 * CPU-only; no renderer, browser, audio decoder, or model dependency.
 */
export const DH71_SCHEMA = "aivault.dh71.gltf-morph-weight-animation.v1";
const fail = code => { const e = new TypeError(code); e.code = code; throw e; };
const align4 = n => (n + 3) & ~3;
const finite = Number.isFinite;

function parseGlb(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 28) fail("DH71_GLB_INVALID");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0,true)!==0x46546c67 || view.getUint32(4,true)!==2 ||
      view.getUint32(8,true)!==bytes.length) fail("DH71_GLB_HEADER_INVALID");
  const jsonLength=view.getUint32(12,true);
  if (view.getUint32(16,true)!==0x4e4f534a || 20+jsonLength+8>bytes.length) {
    fail("DH71_JSON_CHUNK_INVALID");
  }
  let doc;
  try { doc=JSON.parse(new TextDecoder().decode(bytes.slice(20,20+jsonLength)).trim()); }
  catch { fail("DH71_JSON_PARSE_FAILED"); }
  const binHeader=20+jsonLength;
  const binLength=view.getUint32(binHeader,true);
  if (view.getUint32(binHeader+4,true)!==0x004e4942 ||
      binHeader+8+binLength!==bytes.length) fail("DH71_BIN_CHUNK_INVALID");
  if (!Array.isArray(doc.buffers) || doc.buffers.length!==1 ||
      !Number.isSafeInteger(doc.buffers[0].byteLength) ||
      doc.buffers[0].byteLength>binLength) fail("DH71_SINGLE_GLTF_BUFFER_REQUIRED");
  return {doc,bin:bytes.slice(binHeader+8),binLength};
}
function buildGlb(doc, bin) {
  const logicalLength=bin.length;
  const paddedBin=new Uint8Array(align4(logicalLength));
  paddedBin.set(bin);
  doc.buffers[0].byteLength=logicalLength;
  const encoded=new TextEncoder().encode(JSON.stringify(doc));
  const json=new Uint8Array(align4(encoded.length));
  json.fill(0x20); json.set(encoded);
  const total=12+8+json.length+8+paddedBin.length;
  const out=new Uint8Array(total), view=new DataView(out.buffer);
  view.setUint32(0,0x46546c67,true); view.setUint32(4,2,true);
  view.setUint32(8,total,true); view.setUint32(12,json.length,true);
  view.setUint32(16,0x4e4f534a,true); out.set(json,20);
  const h=20+json.length;
  view.setUint32(h,paddedBin.length,true); view.setUint32(h+4,0x004e4942,true);
  out.set(paddedBin,h+8);
  return out;
}
function validateTimeline(timeline, duration) {
  if (!timeline || !Array.isArray(timeline.tracks) || !timeline.tracks.length ||
      !finite(duration) || duration<=0) fail("DH71_TIMELINE_INVALID");
  const times=new Set([0,duration]);
  for (const track of timeline.tracks) {
    if (!track || typeof track.channel!=="string" || !track.channel.trim() ||
        !Array.isArray(track.keyframes) || !track.keyframes.length) fail("DH71_TRACK_INVALID");
    let previous=-Infinity;
    for (const key of track.keyframes) {
      if (!key || !finite(key.time) || key.time<0 || key.time>duration ||
          key.time<=previous || !finite(key.weight) || key.weight<0 || key.weight>1) {
        fail("DH71_KEYFRAME_INVALID");
      }
      previous=key.time; times.add(key.time);
    }
  }
  return [...times].sort((a,b)=>a-b);
}
function sampleTrack(track,time) {
  const keys=track.keyframes;
  if (time<=keys[0].time) return keys[0].weight;
  if (time>=keys[keys.length-1].time) return keys[keys.length-1].weight;
  let lo=0,hi=keys.length-1;
  while(lo+1<hi) {
    const mid=(lo+hi)>>1;
    if(keys[mid].time<=time) lo=mid; else hi=mid;
  }
  const a=keys[lo],b=keys[hi],t=(time-a.time)/(b.time-a.time);
  return a.weight+(b.weight-a.weight)*t;
}
function appendFloatAccessor(doc,bin,values,count,type,range=null) {
  while(bin.length%4) bin.push(0);
  const offset=bin.length,bytes=new Uint8Array(values.length*4),view=new DataView(bytes.buffer);
  for(let i=0;i<values.length;i++) {
    if(!finite(values[i])) fail("DH71_NONFINITE_ACCESSOR_VALUE");
    view.setFloat32(i*4,values[i],true);
  }
  for(const byte of bytes) bin.push(byte);
  const bufferView=doc.bufferViews.push({
    buffer:0,byteOffset:offset,byteLength:bytes.length
  })-1;
  const accessor={bufferView,byteOffset:0,componentType:5126,count,type};
  if(range) { accessor.min=[range.min]; accessor.max=[range.max]; }
  return doc.accessors.push(accessor)-1;
}

/**
 * timeline: {durationSeconds, tracks:[{channel,keyframes:[{time,weight}]}]}
 * channelToTarget explicitly maps each timeline channel to a DH-62 target name.
 */
export function exportDH71MorphWeightAnimation(baseGlb,timeline,channelToTarget) {
  const parsed=parseGlb(baseGlb),{doc}=parsed;
  const mesh=doc.meshes?.[0],primitive=mesh?.primitives?.[0];
  const targetNames=mesh?.extras?.targetNames;
  const targets=primitive?.targets;
  if (!Array.isArray(targets) || !targets.length || !Array.isArray(targetNames) ||
      targetNames.length!==targets.length || !Array.isArray(doc.nodes) ||
      !Array.isArray(doc.bufferViews) || !Array.isArray(doc.accessors) ||
      !Number.isInteger(primitive?.attributes?.POSITION)) {
    fail("DH71_DH62_MORPH_TARGET_GLB_REQUIRED");
  }
  const positionAccessor=doc.accessors[primitive.attributes.POSITION];
  if (!positionAccessor || positionAccessor.type!=="VEC3" ||
      targets.some(target=>{
        const accessor=doc.accessors[target?.POSITION];
        return !Number.isInteger(target?.POSITION) || !accessor ||
          accessor.componentType!==5126 || accessor.type!=="VEC3" ||
          accessor.count!==positionAccessor.count;
      })) fail("DH71_MORPH_TARGET_ACCESSOR_INVALID");
  const meshNode=doc.nodes.findIndex(node=>node?.mesh===0);
  if(meshNode<0) fail("DH71_MESH_NODE_REQUIRED");
  if(!channelToTarget || typeof channelToTarget!=="object" || Array.isArray(channelToTarget)) {
    fail("DH71_CHANNEL_MAPPING_REQUIRED");
  }
  const targetIndex=new Map();
  targetNames.forEach((name,index)=>{
    if(typeof name!=="string" || !name.trim() || targetIndex.has(name)) fail("DH71_TARGET_NAMES_INVALID");
    targetIndex.set(name,index);
  });
  const times=validateTimeline(timeline,timeline?.durationSeconds);
  const mapped=timeline.tracks.map(track=>{
    const name=channelToTarget[track.channel];
    if(typeof name!=="string" || !targetIndex.has(name)) fail("DH71_CHANNEL_TARGET_UNMAPPED");
    return {track,index:targetIndex.get(name)};
  });
  const weights=[];
  for(const time of times) {
    const frame=new Array(targets.length).fill(0);
    for(const item of mapped) frame[item.index]+=sampleTrack(item.track,time);
    for(let i=0;i<frame.length;i++) frame[i]=Math.min(1,Math.max(0,frame[i]));
    weights.push(...frame);
  }
  const bin=[...parsed.bin.subarray(0,doc.buffers[0].byteLength)];
  const input=appendFloatAccessor(doc,bin,times,times.length,"SCALAR",{
    min:Math.fround(times[0]),max:Math.fround(times[times.length-1])
  });
  const output=appendFloatAccessor(doc,bin,weights,times.length*targets.length,"SCALAR");
  const animations=doc.animations??(doc.animations=[]);
  animations.push({
    name:"AIVAULT_Facial_Morph_Weights",
    samplers:[{input,output,interpolation:"LINEAR"}],
    channels:[{sampler:0,target:{node:meshNode,path:"weights"}}],
    extras:{schema:DH71_SCHEMA,durationSeconds:timeline.durationSeconds,
      targetNames:[...targetNames],channelToTarget:{...channelToTarget},
      sourceTimelineSchema:timeline.schema??"CALLER_SUPPLIED_TIMELINE"}
  });
  const glb=buildGlb(doc,new Uint8Array(bin));
  const result=Object.freeze({
    schema:DH71_SCHEMA,format:"glTF-2.0-GLB",mimeType:"model/gltf-binary",
    byteLength:glb.length,glb,
    metadata:Object.freeze({durationSeconds:timeline.durationSeconds,
      keyframeCount:times.length,morphTargetCount:targets.length,
      animationChannelCount:1,targetNames:Object.freeze([...targetNames])})
  });
  validateDH71MorphWeightAnimation(result);
  return result;
}

export function validateDH71MorphWeightAnimation(result) {
  if(result?.schema!==DH71_SCHEMA || !(result.glb instanceof Uint8Array) ||
      result.byteLength!==result.glb.length) fail("DH71_RESULT_INVALID");
  const {doc,bin}=parseGlb(result.glb);
  const animation=doc.animations?.find(item=>item?.extras?.schema===DH71_SCHEMA);
  if(!animation || animation.channels?.length!==1 || animation.samplers?.length!==1) {
    fail("DH71_ANIMATION_MISSING");
  }
  const channel=animation.channels[0],sampler=animation.samplers[0];
  if(channel.sampler!==0 || channel.target?.path!=="weights" ||
      !Number.isInteger(channel.target.node) || !doc.nodes[channel.target.node] ||
      sampler.interpolation!=="LINEAR") fail("DH71_WEIGHT_CHANNEL_INVALID");
  const input=doc.accessors?.[sampler.input],output=doc.accessors?.[sampler.output];
  const names=animation.extras?.targetNames;
  if(!Array.isArray(names) || !names.length || !result.metadata ||
      !input || !output || input.componentType!==5126 || input.type!=="SCALAR" ||
      output.componentType!==5126 || output.type!=="SCALAR" ||
      output.count!==input.count*names.length || input.count<2 ||
      !Array.isArray(input.min) || !Array.isArray(input.max) ||
      input.min.length!==1 || input.max.length!==1 ||
      !finite(input.min[0]) || !finite(input.max[0]) ||
      input.min[0]!==0 || input.max[0]!==animation.extras.durationSeconds ||
      names.length!==result.metadata.morphTargetCount) {
    fail("DH71_WEIGHT_ACCESSOR_INVALID");
  }
  for(const accessor of [input,output]) {
    const view=doc.bufferViews?.[accessor.bufferView];
    const accessorOffset=accessor.byteOffset??0;
    if(!view || view.buffer!==0 || !Number.isSafeInteger(view.byteOffset) ||
        !Number.isSafeInteger(view.byteLength) || !Number.isSafeInteger(accessorOffset) ||
        accessorOffset<0 || view.byteOffset<0 ||
        accessorOffset+accessor.count*4>view.byteLength ||
        view.byteOffset+view.byteLength>doc.buffers[0].byteLength ||
        view.byteOffset+view.byteLength>bin.length) fail("DH71_ACCESSOR_BUFFER_RANGE_INVALID");
  }
  const inputView=doc.bufferViews[input.bufferView];
  const outputView=doc.bufferViews[output.bufferView];
  const data=new DataView(bin.buffer,bin.byteOffset,bin.byteLength);
  const inputStart=inputView.byteOffset+(input.byteOffset??0);
  const outputStart=outputView.byteOffset+(output.byteOffset??0);
  let previous=-Infinity;
  for(let i=0;i<input.count;i++) {
    const time=data.getFloat32(inputStart+i*4,true);
    if(!finite(time) || time<=previous) fail("DH71_ANIMATION_TIME_VALUES_INVALID");
    previous=time;
  }
  if(data.getFloat32(inputStart,true)!==0 ||
      previous!==Math.fround(animation.extras.durationSeconds) ||
      !finite(animation.extras.durationSeconds) || animation.extras.durationSeconds<=0 ||
      result.metadata.durationSeconds!==animation.extras.durationSeconds ||
      input.min[0]!==0 || input.max[0]!==previous) {
    fail("DH71_ANIMATION_TIME_RANGE_INVALID");
  }
  for(let i=0;i<output.count;i++) {
    const weight=data.getFloat32(outputStart+i*4,true);
    if(!finite(weight) || weight<0 || weight>1) fail("DH71_ANIMATION_WEIGHT_INVALID");
  }
  return Object.freeze({valid:true,keyframeCount:input.count,
    morphTargetCount:names.length,animationPath:"weights",
    targetNode:channel.target.node});
}
