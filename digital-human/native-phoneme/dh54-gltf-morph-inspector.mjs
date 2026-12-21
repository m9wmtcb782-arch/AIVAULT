/**
 * DH-54 — glTF/GLB morph-target capability inspector.
 * Accepts a parsed glTF JSON document (GLB JSON chunk or .gltf JSON).
 * Never invents morph target names or treats a static face texture as animation.
 */
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const arr=v=>Array.isArray(v)?v:[];
const issue=(code,path,detail)=>({code,path,detail});
export function inspectDH54GltfMorphTargets(gltf){
 if(!gltf||typeof gltf!=="object"||Array.isArray(gltf))throw new TypeError("DH54_GLTF_DOCUMENT_REQUIRED");
 const meshes=arr(gltf.meshes),nodes=arr(gltf.nodes),scenes=arr(gltf.scenes),animations=arr(gltf.animations);
 const meshReports=[],issues=[];let primitiveCount=0,targetPrimitiveCount=0,animatedWeightChannels=0;
 for(let mi=0;mi<meshes.length;mi++){
  const mesh=meshes[mi],primitives=arr(mesh?.primitives),primitiveReports=[];let expected=null,consistent=true;
  for(let pi=0;pi<primitives.length;pi++){
   const primitive=primitives[pi]??{},targets=arr(primitive.targets);primitiveCount++;if(targets.length)targetPrimitiveCount++;
   if(expected===null)expected=targets.length;else if(targets.length!==expected){consistent=false;issues.push(issue("PRIMITIVE_TARGET_COUNT_MISMATCH",`meshes[${mi}].primitives[${pi}]`,`Expected ${expected}, received ${targets.length}`));}
   for(let ti=0;ti<targets.length;ti++){const target=targets[ti];if(!target||typeof target!=="object"||Array.isArray(target))issues.push(issue("INVALID_MORPH_TARGET",`meshes[${mi}].primitives[${pi}].targets[${ti}]`,"Target must be an object"));else if(!own(target,"POSITION")&&!own(target,"NORMAL")&&!own(target,"TANGENT"))issues.push(issue("EMPTY_MORPH_TARGET",`meshes[${mi}].primitives[${pi}].targets[${ti}]`,"No morph accessor"));}
   primitiveReports.push({primitiveIndex:pi,targetCount:targets.length,targetSemantics:targets.map(t=>Object.keys(t??{}).filter(k=>["POSITION","NORMAL","TANGENT"].includes(k)))});
  }
  const targetCount=expected??0,names=mesh?.extras?.targetNames;
  const validNames=Array.isArray(names)&&names.length===targetCount&&names.every(n=>typeof n==="string"&&n.trim())&&new Set(names).size===names.length;
  if(names!==undefined&&!validNames)issues.push(issue("TARGET_NAMES_INVALID",`meshes[${mi}].extras.targetNames`,"Names must be non-empty, unique, and match target count"));
  const weights=mesh?.weights;
  if(weights!==undefined&&(!Array.isArray(weights)||weights.length!==targetCount||weights.some(w=>!Number.isFinite(w))))issues.push(issue("MESH_WEIGHTS_INVALID",`meshes[${mi}].weights`,"Weights must be finite and match target count"));
  meshReports.push({meshIndex:mi,name:typeof mesh?.name==="string"?mesh.name:"",primitiveCount:primitives.length,targetCount,consistentPrimitiveTargetCount:consistent,targetNames:validNames?names.slice():null,nameToIndex:validNames?Object.fromEntries(names.map((n,i)=>[n,i])):{},weights:Array.isArray(weights)?weights.slice():null,hasMorphTargets:targetCount>0&&consistent,hasNamedMorphTargets:targetCount>0&&validNames,primitives:primitiveReports});
 }
 const nodeReports=[];
 for(let ni=0;ni<nodes.length;ni++){const node=nodes[ni]??{};if(!Number.isInteger(node.mesh))continue;if(node.mesh<0||node.mesh>=meshes.length){issues.push(issue("NODE_MESH_INDEX_INVALID",`nodes[${ni}].mesh`,`Invalid mesh index ${node.mesh}`));continue;}const m=meshReports[node.mesh];nodeReports.push({nodeIndex:ni,name:typeof node.name==="string"?node.name:"",meshIndex:node.mesh,meshName:m.name,targetCount:m.targetCount,targetNames:m.targetNames,hasNamedMorphTargets:m.hasNamedMorphTargets});}
 for(let ai=0;ai<animations.length;ai++)for(let ci=0;ci<arr(animations[ai]?.channels).length;ci++){const channel=animations[ai].channels[ci]??{};if(channel.target?.path!=="weights")continue;animatedWeightChannels++;const ni=channel.target.node;if(!Number.isInteger(ni)||!nodes[ni]||!Number.isInteger(nodes[ni].mesh))issues.push(issue("WEIGHT_ANIMATION_NODE_INVALID",`animations[${ai}].channels[${ci}]`,"Weights channel must target a mesh node"));else if(!meshReports[nodes[ni].mesh]?.hasMorphTargets)issues.push(issue("WEIGHT_ANIMATION_WITHOUT_TARGETS",`animations[${ai}].channels[${ci}]`,"Weights channel targets mesh without morph targets"));}
 const active=new Set(),visit=(i,seen=new Set())=>{if(!Number.isInteger(i)||i<0||i>=nodes.length||seen.has(i))return;seen.add(i);active.add(i);for(const child of arr(nodes[i]?.children))visit(child,seen);};
 const sceneIndex=Number.isInteger(gltf.scene)?gltf.scene:0,scene=scenes[sceneIndex];if(scene)for(const i of arr(scene.nodes))visit(i);
 const sceneMorphNodes=nodeReports.filter(n=>active.has(n.nodeIndex)&&n.targetCount>0),named=sceneMorphNodes.filter(n=>n.hasNamedMorphTargets);
 const status=issues.length?"REQUIRES_REVIEW":named.length?"NAMED_MORPH_TARGETS_AVAILABLE":sceneMorphNodes.length?"MORPH_TARGETS_UNNAMED":meshReports.some(m=>m.hasMorphTargets)?"MORPH_TARGETS_NOT_IN_ACTIVE_SCENE":"NO_MORPH_TARGETS";
 return {schema:"aivault.dh54.gltf-morph-capability.v1",assetVersion:gltf.asset?.version??null,generator:gltf.asset?.generator??null,meshCount:meshes.length,nodeCount:nodes.length,primitiveCount,morphTargetPrimitiveCount:targetPrimitiveCount,animatedWeightChannelCount:animatedWeightChannels,activeSceneIndex:scene?sceneIndex:null,sceneMorphNodeCount:sceneMorphNodes.length,namedSceneMorphNodeCount:named.length,meshes:meshReports,nodes:nodeReports,issues,status,limitations:["Input must already be parsed glTF JSON; binary GLB decoding is not included.","Morph target presence does not prove anatomically correct deformation.","Names are accepted only from mesh.extras.targetNames and are never guessed.","Browser/iPhone rendering and real avatar GLB validation remain REQUIRES TEST."]};
}
export function createDH54ExplicitVisemeMap(report,meshIndex,visemeToTargetName){
 if(!report||report.schema!=="aivault.dh54.gltf-morph-capability.v1")throw new TypeError("DH54_CAPABILITY_REPORT_REQUIRED");
 const mesh=report.meshes[meshIndex];if(!mesh||!mesh.hasNamedMorphTargets)throw new TypeError("DH54_NAMED_MORPH_TARGETS_REQUIRED");
 if(!visemeToTargetName||typeof visemeToTargetName!=="object"||Array.isArray(visemeToTargetName))throw new TypeError("DH54_VISEME_MAP_REQUIRED");
 const mapping={},unmapped=[];for(const [viseme,name] of Object.entries(visemeToTargetName)){if(typeof name!=="string"||!own(mesh.nameToIndex,name)){unmapped.push({viseme,targetName:name,reason:"TARGET_NAME_NOT_FOUND"});continue;}mapping[viseme]={name,index:mesh.nameToIndex[name]};}
 return {schema:"aivault.dh54.explicit-viseme-map.v1",meshIndex,meshName:mesh.name,mapping,unmapped,status:unmapped.length?"REQUIRES_REVIEW":"MAPPED",policy:"EXPLICIT_NAMES_ONLY"};
}
