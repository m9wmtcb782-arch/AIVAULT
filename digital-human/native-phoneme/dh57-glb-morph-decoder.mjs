/**
 * DH-57 — Bounded GLB morph target binary decoder.
 * Reads embedded GLB BIN data for FLOAT VEC3 morph target accessors only.
 */
import {validateDH56MorphAccessors} from "./dh56-morph-accessor-validator.mjs";
const MAGIC=0x46546c67,JSON_CHUNK=0x4e4f534a,BIN_CHUNK=0x004e4942;
const HARD_MAX_BYTES=128*1024*1024,HARD_MAX_COMPONENTS=3_000_000;
const arr=v=>Array.isArray(v)?v:[];
const integer=(v,min=0)=>Number.isSafeInteger(v)&&v>=min;
function inputBytes(input){
 if(input instanceof ArrayBuffer)return new Uint8Array(input);
 if(ArrayBuffer.isView(input))return new Uint8Array(input.buffer,input.byteOffset,input.byteLength);
 throw new TypeError("DH57_BINARY_INPUT_REQUIRED");
}
function readChunks(bytes,maxBytes){
 if(bytes.byteLength<20)throw new RangeError("DH57_HEADER_TRUNCATED");
 if(bytes.byteLength>maxBytes)throw new RangeError("DH57_FILE_TOO_LARGE");
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 if(view.getUint32(0,true)!==MAGIC)throw new TypeError("DH57_GLB_MAGIC_INVALID");
 if(view.getUint32(4,true)!==2)throw new TypeError("DH57_GLB_VERSION_UNSUPPORTED");
 if(view.getUint32(8,true)!==bytes.byteLength)throw new RangeError("DH57_GLB_LENGTH_MISMATCH");
 let offset=12,json=null,bin=null,jsonCount=0,binCount=0;
 while(offset<bytes.byteLength){
  if(offset+8>bytes.byteLength)throw new RangeError("DH57_CHUNK_HEADER_TRUNCATED");
  const length=view.getUint32(offset,true),type=view.getUint32(offset+4,true);offset+=8;
  if(length%4!==0)throw new RangeError("DH57_CHUNK_ALIGNMENT_INVALID");
  if(length>bytes.byteLength-offset)throw new RangeError("DH57_CHUNK_OUT_OF_BOUNDS");
  const chunk=bytes.subarray(offset,offset+length);
  if(type===JSON_CHUNK){
   jsonCount++;if(jsonCount>1)throw new TypeError("DH57_DUPLICATE_JSON_CHUNK");
   let decoded;try{decoded=new TextDecoder("utf-8",{fatal:true}).decode(chunk).replace(/[\u0000\u0020]+$/u,"");}
   catch{throw new TypeError("DH57_JSON_UTF8_INVALID");}
   try{json=JSON.parse(decoded);}catch{throw new TypeError("DH57_JSON_PARSE_FAILED");}
  }else if(type===BIN_CHUNK){
   binCount++;if(binCount>1)throw new TypeError("DH57_DUPLICATE_BIN_CHUNK");bin=chunk;
  }
  offset+=length;
 }
 if(offset!==bytes.byteLength)throw new RangeError("DH57_CHUNK_LAYOUT_INVALID");
 if(!json||typeof json!=="object"||Array.isArray(json)||json.asset?.version!=="2.0")throw new TypeError("DH57_GLTF_JSON_INVALID");
 return {json,bin,jsonCount,binCount};
}
function decodeAccessor(gltf,bin,index,maxComponents){
 const accessor=gltf.accessors[index],view=gltf.bufferViews[accessor.bufferView];
 if(accessor.sparse)throw new TypeError("DH57_SPARSE_ACCESSOR_UNSUPPORTED");
 if(accessor.componentType!==5126||accessor.type!=="VEC3")throw new TypeError("DH57_MORPH_FORMAT_UNSUPPORTED");
 if(view.buffer!==0)throw new TypeError("DH57_EXTERNAL_BUFFER_UNSUPPORTED");
 const count=accessor.count,components=count*3;
 if(!integer(count,1)||!integer(components)||components>maxComponents)throw new RangeError("DH57_DECODE_COMPONENT_LIMIT");
 const viewOffset=view.byteOffset??0,accessorOffset=accessor.byteOffset??0,stride=view.byteStride??12;
 if(!integer(viewOffset)||!integer(accessorOffset)||!integer(view.byteLength)||!integer(stride,12))throw new TypeError("DH57_BUFFER_LAYOUT_INVALID");
 if(stride%4!==0||stride>252)throw new TypeError("DH57_BUFFER_STRIDE_INVALID");
 const required=accessorOffset+(count-1)*stride+12;
 if(required>view.byteLength)throw new RangeError("DH57_ACCESSOR_VIEW_BOUNDS");
 if(viewOffset+view.byteLength>bin.byteLength)throw new RangeError("DH57_ACCESSOR_BIN_BOUNDS");
 const dv=new DataView(bin.buffer,bin.byteOffset,bin.byteLength),out=new Float32Array(components);
 let min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
 for(let i=0;i<count;i++){
  const start=viewOffset+accessorOffset+i*stride;
  for(let c=0;c<3;c++){
   const value=dv.getFloat32(start+c*4,true);
   if(!Number.isFinite(value))throw new TypeError("DH57_NON_FINITE_MORPH_VALUE");
   out[i*3+c]=value;if(value<min[c])min[c]=value;if(value>max[c])max[c]=value;
  }
 }
 return {values:out,vertexCount:count,componentCount:components,min,max,byteStride:stride};
}
export function decodeDH57GlbMorphTargets(input,{maxBytes=HARD_MAX_BYTES,maxDecodedComponents=HARD_MAX_COMPONENTS}={}){
 if(!integer(maxBytes,20)||maxBytes>HARD_MAX_BYTES)throw new RangeError("DH57_MAX_BYTES_INVALID");
 if(!integer(maxDecodedComponents,3)||maxDecodedComponents>HARD_MAX_COMPONENTS)throw new RangeError("DH57_COMPONENT_LIMIT_INVALID");
 const bytes=inputBytes(input),chunks=readChunks(bytes,maxBytes),gltf=chunks.json,bin=chunks.bin;
 if(!bin)throw new TypeError("DH57_BIN_CHUNK_MISSING");
 const buffers=arr(gltf.buffers);
 if(buffers.length!==1||buffers[0]?.uri)throw new TypeError("DH57_EMBEDDED_BUFFER_REQUIRED");
 if(!integer(buffers[0].byteLength,1)||buffers[0].byteLength>bin.byteLength||bin.byteLength-buffers[0].byteLength>3)
  throw new RangeError("DH57_BIN_BUFFER_LENGTH_INVALID");
 const structural=validateDH56MorphAccessors(gltf);
 if(structural.issues.length)throw new TypeError("DH57_MORPH_STRUCTURE_INVALID");
 const decoded=[],baseMeshes=[],issues=[];let totalComponents=0,baseDecodedComponentCount=0,budgetUsed=0;
 for(let mi=0;mi<arr(gltf.meshes).length;mi++){
  const mesh=gltf.meshes[mi];
  for(let pi=0;pi<arr(mesh.primitives).length;pi++){
   const primitive=mesh.primitives[pi],targets=arr(primitive.targets);
   if(targets.length){
    const baseAccessorIndex=primitive.attributes?.POSITION;
    if(!Number.isSafeInteger(baseAccessorIndex)||baseAccessorIndex<0)throw new TypeError("DH57_BASE_POSITION_ACCESSOR_MISSING");
    const baseAccessor=gltf.accessors?.[baseAccessorIndex];
    if(!baseAccessor)throw new TypeError("DH57_BASE_POSITION_ACCESSOR_INVALID");
    const baseComponents=baseAccessor.count*3;
    if(budgetUsed+baseComponents>maxDecodedComponents)throw new RangeError("DH57_TOTAL_COMPONENT_LIMIT");
    const baseResult=decodeAccessor(gltf,bin,baseAccessorIndex,maxDecodedComponents-budgetUsed);
    budgetUsed+=baseResult.componentCount;baseDecodedComponentCount+=baseResult.componentCount;
    baseMeshes.push({meshIndex:mi,meshName:mesh.name??"",primitiveIndex:pi,accessorIndex:baseAccessorIndex,...baseResult});
   }
   for(let ti=0;ti<targets.length;ti++){
    const target=targets[ti];
    for(const semantic of ["POSITION","NORMAL","TANGENT"]){
     if(target[semantic]===undefined)continue;
     const accessor=gltf.accessors[target[semantic]],components=accessor.count*3;
     if(budgetUsed+components>maxDecodedComponents)throw new RangeError("DH57_TOTAL_COMPONENT_LIMIT");
     const result=decodeAccessor(gltf,bin,target[semantic],maxDecodedComponents-budgetUsed);
     budgetUsed+=result.componentCount;totalComponents+=result.componentCount;
     decoded.push({meshIndex:mi,meshName:mesh.name??"",primitiveIndex:pi,targetIndex:ti,semantic,accessorIndex:target[semantic],...result});
    }
   }
  }
 }
 return {schema:"aivault.dh57.glb-morph-data.v1",containerByteLength:bytes.byteLength,
  binByteLength:bin.byteLength,decodedMorphAccessorCount:decoded.length,
  decodedVertexCount:decoded.reduce((n,x)=>n+x.vertexCount,0),
  decodedComponentCount:totalComponents,baseDecodedComponentCount,totalDecodedComponentCount:budgetUsed,
  baseMeshes,decoded,issues,status:"BINARY_MORPH_DATA_DECODED",
  limitations:["Only embedded GLB buffer 0 and FLOAT VEC3 base/morph attributes are decoded.","Sparse accessors and external buffers are not supported.","Decoded base and delta arrays are not yet rendered by this decoder.","Actual facial quality and viseme correctness require visual review."]};
}
