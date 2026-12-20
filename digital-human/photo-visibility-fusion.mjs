const EPS=1e-8;
function fail(s){throw new TypeError(s);}
function finiteArray(a,n,label){if(!Array.isArray(a)||a.length!==n||a.some(x=>!Number.isFinite(x)))fail(label+' 格式錯誤');}
const sub=(a,b)=>a.map((x,i)=>x-b[i]), dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0), cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
function rayTriangle(origin,direction,a,b,c,maxDistance){
 const e1=sub(b,a),e2=sub(c,a),p=cross(direction,e2),det=dot(e1,p);
 if(Math.abs(det)<EPS)return null;
 const inv=1/det,tv=sub(origin,a),u=dot(tv,p)*inv;
 if(u< -EPS||u>1+EPS)return null;
 const q=cross(tv,e1),v=dot(direction,q)*inv;
 if(v< -EPS||u+v>1+EPS)return null;
 const t=dot(e2,q)*inv;
 return t>EPS&&t<maxDistance-EPS?t:null;
}
function validateViews(views,mapping){
 if(!Array.isArray(views)||views.length!==mapping.sourceViews.length)fail('來源視角數量與 DH-13 映射不一致');
 const ids=new Set();
 return views.map((v,i)=>{
  if(!v||typeof v.cameraId!=='string'||ids.has(v.cameraId)||v.cameraId!==mapping.sourceViews[i].cameraId)fail('相機識別順序與 DH-13 不一致');
  ids.add(v.cameraId);
  if(!Array.isArray(v.projectionMatrix)||v.projectionMatrix.length!==3)fail('投影矩陣必須為 3×4');
  v.projectionMatrix.forEach((r,j)=>finiteArray(r,4,'投影矩陣列 '+j));
  finiteArray(v.cameraCenter,3,'cameraCenter');
  if(v.sourceWidth!==mapping.sourceViews[i].sourceWidth||v.sourceHeight!==mapping.sourceViews[i].sourceHeight||v.sourceImageSha256!==mapping.sourceViews[i].sourceImageSha256)fail('照片尺寸或 SHA-256 與投影紀錄不一致');
  const quality=v.quality??1;if(!Number.isFinite(quality)||quality<=0||quality>1)fail('quality 必須介於 0（不含）至 1');
  return {...v,quality};
 });
}
function occludedByMesh(origin,target,triangles,positions,indices,vertexIndex){
 const ray=sub(target,origin),distance=Math.hypot(...ray);
 if(distance<EPS)return true;
 const dir=ray.map(x=>x/distance),tol=Math.max(1e-5,distance*1e-5);
 for(let k=0;k<indices.length;k+=3){
  const ids=[indices[k],indices[k+1],indices[k+2]];
  if(ids.includes(vertexIndex))continue;
  const a=positions.slice(ids[0]*3,ids[0]*3+3),b=positions.slice(ids[1]*3,ids[1]*3+3),c=positions.slice(ids[2]*3,ids[2]*3+3);
  if(rayTriangle(origin,dir,a,b,c,distance-tol)!==null)return true;
 }
 return false;
}
/**
 * Perform CPU vertex-ray visibility tests and calculate normalized multi-view
 * blending weights. This is vertex visibility, not full per-pixel z-buffering.
 */
