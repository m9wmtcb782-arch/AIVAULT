/**
 * DH-62 — Embed DH-61 facial POSITION morph targets into a glTF 2.0 GLB.
 * Operates on caller-provided GLB bytes; no renderer or browser dependency.
 */
import { DH61_SCHEMA, validateDH61MorphTargets } from "./dh61-landmark-morph-target-builder.mjs";
export const DH62_SCHEMA = "aivault.dh62.gltf-morph-target-export.v1";
const fail = code => { const e = new TypeError(code); e.code = code; throw e; };
const align4 = n => (n + 3) & ~3;

function parseGlb(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 28) fail("DH62_GLB_INVALID");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0,true)!==0x46546c67 || view.getUint32(4,true)!==2 ||
      view.getUint32(8,true)!==bytes.length) fail("DH62_GLB_HEADER_INVALID");
  const jsonLength=view.getUint32(12,true), jsonType=view.getUint32(16,true), jsonStart=20;
  if (jsonType!==0x4e4f534a || jsonStart+jsonLength+8>bytes.length) fail("DH62_JSON_CHUNK_INVALID");
  const doc=JSON.parse(new TextDecoder().decode(bytes.slice(jsonStart,jsonStart+jsonLength)).trim());
  const binHeader=jsonStart+jsonLength;
  const binLength=view.getUint32(binHeader,true), binType=view.getUint32(binHeader+4,true);
  if (binType!==0x004e4942 || binHeader+8+binLength!==bytes.length) fail("DH62_BIN_CHUNK_INVALID");
  return {doc,bin:bytes.slice(binHeader+8),binLength};
}
function buildGlb(doc,bin,binLength) {
  const enc=new TextEncoder().encode(JSON.stringify(doc));
  const json=new Uint8Array(align4(enc.length));json.fill(0x20);json.set(enc);
  const paddedLength=align4(binLength),paddedBin=new Uint8Array(paddedLength);
  paddedBin.set(bin.subarray(0,Math.min(bin.length,paddedLength)));
  const total=12+8+json.length+8+paddedLength;
  const out=new Uint8Array(total),v=new DataView(out.buffer);
  v.setUint32(0,0x46546c67,true);v.setUint32(4,2,true);v.setUint32(8,total,true);
  v.setUint32(12,json.length,true);v.setUint32(16,0x4e4f534a,true);out.set(json,20);
  const h=20+json.length;v.setUint32(h,paddedLength,true);v.setUint32(h+4,0x004e4942,true);out.set(paddedBin,h+8);
  return out;
}

export function exportDH62MorphTargets(baseGlb, morphResult) {
  if (morphResult?.schema!==DH61_SCHEMA) fail("DH62_DH61_RESULT_REQUIRED");
  const parsed=parseGlb(baseGlb),{doc,bin,binLength}=parsed;
  const valid=validateDH61MorphTargets(morphResult,morphResult.vertexCount);
  if (!Array.isArray(doc.meshes) || !doc.meshes.length || !Array.isArray(doc.buffers) ||
      doc.buffers.length!==1 || !Array.isArray(doc.bufferViews) || !Array.isArray(doc.accessors)) {
    fail("DH62_GLTF_STRUCTURE_UNSUPPORTED");
  }
  const mesh=doc.meshes[0],primitives=mesh.primitives;
  if (!Array.isArray(primitives) || primitives.length!==1 ||
      !Number.isInteger(primitives[0].attributes?.POSITION)) fail("DH62_SINGLE_POSITION_PRIMITIVE_REQUIRED");
  const primitive=primitives[0],positionAccessor=doc.accessors[primitive.attributes.POSITION];
  if (!positionAccessor || positionAccessor.count!==valid.vertexCount || positionAccessor.type!=="VEC3") {
    fail("DH62_VERTEX_COUNT_MISMATCH");
  }
  if (primitive.targets?.length) fail("DH62_EXISTING_MORPH_TARGETS_UNSUPPORTED");
  if (!Number.isSafeInteger(doc.buffers[0].byteLength) || doc.buffers[0].byteLength>binLength) {
    fail("DH62_BUFFER_LENGTH_INVALID");
  }

  const newBin=[...bin.subarray(0,doc.buffers[0].byteLength)];
  const targets=[];
  for (const target of morphResult.targets) {
    while (newBin.length%4) newBin.push(0);
    const byteOffset=newBin.length;
    const bytes=new Uint8Array(target.positionDeltas.length*4);
    const data=new DataView(bytes.buffer);
    for(let i=0;i<target.positionDeltas.length;i++) {
      const value=target.positionDeltas[i];
      if(!Number.isFinite(value)) fail("DH62_NONFINITE_MORPH_DELTA");
      data.setFloat32(i*4,value,true);
    }
    for(const byte of bytes) newBin.push(byte);
    const bufferView=doc.bufferViews.push({
      buffer:0,byteOffset,byteLength:bytes.length,target:34962
    })-1;
    const accessor=doc.accessors.push({
      bufferView,byteOffset:0,componentType:5126,count:valid.vertexCount,type:"VEC3"
    })-1;
    targets.push({POSITION:accessor});
  }
  primitive.targets=targets;
  mesh.weights=morphResult.targets.map(()=>0);
  mesh.extras={...(mesh.extras??{}),targetNames:valid.targetNames};
  doc.buffers[0].byteLength=newBin.length;
  const glb=buildGlb(doc,new Uint8Array(newBin),newBin.length);
  const result=Object.freeze({
    schema:DH62_SCHEMA,
    format:"glTF-2.0-GLB",
    mimeType:"model/gltf-binary",
    byteLength:glb.length,
    glb,
    metadata:Object.freeze({
      vertexCount:valid.vertexCount,
      morphTargetCount:valid.targetCount,
      targetNames:valid.targetNames,
      normalDeltas:"NOT_INCLUDED_RENDERER_RECOMPUTE_REQUIRED"
    })
  });
  validateDH62MorphTargetGlb(result);
  return result;
}

export function validateDH62MorphTargetGlb(result) {
  if(result?.schema!==DH62_SCHEMA || !(result.glb instanceof Uint8Array) ||
      result.byteLength!==result.glb.length) fail("DH62_RESULT_INVALID");
  const {doc}=parseGlb(result.glb);
  const mesh=doc.meshes?.[0],primitive=mesh?.primitives?.[0],targets=primitive?.targets;
  if(!Array.isArray(targets)||targets.length!==result.metadata.morphTargetCount ||
      !Array.isArray(mesh.weights)||mesh.weights.length!==targets.length ||
      !Array.isArray(mesh.extras?.targetNames)||mesh.extras.targetNames.length!==targets.length) {
    fail("DH62_MORPH_TARGETS_MISSING");
  }
  for(const target of targets) {
    const index=target.POSITION,accessor=doc.accessors?.[index];
    if(!Number.isInteger(index)||!accessor||accessor.componentType!==5126||
        accessor.type!=="VEC3"||accessor.count!==result.metadata.vertexCount||
        !doc.bufferViews?.[accessor.bufferView]) fail("DH62_MORPH_ACCESSOR_INVALID");
  }
  return Object.freeze({
    valid:true,
    vertexCount:result.metadata.vertexCount,
    morphTargetCount:targets.length,
    targetNames:Object.freeze([...mesh.extras.targetNames])
  });
}
