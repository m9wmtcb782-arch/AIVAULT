/**
 * DH-58 — CPU morph target deformation core.
 * Applies validated POSITION deltas to caller-supplied base mesh positions.
 */
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const finite=v=>typeof v==="number"&&Number.isFinite(v);
function vectorData(value,name){
 if(!(value instanceof Float32Array)&&!(value instanceof Float64Array))throw new TypeError("DH58_"+name+"_FLOAT_VECTOR_REQUIRED");
 if(value.length===0||value.length%3!==0)throw new RangeError("DH58_"+name+"_VEC3_LENGTH_INVALID");
 for(let i=0;i<value.length;i++)if(!finite(value[i]))throw new TypeError("DH58_"+name+"_NON_FINITE");
 return value;
}
function normalizeTargets(targets,baseLength){
 if(!Array.isArray(targets))throw new TypeError("DH58_MORPH_TARGETS_REQUIRED");
 const seen=new Set();
 return targets.map((target,index)=>{
  if(!target||typeof target!=="object")throw new TypeError("DH58_TARGET_INVALID");
  const id=target.targetIndex??index;
  if(!Number.isSafeInteger(id)||id<0||seen.has(id))throw new TypeError("DH58_TARGET_INDEX_INVALID");
  seen.add(id);
  if(target.semantic!==undefined&&target.semantic!=="POSITION")throw new TypeError("DH58_POSITION_TARGET_REQUIRED");
  const values=vectorData(target.values,"MORPH_DELTA");
  if(values.length!==baseLength)throw new RangeError("DH58_VERTEX_COUNT_MISMATCH");
  return {targetIndex:id,values};
 });
}
export function applyDH58MorphWeights({basePositions,morphTargets,weights={}},{
 minWeight=0,maxWeight=1,maxComponents=3_000_000
}={}){
 const base=vectorData(basePositions,"BASE_POSITION");
 if(!Number.isSafeInteger(maxComponents)||maxComponents<3||maxComponents>3_000_000||base.length>maxComponents)
  throw new RangeError("DH58_COMPONENT_LIMIT");
 if(!finite(minWeight)||!finite(maxWeight)||minWeight>maxWeight)throw new RangeError("DH58_WEIGHT_RANGE_INVALID");
 if(!weights||typeof weights!=="object"||Array.isArray(weights))throw new TypeError("DH58_WEIGHTS_OBJECT_REQUIRED");
 const targets=normalizeTargets(morphTargets,base.length),byId=new Map(targets.map(t=>[t.targetIndex,t]));
 for(const key of Object.keys(weights)){
  const id=Number(key),weight=weights[key];
  if(!Number.isSafeInteger(id)||!byId.has(id))throw new TypeError("DH58_UNKNOWN_TARGET_WEIGHT");
  if(!finite(weight)||weight<minWeight||weight>maxWeight)throw new RangeError("DH58_WEIGHT_OUT_OF_RANGE");
 }
 const output=new Float32Array(base.length);for(let i=0;i<base.length;i++)output[i]=base[i];
 const applied=[];
 for(const target of targets){
  const weight=own(weights,String(target.targetIndex))?weights[target.targetIndex]:0;
  if(weight===0)continue;
  for(let i=0;i<output.length;i++)output[i]+=target.values[i]*weight;
  applied.push({targetIndex:target.targetIndex,weight});
 }
 for(let i=0;i<output.length;i++)if(!Number.isFinite(output[i]))throw new TypeError("DH58_DEFORMED_POSITION_NON_FINITE");
 return {schema:"aivault.dh58.morph-deformation.v1",positions:output,
  vertexCount:output.length/3,componentCount:output.length,appliedTargets:applied,
  status:"CPU_MORPH_DEFORMATION_APPLIED",
  limitations:["CPU position-array deformation only; no Three.js/WebGL scene binding.","Caller must supply base POSITION data and matching DH-57 POSITION deltas.","NORMAL/TANGENT updates and normal recomputation are not performed.","No production facial GLB or visual realism has been verified."]};
}
