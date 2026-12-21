/**
 * DH-59 — GLTF scene mouth-controller integration.
 * Bridges a loaded GLTFLoader scene, explicit morph names, DH-52 and DH-53.
 * No Three.js import: works with the documented Object3D/Mesh runtime shape.
 */
import {bindDH52MorphTargets} from "./dh52-morph-target-binding.mjs";
import {createDH53AudioSyncController} from "./dh53-audio-sync-controller.mjs";

function collectMeshes(root){
 if(!root||typeof root!=="object")throw new TypeError("DH59_GLTF_SCENE_REQUIRED");
 const found=[],seen=new Set();
 const add=node=>{
  if(!node||typeof node!=="object"||seen.has(node))return;
  seen.add(node);
  if(node.morphTargetDictionary&&Array.isArray(node.morphTargetInfluences))found.push(node);
 };
 const visit=node=>{
  if(!node||typeof node!=="object"||seen.has(node))return;
  add(node);
  for(const child of Array.isArray(node.children)?node.children:[])visit(child);
 };
 if(typeof root.traverse==="function")root.traverse(add);
 else visit(root);
 return found;
}
export function inspectDH59SceneMeshes(gltf){
 const root=gltf?.scene??gltf;
 const meshes=collectMeshes(root);
 return {schema:"aivault.dh59.scene-mesh-report.v1",meshCount:meshes.length,
  meshes:meshes.map((mesh,index)=>({index,name:typeof mesh.name==="string"?mesh.name:"",
   morphTargetCount:mesh.morphTargetInfluences.length,
   morphTargetNames:Object.entries(mesh.morphTargetDictionary).sort((a,b)=>a[1]-b[1]).map(([name])=>name)})),
  status:meshes.length?"MORPH_MESHES_FOUND":"NO_MORPH_MESHES",
  policy:"EXPLICIT_MESH_AND_MORPH_NAMES_REQUIRED"};
}
export function createDH59GltfMouthController({
 gltf,audio,timeline,scheduler,meshName,meshIndex,visemeToMorphTarget,
 onFrame=()=>{},onState=()=>{}
}={}){
 const root=gltf?.scene??gltf,meshes=collectMeshes(root);
 if(!meshes.length)throw new TypeError("DH59_NO_MORPH_MESHES");
 let candidates;
 if(meshName!==undefined){
  if(typeof meshName!=="string"||!meshName.trim())throw new TypeError("DH59_MESH_NAME_INVALID");
  candidates=meshes.filter(mesh=>mesh.name===meshName);
 }else if(Number.isSafeInteger(meshIndex)&&meshIndex>=0){
  candidates=[meshes[meshIndex]].filter(Boolean);
 }else throw new TypeError("DH59_EXPLICIT_MESH_SELECTOR_REQUIRED");
 if(candidates.length===0)throw new TypeError("DH59_SELECTED_MESH_NOT_FOUND");
 if(candidates.length>1)throw new TypeError("DH59_SELECTED_MESH_AMBIGUOUS");
 const mesh=candidates[0];
 const binding=bindDH52MorphTargets(mesh,timeline,visemeToMorphTarget);
 if(binding.unresolvedReadyEventCount>0)throw new TypeError("DH59_READY_VISEMES_UNMAPPED");
 const controller=createDH53AudioSyncController({audio,mesh,binding,timeline,scheduler,onFrame,onState});
 return {schema:"aivault.dh59.gltf-mouth-controller.v1",meshName:mesh.name??"",
  meshIndex:meshes.indexOf(mesh),binding,controller,
  status:"AUDIO_CLOCK_MORPH_CONTROLLER_CONNECTED",
  limitations:["Requires an already loaded GLTF scene with real morphTargetDictionary and morphTargetInfluences.","Mesh and viseme-to-morph names must be supplied explicitly; no guessing is performed.","Does not load GLB files, create missing morph targets, or guarantee phonetic accuracy.","Browser rendering, real GLB compatibility and iPhone Safari latency remain REQUIRES TEST."],
  dispose(){controller.dispose();}};
}
