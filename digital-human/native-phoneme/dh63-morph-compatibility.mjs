/**
 * DH-63 — Multi-mesh and viseme/morph compatibility inspector.
 * Inspects a loaded GLTF scene without guessing semantic morph names.
 */
const isObject=x=>x!==null&&typeof x==="object";
export function inspectDH63MorphCompatibility(gltf,timeline,mapping={}){
 const root=gltf?.scene??gltf;
 if(!isObject(root))throw new TypeError("DH63_GLTF_SCENE_REQUIRED");
 if(!timeline||timeline.schema!=="aivault.dh51.performance-timeline.v1"||!Array.isArray(timeline.tracks))
  throw new TypeError("DH63_DH51_TIMELINE_REQUIRED");
 if(!isObject(mapping)||Array.isArray(mapping))throw new TypeError("DH63_MAPPING_REQUIRED");
 const track=timeline.tracks.find(x=>x.trackId==="face.mouth.viseme");
 if(!track||!Array.isArray(track.events))throw new TypeError("DH63_VISEME_TRACK_REQUIRED");
 const meshes=[];
 const addMesh=node=>{
  if(!isObject(node)||!node.morphTargetDictionary||!Array.isArray(node.morphTargetInfluences))return;
  const names=Object.entries(node.morphTargetDictionary).sort((a,b)=>a[1]-b[1]).map(([name])=>name);
  meshes.push({meshIndex:meshes.length,name:typeof node.name==="string"?node.name:"",morphTargetCount:node.morphTargetInfluences.length,morphTargetNames:names});
 };
 const visit=node=>{if(!isObject(node))return;addMesh(node);for(const child of Array.isArray(node.children)?node.children:[])visit(child);};
 if(typeof root.traverse==="function")root.traverse(addMesh);
 else visit(root);
 const required=[...new Set(track.events.filter(e=>e.status==="READY").map(e=>e.viseme))];
 const suggestions=meshes.map(mesh=>{
  const checks=required.map(viseme=>{
   const target=mapping[viseme];
   const exists=typeof target==="string"&&mesh.morphTargetNames.includes(target);
   return {viseme,morphTarget:typeof target==="string"?target:null,status:!target?"MAPPING_REQUIRED":exists?"MATCH":"TARGET_NOT_FOUND"};
  });
  return {...mesh,requiredVisemes:required,checks,ready:checks.every(x=>x.status==="MATCH")};
 });
 return {schema:"aivault.dh63.morph-compatibility.v1",meshCount:meshes.length,requiredVisemes:required,
  meshes:suggestions,status:!meshes.length?"NO_MORPH_MESHES":suggestions.some(x=>x.ready)?"COMPATIBLE_MESH_AVAILABLE":"REQUIRES_MAPPING_OR_REVIEW",
  policy:"NO_AUTOMATIC_SEMANTIC_MORPH_GUESSING"};
}
export function createDH63Selection(report,meshIndex){
 if(!report||report.schema!=="aivault.dh63.morph-compatibility.v1"||!Array.isArray(report.meshes))
  throw new TypeError("DH63_REPORT_REQUIRED");
 if(!Number.isSafeInteger(meshIndex)||meshIndex<0||meshIndex>=report.meshes.length)
  throw new RangeError("DH63_MESH_INDEX_INVALID");
 const mesh=report.meshes[meshIndex];
 if(!mesh.ready)throw new TypeError("DH63_SELECTED_MESH_NOT_COMPATIBLE");
 return {meshIndex:mesh.meshIndex,meshName:mesh.name||null,visemeToMorphTarget:Object.fromEntries(mesh.checks.map(x=>[x.viseme,x.morphTarget]))};
}
