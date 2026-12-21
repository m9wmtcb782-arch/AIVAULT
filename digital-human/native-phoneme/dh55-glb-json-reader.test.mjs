import test from "node:test";
import assert from "node:assert/strict";
import {parseDH55GlbJson} from "./dh55-glb-json-reader.mjs";
const magic=0x46546c67,jsonType=0x4e4f534a,binType=0x004e4942;
function makeGlb(gltf,{bin=new Uint8Array(),jsonOverride=null}={}){
 let text=jsonOverride??JSON.stringify(gltf);while(new TextEncoder().encode(text).length%4)text+=" ";
 const json=new TextEncoder().encode(text),chunks=[{type:jsonType,data:json}];
 if(bin.length)chunks.push({type:binType,data:bin});
 const length=12+chunks.reduce((n,c)=>n+8+c.data.length,0),out=new ArrayBuffer(length),v=new DataView(out);
 v.setUint32(0,magic,true);v.setUint32(4,2,true);v.setUint32(8,length,true);
 let offset=12;for(const c of chunks){v.setUint32(offset,c.data.length,true);v.setUint32(offset+4,c.type,true);new Uint8Array(out,offset+8,c.data.length).set(c.data);offset+=8+c.data.length;}
 return out;
}
const gltf={asset:{version:"2.0"},scenes:[{nodes:[]}],scene:0};
test("reads GLB 2.0 JSON chunk",()=>{const r=parseDH55GlbJson(makeGlb(gltf));assert.equal(r.gltf.asset.version,"2.0");assert.equal(r.chunkCount,1);});
test("accepts an ArrayBuffer view with a nonzero byte offset",()=>{const buf=makeGlb(gltf),wrapped=new Uint8Array(buf.byteLength+10);wrapped.set(new Uint8Array(buf),5);const r=parseDH55GlbJson(wrapped.subarray(5,5+buf.byteLength));assert.equal(r.gltf.asset.version,"2.0");});
test("skips BIN chunks while reporting their presence",()=>{const r=parseDH55GlbJson(makeGlb(gltf,{bin:new Uint8Array([1,2,3,4])}));assert.equal(r.binaryChunksPresent,true);assert.equal(r.chunkCount,2);});
test("rejects invalid magic, version and declared length",()=>{const a=makeGlb(gltf);new DataView(a).setUint32(0,0,true);assert.throws(()=>parseDH55GlbJson(a),/MAGIC_INVALID/);const b=makeGlb(gltf);new DataView(b).setUint32(4,1,true);assert.throws(()=>parseDH55GlbJson(b),/VERSION_UNSUPPORTED/);const c=makeGlb(gltf);new DataView(c).setUint32(8,999,true);assert.throws(()=>parseDH55GlbJson(c),/LENGTH_MISMATCH/);});
test("rejects truncated headers and out-of-bounds chunks",()=>{assert.throws(()=>parseDH55GlbJson(new ArrayBuffer(10)),/HEADER_TRUNCATED/);const a=makeGlb(gltf);new DataView(a).setUint32(12,0xfffffff0,true);assert.throws(()=>parseDH55GlbJson(a),/OUT_OF_BOUNDS/);});
test("rejects malformed JSON, missing JSON and invalid asset version",()=>{const bad=makeGlb(gltf,{jsonOverride:"{bad"});assert.throws(()=>parseDH55GlbJson(bad),/JSON_PARSE_FAILED/);const noJson=makeGlb(gltf);new DataView(noJson).setUint32(16,0x004e4942,true);assert.throws(()=>parseDH55GlbJson(noJson),/JSON_CHUNK_MISSING/);const wrong=makeGlb({asset:{version:"1.0"}});assert.throws(()=>parseDH55GlbJson(wrong),/ASSET_VERSION_INVALID/);});
test("enforces file cap and alignment",()=>{assert.throws(()=>parseDH55GlbJson(makeGlb(gltf),{maxBytes:20}),/FILE_TOO_LARGE/);const a=makeGlb(gltf);new DataView(a).setUint32(12,3,true);assert.throws(()=>parseDH55GlbJson(a),/CHUNK_ALIGNMENT_INVALID/);});
test("rejects invalid input types and max size",()=>{assert.throws(()=>parseDH55GlbJson("abc"),/BINARY_INPUT_REQUIRED/);assert.throws(()=>parseDH55GlbJson(makeGlb(gltf),{maxBytes:0}),/MAX_BYTES_INVALID/);});
