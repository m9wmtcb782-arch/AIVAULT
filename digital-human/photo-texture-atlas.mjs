function fail(s){throw new TypeError(s);}
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
function sampleBilinear(rgba,width,height,u,v){
 const x=clamp(u,0,1)*(width-1),y=clamp(v,0,1)*(height-1);
 const x0=Math.floor(x),y0=Math.floor(y),x1=Math.min(width-1,x0+1),y1=Math.min(height-1,y0+1);
 const tx=x-x0,ty=y-y0,out=[0,0,0,0];
 for(let c=0;c<4;c++){
  const a=rgba[(y0*width+x0)*4+c],b=rgba[(y0*width+x1)*4+c],d=rgba[(y1*width+x0)*4+c],e=rgba[(y1*width+x1)*4+c];
  out[c]=(a*(1-tx)+b*tx)*(1-ty)+(d*(1-tx)+e*tx)*ty;
 }
 return out;
}
function validateSourceViews(views,fusion){
 if(!Array.isArray(views)||views.length!==fusion.sourceViews.length)fail('來源照片數量與 DH-14 融合紀錄不一致');
 return views.map((v,i)=>{
  const expected=fusion.sourceViews[i];
  if(!v||v.cameraId!==expected.cameraId||v.sourceImageSha256!==expected.sourceImageSha256)fail('來源照片識別或 SHA-256 與 DH-14 不一致');
  if(!Number.isSafeInteger(v.width)||!Number.isSafeInteger(v.height)||v.width<1||v.height<1||v.width*v.height>40000000)fail('來源照片尺寸不合法');
  if(v.width!==fusion.sourceDimensions?.[i]?.width&&fusion.sourceDimensions)fail('來源照片寬度與融合紀錄不一致');
  if(v.height!==fusion.sourceDimensions?.[i]?.height&&fusion.sourceDimensions)fail('來源照片高度與融合紀錄不一致');
  if(!ArrayBuffer.isView(v.rgba)||v.rgba.BYTES_PER_ELEMENT!==1||v.rgba instanceof DataView||v.rgba.length!==v.width*v.height*4)fail('來源照片必須提供完整 RGBA 8-bit 像素緩衝');
  return v;
 });
}
/**
 * CPU triangle-chart texture atlas. Each mesh triangle receives a separate
 * right-triangle UV chart. Per-texel RGB is sampled from source photos using
 * DH-14 vertex visibility and barycentrically interpolated camera weights.
 */