export function buildPhotoVisibilityFusion(mesh,mapping,views,{edgePenalty=0.2,maxRayTests=25000000}={}){
 const g=mesh?.geometry;
 if(mesh?.meshVersion!=='aivault-procedural-human-mesh-v1'||!g||!Array.isArray(g.positions)||!Array.isArray(g.indices)||g.positions.length!==g.vertexCount*3||g.normals.length!==g.positions.length||g.indices.length%3!==0||g.indices.some(i=>!Number.isInteger(i)||i<0||i>=g.vertexCount))fail('DH-12 Mesh 幾何無效');
 if(mapping?.projectionVersion!=='aivault-photo-projection-v1'||mapping.meshVersion!==mesh.meshVersion||mapping.uv?.length!==g.vertexCount*2||mapping.candidates?.length!==g.vertexCount)fail('DH-13 照片投影資料與 Mesh 不匹配');
 if(!Number.isFinite(edgePenalty)||edgePenalty<0||edgePenalty>0.9)fail('edgePenalty 必須介於 0 至 0.9');\n if(!Number.isSafeInteger(maxRayTests)||maxRayTests<1)fail('maxRayTests 必須是正整數');\n const rayCount=mapping.candidates.reduce((n,list)=>n+(Array.isArray(list)?list.length:0),0);\n if(rayCount*triangles>maxRayTests)fail('遮擋測試超出 CPU 運算上限；請降低網格面數或視角數');
 const cameras=validateViews(views,mapping),triangles=g.indices.length/3;
 const visibility=[],blendWeights=[],selectedView=[],stats=cameras.map(c=>({cameraId:c.cameraId,testedVertices:0,visibleVertices:0,occludedVertices:0,selectedVertices:0}));
 for(let i=0;i<g.vertexCount;i++){
  const point=g.positions.slice(i*3,i*3+3),candidates=mapping.candidates[i]??[],visible=[];
  for(const candidate of candidates){
   const camera=cameras[candidate.cameraIndex];if(!camera)continue;
   stats[candidate.cameraIndex].testedVertices++;
   const blocked=occludedByMesh(camera.cameraCenter,point,triangles,g.positions,g.indices,i);
   if(blocked){stats[candidate.cameraIndex].occludedVertices++;continue;}
   stats[candidate.cameraIndex].visibleVertices++;
   const edge=Math.min(candidate.u,1-candidate.u,candidate.v,1-candidate.v);
   const edgeFactor=1-edgePenalty*(1-Math.min(1,edge*10));
   const score=Math.max(0,candidate.facing)*camera.quality*edgeFactor;
   if(score>0)visible.push({cameraIndex:candidate.cameraIndex,cameraId:candidate.cameraId,u:candidate.u,v:candidate.v,score,sourceImageSha256:candidate.sourceImageSha256});
  }
  visible.sort((a,b)=>b.score-a.score);
  const sum=visible.reduce((s,c)=>s+c.score,0);
  const weights=visible.map(c=>Object.freeze({...c,weight:c.score/sum}));
  visibility.push(Object.freeze({vertexIndex:i,visibleViewCount:visible.length,occludedViewCount:candidates.length-visible.length,unmapped:candidates.length===0}));
  blendWeights.push(Object.freeze(weights));
  const selected=weights[0]??null;selectedView.push(selected?selected.cameraIndex:-1);
  if(selected)stats[selected.cameraIndex].selectedVertices++;
 }
 return Object.freeze({
  fusionVersion:'aivault-photo-visibility-fusion-v1',meshVersion:mesh.meshVersion,projectionVersion:mapping.projectionVersion,
  vertexVisibility:Object.freeze(visibility),blendWeights:Object.freeze(blendWeights),selectedView:Object.freeze(selectedView),
  sourceViews:Object.freeze(cameras.map(c=>Object.freeze({cameraId:c.cameraId,sourceImageSha256:c.sourceImageSha256}))),
  statistics:Object.freeze(stats.map(Object.freeze)),
  geometryTriangleCount:triangles,
  limitations:Object.freeze(['VERTEX_RAY_VISIBILITY_ONLY','NO_PIXEL_COLOR_SAMPLING','NO_TRIANGLE_RASTER_Z_BUFFER','NO_TEXTURE_ATLAS','NO_IMAGE_BLEND_EXECUTED']),
  validation:'CPU_RAY_OCCLUSION_AND_NORMALIZED_VIEW_WEIGHTS',
 });
}
export function validatePhotoVisibilityFusion(result,vertexCount){
 if(result?.fusionVersion!=='aivault-photo-visibility-fusion-v1'||!Number.isSafeInteger(vertexCount)||vertexCount<1||result.vertexVisibility?.length!==vertexCount||result.blendWeights?.length!==vertexCount||result.selectedView?.length!==vertexCount)fail('DH-14 融合結果結構無效');
 for(let i=0;i<vertexCount;i++){
  const weights=result.blendWeights[i],sum=weights.reduce((s,x)=>s+x.weight,0);
  if(weights.some(x=>!Number.isFinite(x.weight)||x.weight<0||x.weight>1||!Number.isInteger(x.cameraIndex)||x.cameraIndex<0||x.cameraIndex>=result.sourceViews.length))fail('DH-14 融合權重無效');
  if(weights.length&&Math.abs(sum-1)>1e-5)fail('DH-14 多視角權重未正規化');
  if(!weights.length&&result.selectedView[i]!==-1)fail('無可見來源卻指定了視角');
  if(weights.length&&result.selectedView[i]!==weights[0].cameraIndex)fail('主要來源視角不一致');
 }
 return Object.freeze({valid:true,vertexCount,visibleVertexCount:result.blendWeights.filter(x=>x.length>0).length,sourceViewCount:result.sourceViews.length});
}
