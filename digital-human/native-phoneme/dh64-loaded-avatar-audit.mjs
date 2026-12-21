/**
 * DH-64 — Loaded-avatar structural/runtime capability audit.
 * Correlates the GLTFLoader runtime scene with the source glTF JSON when available.
 * It reports evidence and ambiguity; it never guesses semantic viseme mappings.
 */
import {inspectDH54GltfMorphTargets} from "./dh54-gltf-morph-inspector.mjs";
import {inspectDH63MorphCompatibility} from "./dh63-morph-compatibility.mjs";

const isObject=x=>x!==null&&typeof x==="object";
const cleanName=x=>typeof x==="string"?x.trim():"";
function runtimeNodes(root){
 const rows=[],seen=new Set();
 const visit=node=>{
  if(!isObject(node)||seen.has(node))return;
  seen.add(node);
  if(node.morphTargetDictionary&&Array.isArray(node.morphTargetInfluences)){
   const names=Object.entries(node.morphTargetDictionary).sort((a,b)=>a[1]-b[1]).map(([n])=>n);
   rows.push({runtimeMeshIndex:rows.length,name:cleanName(node.name),morphTargetCount:node.morphTargetInfluences.length,morphTargetNames:names});
  }
  for(const child of Array.isArray(node.children)?node.children:[])visit(child);
 };
 if(typeof root.traverse==="function")root.traverse(visit);else visit(root);
 return rows;
}
function correlate(structural,runtime){
 const sourceNodes=structural.nodes.filter(n=>n.targetCount>0);
 const matches=[],unmatchedRuntime=[],used=new Set(),ambiguous=[];
 for(const r of runtime){
  const candidates=sourceNodes.filter(s=>s.name===r.name&&s.targetCount===r.morphTargetCount);
  if(candidates.length===1&&!used.has(candidates[0].nodeIndex)){
   const s=candidates[0];used.add(s.nodeIndex);
   const namesMatch=!s.targetNames||s.targetNames.length===r.morphTargetNames.length&&s.targetNames.every((n,i)=>n===r.morphTargetNames[i]);
   matches.push({runtimeMeshIndex:r.runtimeMeshIndex,runtimeName:r.name,sourceNodeIndex:s.nodeIndex,sourceMeshIndex:s.meshIndex,
    targetCount:r.morphTargetCount,targetNamesMatch:namesMatch,status:namesMatch?"MATCH":"TARGET_NAMES_DIFFER"});
  }else if(candidates.length>1){ambiguous.push({runtimeMeshIndex:r.runtimeMeshIndex,name:r.name,candidateNodeIndices:candidates.map(x=>x.nodeIndex)});}
  else unmatchedRuntime.push({runtimeMeshIndex:r.runtimeMeshIndex,name:r.name,targetCount:r.morphTargetCount});
 }
 const unmatchedSource=sourceNodes.filter(s=>!used.has(s.nodeIndex)).map(s=>({nodeIndex:s.nodeIndex,name:s.name,meshIndex:s.meshIndex,targetCount:s.targetCount}));
 return {matches,unmatchedRuntime,unmatchedSource,ambiguous};
}
export function auditDH64LoadedAvatar(gltf,timeline,mapping={}){
 if(!isObject(gltf)||!isObject(gltf.scene))throw new TypeError("DH64_LOADED_GLTF_REQUIRED");
 const runtime=runtimeNodes(gltf.scene);
 const compatibility=inspectDH63MorphCompatibility(gltf,timeline,mapping);
 const sourceJson=gltf.parser?.json;
 let structural=null,correlation=null;
 if(sourceJson&&isObject(sourceJson)){
  structural=inspectDH54GltfMorphTargets(sourceJson);
  correlation=correlate(structural,runtime);
 }
 const runtimeReady=compatibility.meshes.some(m=>m.ready);
 const correlationClean=correlation&&correlation.ambiguous.length===0&&correlation.unmatchedRuntime.length===0&&
  correlation.unmatchedSource.length===0&&correlation.matches.every(m=>m.targetNamesMatch);
 const status=!runtime.length?"NO_RUNTIME_MORPH_MESHES":
  !runtimeReady?"RUNTIME_MORPH_MAPPING_REQUIRED":
  !structural?"RUNTIME_ONLY_SOURCE_JSON_UNAVAILABLE":
  structural.issues.length?"SOURCE_GLTF_REQUIRES_REVIEW":
  !correlationClean?"SOURCE_RUNTIME_CORRELATION_REQUIRES_REVIEW":
  "SOURCE_RUNTIME_AND_MAPPING_MATCH";
 return {
  schema:"aivault.dh64.loaded-avatar-audit.v1",status,
  runtime:{meshCount:runtime.length,meshes:runtime,compatibility},
  source:structural?{status:structural.status,meshCount:structural.meshCount,nodeCount:structural.nodeCount,
   morphTargetPrimitiveCount:structural.morphTargetPrimitiveCount,animatedWeightChannelCount:structural.animatedWeightChannelCount,
   issues:structural.issues}:null,
  correlation,
  evidence:{sourceJsonAvailable:!!structural,runtimeSceneInspected:true,explicitVisemeMappingProvided:Object.keys(mapping).length>0},
  limitations:[
   "A matching name and target count do not prove anatomically correct or natural facial deformation.",
   "Source/runtime correlation uses unique node name and morph-target count; duplicates are reported as ambiguous.",
   "Runtime morph weights and actual rendered frames still require visual review.",
   "No model is uploaded, changed or persisted by this audit.",
   "iPhone Safari, WebGL performance and real singing lip-sync remain REQUIRES TEST."
  ]
 };
}
