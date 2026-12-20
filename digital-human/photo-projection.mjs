const EPS=1e-9;
function fail(message){throw new TypeError(message);}
function finiteArray(a,n,label){if(!Array.isArray(a)||a.length!==n||a.some(x=>!Number.isFinite(x)))fail(label+' 格式錯誤');}
function unit(a){const n=Math.hypot(...a);return n>EPS?a.map(x=>x/n):null;}
function dot(a,b){return a.reduce((s,x,i)=>s+x*b[i],0);}
function project(P,p){
 const h=[p[0],p[1],p[2],1],q=P.map(row=>row.reduce((s,x,i)=>s+x*h[i],0));
 if(q[2]<=EPS)return null;
 return {x:q[0]/q[2],y:q[1]/q[2],depth:q[2]};
}
function validateView(view,index){
 if(!view||typeof view.cameraId!=='string'||!view.cameraId.trim())fail('相機 '+index+' 缺少 cameraId');
 if(!Array.isArray(view.projectionMatrix)||view.projectionMatrix.length!==3)fail('投影矩陣必須為 3×4');
 view.projectionMatrix.forEach((r,i)=>finiteArray(r,4,'投影矩陣列 '+i));
 finiteArray(view.cameraCenter,3,'cameraCenter');
 if(!Number.isSafeInteger(view.sourceWidth)||!Number.isSafeInteger(view.sourceHeight)||view.sourceWidth<1||view.sourceHeight<1||view.sourceWidth*view.sourceHeight>40000000)fail('來源照片尺寸不合法');
 if(!/^[a-f0-9]{64}$/i.test(view.sourceImageSha256??''))fail('來源照片必須提供 SHA-256');
 const quality=view.quality??1;
 if(!Number.isFinite(quality)||quality<=0||quality>1)fail('quality 必須介於 0（不含）至 1');
 return {...view,quality};
}
/**
 * Project mesh vertices into calibrated source photographs.
 * UV origin is top-left. This creates mapping metadata only; it does not sample pixels,
 * solve occlusion, fuse textures, or pack a GPU texture atlas.
 */
export function buildPhotoProjection(mesh,views,{minimumFacingCosine=0.05}={}){
 const g=mesh?.geometry;
 if(mesh?.meshVersion!=='aivault-procedural-human-mesh-v1'||!g||
   !Array.isArray(g.positions)||!Array.isArray(g.normals)||g.positions.length!==g.normals.length||
   g.positions.length!==g.vertexCount*3||g.normals.length!==g.vertexCount*3)fail('輸入必須是有效 DH-12 Mesh');
 if(!Array.isArray(views)||views.length<2)fail('照片映射至少需要兩個已校正視角');
 if(!Number.isFinite(minimumFacingCosine)||minimumFacingCosine<0||minimumFacingCosine>=1)fail('minimumFacingCosine 必須介於 0（含）至 1（不含）');
 const ids=new Set(),cameras=views.map((v,i)=>{const x=validateView(v,i);if(ids.has(x.cameraId))fail('cameraId 不可重複');ids.add(x.cameraId);return x;});
 const uv=[],selectedView=[],candidates=[],coverageByView=cameras.map(c=>({cameraId:c.cameraId,projectedVertices:0,selectedVertices:0}));
 for(let i=0;i<g.vertexCount;i++){
  const p=g.positions.slice(i*3,i*3+3),n=unit(g.normals.slice(i*3,i*3+3));
  const found=[];
  if(n)for(let ci=0;ci<cameras.length;ci++){
   const c=cameras[ci],toCamera=unit(c.cameraCenter.map((x,k)=>x-p[k]));
   if(!toCamera)continue;
   const facing=dot(n,toCamera);
   if(facing<minimumFacingCosine)continue;
   const pixel=project(c.projectionMatrix,p);
   if(!pixel||pixel.x<0||pixel.y<0||pixel.x>=c.sourceWidth||pixel.y>=c.sourceHeight)continue;
   const u=pixel.x/c.sourceWidth,v=pixel.y/c.sourceHeight;
   found.push({cameraIndex:ci,cameraId:c.cameraId,u,v,depth:pixel.depth,facing,score:facing*c.quality,sourceImageSha256:c.sourceImageSha256});
   coverageByView[ci].projectedVertices++;
  }
  found.sort((a,b)=>b.score-a.score);
  const best=found[0]??null;
  uv.push(best?best.u: -1,best?best.v:-1);
  selectedView.push(best?best.cameraIndex:-1);
  candidates.push(Object.freeze(found.map(Object.freeze)));
  if(best)coverageByView[best.cameraIndex].selectedVertices++;
 }
 return Object.freeze({
  projectionVersion:'aivault-photo-projection-v1',
  meshVersion:mesh.meshVersion,
  uvOrigin:'TOP_LEFT',
  uv:Object.freeze(uv),
  selectedView:Object.freeze(selectedView),
  candidates:Object.freeze(candidates),
  sourceViews:Object.freeze(cameras.map(c=>Object.freeze({cameraId:c.cameraId,sourceWidth:c.sourceWidth,sourceHeight:c.sourceHeight,sourceImageSha256:c.sourceImageSha256}))),
  coverage:Object.freeze(coverageByView.map(Object.freeze)),
  limitations:Object.freeze(['NO_PIXEL_SAMPLING','NO_OCCLUSION_TEST','NO_TEXTURE_FUSION','NO_TEXTURE_ATLAS_PACKING','NO_PHOTO_GEOMETRY_REFINEMENT']),
  validation:'CALIBRATED_VERTEX_PROJECTION_ONLY',
 });
}
export function validatePhotoProjection(mapping,vertexCount){
 if(mapping?.projectionVersion!=='aivault-photo-projection-v1'||!Number.isSafeInteger(vertexCount)||vertexCount<1||
  mapping.uv?.length!==vertexCount*2||mapping.selectedView?.length!==vertexCount||mapping.candidates?.length!==vertexCount||
  mapping.uv.some(x=>!Number.isFinite(x))||mapping.selectedView.some(i=>!Number.isInteger(i)||i< -1||i>=mapping.sourceViews.length))fail('照片 UV 映射結構無效');
 for(let i=0;i<vertexCount;i++){
  const index=mapping.selectedView[i],u=mapping.uv[i*2],v=mapping.uv[i*2+1];
  if(index===-1){if(u!==-1||v!==-1)fail('未映射頂點必須使用 -1 UV');}
  else if(u<0||u>1||v<0||v>1||!mapping.candidates[i].some(c=>c.cameraIndex===index))fail('UV 或來源視角索引不合法');
 }
 return Object.freeze({valid:true,vertexCount,projectedVertexCount:mapping.selectedView.filter(i=>i>=0).length,sourceViewCount:mapping.sourceViews.length});
}
