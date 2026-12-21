/**
 * DH-60 — End-to-end CPU deformation of a GLB morph primitive.
 * Decodes embedded base POSITION and morph POSITION data through DH-57,
 * then applies explicit weights with DH-58.
 */
import {decodeDH57GlbMorphTargets} from "./dh57-glb-morph-decoder.mjs";
import {applyDH58MorphWeights} from "./dh58-morph-deformation.mjs";
export function deformDH60GlbPrimitive(glbInput,{
 meshIndex,primitiveIndex,weights={},maxBytes,maxDecodedComponents
}={}){
 if(!Number.isSafeInteger(meshIndex)||meshIndex<0)throw new RangeError("DH60_MESH_INDEX_REQUIRED");
 if(!Number.isSafeInteger(primitiveIndex)||primitiveIndex<0)throw new RangeError("DH60_PRIMITIVE_INDEX_REQUIRED");
 const decoded=decodeDH57GlbMorphTargets(glbInput,{...(maxBytes===undefined?{}:{maxBytes}),...(maxDecodedComponents===undefined?{}:{maxDecodedComponents})});
 const base=decoded.baseMeshes.find(x=>x.meshIndex===meshIndex&&x.primitiveIndex===primitiveIndex);
 if(!base)throw new TypeError("DH60_BASE_PRIMITIVE_NOT_FOUND");
 const morphTargets=decoded.decoded.filter(x=>x.meshIndex===meshIndex&&x.primitiveIndex===primitiveIndex&&x.semantic==="POSITION")
  .map(x=>({targetIndex:x.targetIndex,semantic:"POSITION",values:x.values}));
 if(!morphTargets.length)throw new TypeError("DH60_POSITION_MORPHS_NOT_FOUND");
 const result=applyDH58MorphWeights({basePositions:base.values,morphTargets,weights});
 return {schema:"aivault.dh60.glb-primitive-deformation.v1",meshIndex,meshName:base.meshName,
  primitiveIndex,vertexCount:result.vertexCount,positions:result.positions,
  appliedTargets:result.appliedTargets,baseAccessorIndex:base.accessorIndex,
  decodedMorphCount:morphTargets.length,status:"GLB_PRIMITIVE_DEFORMED_CPU",
  limitations:["Embedded GLB buffer 0 only; external buffers and sparse accessors are rejected.","Only FLOAT VEC3 POSITION base and morph attributes are applied.","Normals and tangents are not recomputed or deformed.","This returns geometry arrays; it does not upload them to Three.js/WebGL or display a face.","Synthetic fixture tests do not verify a production avatar or natural viseme quality."]};
}
