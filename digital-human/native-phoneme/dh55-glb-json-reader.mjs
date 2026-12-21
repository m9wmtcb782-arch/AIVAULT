/**
 * DH-55 — Bounded GLB 2.0 JSON chunk reader.
 * Parses the container header and JSON chunk only; binary buffer data is not decoded.
 */
const MAGIC=0x46546c67,JSON_CHUNK=0x4e4f534a;
const MAX_GLB_BYTES=128*1024*1024;
function bytesOf(input){
 if(input instanceof ArrayBuffer)return new Uint8Array(input);
 if(ArrayBuffer.isView(input))return new Uint8Array(input.buffer,input.byteOffset,input.byteLength);
 throw new TypeError("DH55_BINARY_INPUT_REQUIRED");
}
export function parseDH55GlbJson(input,{maxBytes=MAX_GLB_BYTES}={}){
 const bytes=bytesOf(input);
 if(!Number.isSafeInteger(maxBytes)||maxBytes<20||maxBytes>MAX_GLB_BYTES)throw new RangeError("DH55_MAX_BYTES_INVALID");
 if(bytes.byteLength<20)throw new RangeError("DH55_HEADER_TRUNCATED");
 if(bytes.byteLength>maxBytes)throw new RangeError("DH55_FILE_TOO_LARGE");
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 const magic=view.getUint32(0,true),version=view.getUint32(4,true),declaredLength=view.getUint32(8,true);
 if(magic!==MAGIC)throw new TypeError("DH55_GLB_MAGIC_INVALID");
 if(version!==2)throw new TypeError("DH55_GLB_VERSION_UNSUPPORTED");
 if(declaredLength!==bytes.byteLength)throw new RangeError("DH55_GLB_LENGTH_MISMATCH");
 let offset=12,json=null,jsonChunkLength=0,chunkCount=0;
 while(offset<bytes.byteLength){
  if(offset+8>bytes.byteLength)throw new RangeError("DH55_CHUNK_HEADER_TRUNCATED");
  const length=view.getUint32(offset,true),type=view.getUint32(offset+4,true);
  offset+=8;chunkCount++;
  if(length%4!==0)throw new RangeError("DH55_CHUNK_ALIGNMENT_INVALID");
  if(length>bytes.byteLength-offset)throw new RangeError("DH55_CHUNK_OUT_OF_BOUNDS");
  if(type===JSON_CHUNK){
   if(json!==null)throw new TypeError("DH55_DUPLICATE_JSON_CHUNK");
   if(length===0)throw new RangeError("DH55_JSON_CHUNK_EMPTY");
   let text;
   try{text=new TextDecoder("utf-8",{fatal:true}).decode(bytes.subarray(offset,offset+length)).replace(/[\u0000\u0020]+$/u,"");}
   catch{throw new TypeError("DH55_JSON_UTF8_INVALID");}
   try{json=JSON.parse(text);}
   catch{throw new TypeError("DH55_JSON_PARSE_FAILED");}
   if(!json||typeof json!=="object"||Array.isArray(json))throw new TypeError("DH55_GLTF_ROOT_INVALID");
   jsonChunkLength=length;
  }
  offset+=length;
 }
 if(offset!==bytes.byteLength)throw new RangeError("DH55_CHUNK_LAYOUT_INVALID");
 if(json===null)throw new TypeError("DH55_JSON_CHUNK_MISSING");
 if(json.asset?.version!=="2.0")throw new TypeError("DH55_GLTF_ASSET_VERSION_INVALID");
 return {schema:"aivault.dh55.glb-json.v1",containerVersion:2,byteLength:bytes.byteLength,
  chunkCount,jsonChunkLength,gltf:json,binaryChunksPresent:chunkCount>1,
  limitations:["Only the GLB JSON chunk is parsed; BIN buffer views and external resources are not loaded.","No GLB asset is uploaded or persisted by this parser."]};
}
