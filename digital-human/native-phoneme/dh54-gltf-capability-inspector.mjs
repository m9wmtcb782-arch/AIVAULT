/**
 * DH-54 — GLTF face capability inspector.
 * Inspects an already-loaded GLTF object; does not download or mutate assets.
 */
const canonicalAliases={
 OPEN:["open","mouthopen","visemeaa","aa","jawopen"],
 ROUND:["round","mouthround","visemeou","ou","mouthpucker","pucker"],
 WIDE:["wide","mouthwide","visimeee","visime","ee","smile"],
 CLOSED:["closed","mouthclosed","visimembp","mbp","lipsclosed"],
 FV:["fv","visimefv","mouthfv","teethlip"],
 TH:["th","visimeth","tongueout","mouthth"]
};
const normalize=s=>String(s??"").toLowerCase().replace(/[^a-z0-9]/g,"");
const finite=Number.isFinite;

function walk(root,visit){
 const seen=new Set(),stack=[root];
 while(stack.length){
  const node=stack.pop();
  if(!node||seen.has(node))continue;
  seen.add(node);visit(node);
  if(Array.isArray(node.children))for(let i=node.children.length-1;i>=0;i--)stack.push(node.children[i]);
 }
}
export function inspectDH54GltfAsset(gltf){
 const scene=gltf?.scene;
 if(!scene)throw new TypeError("DH54_GLTF_SCENE_REQUIRED");
 const meshes=[],bones=[],nodeNames=[];
 walk(scene,node=>{
  if(typeof node.name==="string"&&node.name)nodeNames.push(node.name);
  if(node.isBone)bones.push({name:node.name||"",parentName:node.parent?.name||null});
  if(node.isMesh||node.isSkinnedMesh){
   const dict=node.morphTargetDictionary&&typeof node.morphTargetDictionary==="object"
    ?node.morphTargetDictionary:{};
   const influences=Array.isArray(node.morphTargetInfluences)?node.morphTargetInfluences:[];
   const targets=Object.entries(dict).map(([name,index])=>({
    name,index,normalizedName:normalize(name),
    valid:Number.isInteger(index)&&index>=0&&index<influences.length
   }));
   const suggestions={};
   for(const [viseme,aliases] of Object.entries(canonicalAliases)){
    const matches=targets.filter(t=>aliases.includes(t.normalizedName));
    if(matches.length)suggestions[viseme]=matches.map(t=>({name:t.name,index:t.index}));
   }
   meshes.push({
    name:node.name||"",isSkinnedMesh:!!node.isSkinnedMesh,
    morphTargetCount:influences.length,targets,
    suggestions,
    capability:targets.length?"MORPH_TARGETS_PRESENT":"NO_MORPH_TARGETS"
   });
  }
 });
 const clips=Array.isArray(gltf.animations)?gltf.animations:[];
 const facialClips=clips.filter(c=>/face|mouth|lip|viseme|jaw/i.test(c.name||""));
 const hasMorphTargets=meshes.some(m=>m.targets.length>0);
 return {
  schema:"aivault.dh54.gltf-capability-report.v1",
  assetName:gltf.asset?.generator||gltf.parser?.json?.asset?.generator||null,
  meshCount:meshes.length,skinnedMeshCount:meshes.filter(m=>m.isSkinnedMesh).length,
  boneCount:bones.length,animationClipCount:clips.length,
  facialAnimationClipNames:facialClips.map(c=>c.name),
  hasMorphTargets,
  facialCapability:hasMorphTargets?"MORPH_TARGETS_PRESENT":"NOT_PRESENT_IN_INSPECTED_GLTF",
  meshes,bones,sceneNodeNames:nodeNames,
  status:hasMorphTargets?"INSPECTED_REQUIRES_MAPPING":"NO_MORPH_TARGETS_FOUND",
  limitations:[
   "Inspects only the supplied, already-loaded GLTF scene; it does not fetch or parse GLB bytes.",
   "Morph target names are evidence, not proof of correct facial deformation.",
   "Alias matches are suggestions only and require explicit human confirmation.",
   "A rigged body or skeletal animation does not imply facial morph targets exist."
  ]
 };
}

export function createDH54ExplicitVisemeMap(report,meshName,approvedMap){
 if(!report||report.schema!=="aivault.dh54.gltf-capability-report.v1")
  throw new TypeError("DH54_CAPABILITY_REPORT_REQUIRED");
 if(!Array.isArray(approvedMap)||!approvedMap.length)
  throw new TypeError("DH54_APPROVED_MAP_REQUIRED");
 const mesh=report.meshes.find(m=>m.name===meshName);
 if(!mesh)throw new RangeError("DH54_MESH_NOT_FOUND");
 const allowed=new Map(mesh.targets.filter(t=>t.valid).map(t=>[t.name,t.index]));
 const mapping={};
 for(const item of approvedMap){
  if(!item||typeof item.viseme!=="string"||!item.viseme||
     typeof item.morphTarget!=="string"||!allowed.has(item.morphTarget))
   throw new TypeError("DH54_APPROVED_TARGET_INVALID");
  if(mapping[item.viseme])throw new TypeError("DH54_DUPLICATE_VISEME");
  mapping[item.viseme]={name:item.morphTarget,index:allowed.get(item.morphTarget)};
 }
 return {schema:"aivault.dh54.explicit-viseme-map.v1",meshName,
  mapping,sourceReportSchema:report.schema,approval:"CALLER_CONFIRMED",
  status:"READY_FOR_DH52_BINDING"};
}
