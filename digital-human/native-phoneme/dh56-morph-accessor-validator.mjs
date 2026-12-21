/**
 * DH-56 — glTF morph accessor structural validator.
 * Validates JSON metadata only; it never reads BIN bytes or fetches external buffers.
 */
const COMPONENT_BYTES={5120:1,5121:1,5122:2,5123:2,5125:4,5126:4};
const TYPE_COMPONENTS={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT2:4,MAT3:9,MAT4:16};
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const arr=v=>Array.isArray(v)?v:[];
const issue=(code,path,detail)=>({code,path,detail});
const integer=(v,min=0)=>Number.isSafeInteger(v)&&v>=min;
function validateAccessor(gltf,index,path,expectedCount,issues){
 const accessors=arr(gltf.accessors),views=arr(gltf.bufferViews),buffers=arr(gltf.buffers);
 if(!integer(index)||!accessors[index]){issues.push(issue("ACCESSOR_INDEX_INVALID",path,"Invalid accessor index "+index));return null;}
 const a=accessors[index],componentBytes=COMPONENT_BYTES[a.componentType],components=TYPE_COMPONENTS[a.type];
 if(!componentBytes||!components){issues.push(issue("ACCESSOR_FORMAT_UNSUPPORTED",path,"Unknown componentType or accessor type"));return a;}
 if(!integer(a.count,1))issues.push(issue("ACCESSOR_COUNT_INVALID",path,"Accessor count must be a positive integer"));
 if(expectedCount!==null&&a.count!==expectedCount)issues.push(issue("MORPH_ACCESSOR_COUNT_MISMATCH",path,"Expected "+expectedCount+", received "+a.count));
 if(a.componentType!==5126||a.type!=="VEC3")issues.push(issue("MORPH_ACCESSOR_FORMAT_INVALID",path,"Morph POSITION/NORMAL/TANGENT accessor must be FLOAT VEC3"));
 const byteOffset=a.byteOffset??0,elementBytes=componentBytes*components;
 if(!integer(byteOffset)||byteOffset%componentBytes!==0)issues.push(issue("ACCESSOR_BYTE_OFFSET_INVALID",path,"Accessor byteOffset must be nonnegative and component-aligned"));
 if(a.bufferView===undefined){
  if(!a.sparse)issues.push(issue("ACCESSOR_STORAGE_MISSING",path,"Accessor has neither bufferView nor sparse data"));
  else issues.push(issue("SPARSE_ACCESSOR_REQUIRES_REVIEW",path,"Sparse accessor metadata is not expanded by this validator"));
  return a;
 }
 if(!integer(a.bufferView)||!views[a.bufferView]){issues.push(issue("BUFFER_VIEW_INDEX_INVALID",path,"Invalid bufferView index "+a.bufferView));return a;}
 const view=views[a.bufferView],buffer=buffers[view.buffer];
 if(!integer(view.buffer)||!buffer)issues.push(issue("BUFFER_INDEX_INVALID",path,"Invalid buffer index "+view.buffer));
 const viewOffset=view.byteOffset??0,viewLength=view.byteLength,stride=view.byteStride??elementBytes;
 if(!integer(viewOffset)||!integer(viewLength)||!integer(stride,elementBytes))issues.push(issue("BUFFER_VIEW_LAYOUT_INVALID",path,"Invalid bufferView offset, length or stride"));
 if(view.byteStride!==undefined&&(view.byteStride>252||view.byteStride%4!==0))issues.push(issue("BUFFER_VIEW_STRIDE_INVALID",path,"Vertex byteStride must be a multiple of 4 and no greater than 252"));
 if(integer(viewOffset)&&integer(byteOffset)&&((viewOffset+byteOffset)%componentBytes!==0))issues.push(issue("ACCESSOR_ALIGNMENT_INVALID",path,"Combined buffer/accessor offset is not component-aligned"));
 if(integer(a.count,1)&&integer(byteOffset)&&integer(stride,elementBytes)&&integer(viewLength)){
  const required=byteOffset+(a.count-1)*stride+elementBytes;
  if(required>viewLength)issues.push(issue("ACCESSOR_OUT_OF_BUFFER_VIEW",path,"Accessor requires "+required+" bytes but view has "+viewLength));
 }
 if(buffer&&integer(viewOffset)&&integer(viewLength)&&integer(buffer.byteLength)&&viewOffset+viewLength>buffer.byteLength)issues.push(issue("BUFFER_VIEW_OUT_OF_BUFFER",path,"Buffer view exceeds declared buffer byteLength"));
 return a;
}
export function validateDH56MorphAccessors(gltf){
 if(!gltf||typeof gltf!=="object"||Array.isArray(gltf))throw new TypeError("DH56_GLTF_DOCUMENT_REQUIRED");
 const meshes=arr(gltf.meshes),reports=[],issues=[];let checked=0;
 for(let mi=0;mi<meshes.length;mi++){
  const mesh=meshes[mi]??{},primitives=arr(mesh.primitives),primitiveReports=[];
  for(let pi=0;pi<primitives.length;pi++){
   const primitive=primitives[pi]??{},targets=arr(primitive.targets),basePosition=primitive.attributes?.POSITION;
   let baseCount=null;
   if(basePosition!==undefined){const base=arr(gltf.accessors)[basePosition];if(base&&integer(base.count,1))baseCount=base.count;else issues.push(issue("BASE_POSITION_ACCESSOR_INVALID","meshes["+mi+"].primitives["+pi+"].attributes.POSITION","Base POSITION accessor is missing or invalid"));}
   else if(targets.length)issues.push(issue("BASE_POSITION_MISSING","meshes["+mi+"].primitives["+pi+"]","Morph targets require a base POSITION attribute"));
   const targetReports=[];
   for(let ti=0;ti<targets.length;ti++){
    const target=targets[ti]??{},attributes={};
    for(const semantic of ["POSITION","NORMAL","TANGENT"]){
     if(target[semantic]===undefined)continue;
     checked++;const path="meshes["+mi+"].primitives["+pi+"].targets["+ti+"]."+semantic,before=issues.length;
     const accessor=validateAccessor(gltf,target[semantic],path,baseCount,issues);
     attributes[semantic]={accessorIndex:target[semantic],count:accessor?.count??null,valid:issues.length===before};
    }
    targetReports.push({targetIndex:ti,attributes});
   }
   primitiveReports.push({primitiveIndex:pi,basePositionAccessor:basePosition??null,baseVertexCount:baseCount,targetCount:targets.length,targets:targetReports});
  }
  reports.push({meshIndex:mi,name:mesh.name??"",primitiveCount:primitives.length,primitives:primitiveReports});
 }
 return {schema:"aivault.dh56.morph-accessor-validation.v1",meshCount:meshes.length,checkedMorphAccessorCount:checked,issues,status:issues.length?"REQUIRES_REVIEW":"STRUCTURE_VALID",reports,limitations:["Validates glTF JSON accessor metadata only; does not read binary buffer bytes.","Sparse accessors are flagged for review rather than expanded.","A structurally valid accessor does not prove correct facial deformation or texture quality."]};
}