export function buildPhotoTextureAtlas(mesh,fusion,sourceViews,{cellSize=16,maxTextureDimension=2048,maxAtlasPixels=4194304,maxTriangles=10000}={}){
 const g=mesh?.geometry;
 if(mesh?.meshVersion!=='aivault-procedural-human-mesh-v1'||!g||!Array.isArray(g.positions)||!Array.isArray(g.indices)||g.positions.length!==g.vertexCount*3||g.indices.length%3!==0||g.indices.some(i=>!Number.isInteger(i)||i<0||i>=g.vertexCount))fail('DH-12 Mesh 幾何無效');
 const triangles=g.indices.length/3;
 if(!Number.isInteger(cellSize)||cellSize<4||cellSize>128)fail('cellSize 必須介於 4 至 128');
 if(!Number.isInteger(maxTextureDimension)||maxTextureDimension<cellSize||maxTextureDimension>8192)fail('maxTextureDimension 不合法');
 if(!Number.isSafeInteger(maxAtlasPixels)||maxAtlasPixels<cellSize*cellSize)fail('maxAtlasPixels 不合法');
 if(!Number.isSafeInteger(maxTriangles)||maxTriangles<1||triangles<1||triangles>maxTriangles)fail('三角面數量超出限制');
 if(fusion?.fusionVersion!=='aivault-photo-visibility-fusion-v1'||fusion.meshVersion!==mesh.meshVersion||fusion.blendWeights?.length!==g.vertexCount||fusion.selectedView?.length!==g.vertexCount)fail('DH-14 融合資料與 Mesh 不匹配');
 const views=validateSourceViews(sourceViews,fusion);
 if(views.length<2||views.length>8)fail('來源照片視角必須介於 2 至 8');
 const columns=Math.floor(maxTextureDimension/cellSize);
 const rows=Math.ceil(triangles/columns),width=Math.min(columns,triangles)*cellSize,height=rows*cellSize;
 if(width>maxTextureDimension||height>maxTextureDimension||width*height>maxAtlasPixels)fail('Texture Atlas 超出尺寸或記憶體上限');
 const rgba=new Uint8Array(width*height*4),faceUv=new Float32Array(triangles*6),faceCharts=[];
 let covered=0,unfilled=0,mixed=0;
 for(let face=0;face<triangles;face++){
  const col=face%columns,row=Math.floor(face/columns),ox=col*cellSize,oy=row*cellSize;
  const ids=[g.indices[face*3],g.indices[face*3+1],g.indices[face*3+2]];
  const vertexMaps=ids.map(id=>new Map((fusion.blendWeights[id]??[]).map(x=>[x.cameraIndex,x])));
  const common=[...vertexMaps[0].keys()].filter(i=>vertexMaps[1].has(i)&&vertexMaps[2].has(i));
  const uvCorners=[[0,0],[cellSize-1,0],[0,cellSize-1]];
  for(let k=0;k<3;k++){faceUv[face*6+k*2]=(ox+uvCorners[k][0])/width;faceUv[face*6+k*2+1]=(oy+uvCorners[k][1])/height;}
  faceCharts.push(Object.freeze({faceIndex:face,originX:ox,originY:oy,size:cellSize,vertexIndices:Object.freeze(ids),commonSourceViews:Object.freeze(common)}));
  for(let py=0;py<cellSize;py++)for(let px=0;px<cellSize-py;px++){
   const b1=px/(cellSize-1),b2=py/(cellSize-1),b0=1-b1-b2;
   let total=0,channels=[0,0,0,0],used=0;
   for(const cameraIndex of common){
    const a=vertexMaps[0].get(cameraIndex),b=vertexMaps[1].get(cameraIndex),c=vertexMaps[2].get(cameraIndex);
    const weight=b0*a.weight+b1*b.weight+b2*c.weight;
    if(weight<=0)continue;
    const u=b0*a.u+b1*b.u+b2*c.u,v=b0*a.v+b1*b.v+b2*c.v;
    const color=sampleBilinear(views[cameraIndex].rgba,views[cameraIndex].width,views[cameraIndex].height,u,v);
    const alpha=color[3]/255,contribution=weight*alpha;
    if(contribution<=0)continue;
    for(let ch=0;ch<4;ch++)channels[ch]+=color[ch]*contribution;
    total+=contribution;used++;
   }
   const offset=((oy+py)*width+ox+px)*4;
   if(total<=0){unfilled++;continue;}
   rgba[offset]=Math.round(clamp(channels[0]/total,0,255));
   rgba[offset+1]=Math.round(clamp(channels[1]/total,0,255));
   rgba[offset+2]=Math.round(clamp(channels[2]/total,0,255));
   rgba[offset+3]=Math.round(clamp(total,0,1)*255);
   covered++;if(used>1)mixed++;
  }
 }
 return Object.freeze({
  textureVersion:'aivault-photo-texture-atlas-v1',meshVersion:mesh.meshVersion,fusionVersion:fusion.fusionVersion,
  width,height,channels:4,format:'RGBA8',origin:'TOP_LEFT',rgba,faceUv,faceCharts:Object.freeze(faceCharts),
  coverage:Object.freeze({coveredTexels:covered,unfilledTexels:unfilled,multiViewBlendedTexels:mixed,triangleCount:triangles,coverageRatio:covered/(covered+unfilled)}),
  sourceViews:Object.freeze(views.map(v=>Object.freeze({cameraId:v.cameraId,width:v.width,height:v.height,sourceImageSha256:v.sourceImageSha256}))),
  limitations:Object.freeze(['ONE_UV_CHART_PER_TRIANGLE','NO_SEAM_STITCHING_OR_PADDING_DILATION','VISIBILITY_INHERITED_FROM_DH14_VERTEX_TESTS','NO_PER_TEXEL_OCCLUSION_RAY','NO_GEOMETRY_OR_TEXTURE_REFINEMENT']),
  validation:'CPU_RGBA_ATLAS_WITH_BARYCENTRIC_MULTI_VIEW_SAMPLING',
 });
}
export function validatePhotoTextureAtlas(atlas,triangleCount){
 if(atlas?.textureVersion!=='aivault-photo-texture-atlas-v1'||!Number.isSafeInteger(triangleCount)||triangleCount<1||atlas.faceCharts?.length!==triangleCount||atlas.faceUv?.length!==triangleCount*6||atlas.rgba?.length!==atlas.width*atlas.height*4||atlas.width<1||atlas.height<1)fail('DH-15 Texture Atlas 結構無效');
 if(atlas.coverage.coveredTexels+atlas.coverage.unfilledTexels!==triangleCount*(atlas.faceCharts[0].size*(atlas.faceCharts[0].size+1)/2))fail('DH-15 Coverage 統計不一致');
 return Object.freeze({valid:true,width:atlas.width,height:atlas.height,triangleCount,coveredTexels:atlas.coverage.coveredTexels,unfilledTexels:atlas.coverage.unfilledTexels});
}
