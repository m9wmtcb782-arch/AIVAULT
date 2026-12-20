import { buildPhotoTextureAtlas } from './photo-texture-atlas.mjs';
function fail(s){throw new TypeError(s);}
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
function median(values){if(!values.length)return null;const a=[...values].sort((x,y)=>x-y),m=Math.floor(a.length/2);return a.length%2?a[m]:(a[m-1]+a[m])/2;}
function bilinear(rgba,w,h,u,v){
 const x=clamp(u,0,1)*(w-1),y=clamp(v,0,1)*(h-1),x0=Math.floor(x),y0=Math.floor(y),x1=Math.min(w-1,x0+1),y1=Math.min(h-1,y0+1),tx=x-x0,ty=y-y0,out=[];
 for(let c=0;c<3;c++){const a=rgba[(y0*w+x0)*4+c],b=rgba[(y0*w+x1)*4+c],d=rgba[(y1*w+x0)*4+c],e=rgba[(y1*w+x1)*4+c];out.push((a*(1-tx)+b*tx)*(1-ty)+(d*(1-tx)+e*tx)*ty);}
 return out;
}
function validate(mesh,fusion,views){
 if(mesh?.meshVersion!=='aivault-procedural-human-mesh-v1'||!mesh.geometry||!Number.isSafeInteger(mesh.geometry.vertexCount))fail('DH-12 Mesh 無效');
 if(fusion?.fusionVersion!=='aivault-photo-visibility-fusion-v1'||fusion.meshVersion!==mesh.meshVersion||fusion.blendWeights?.length!==mesh.geometry.vertexCount)fail('DH-14 融合資料無效');
 if(!Array.isArray(views)||views.length!==fusion.sourceViews.length||views.length<2||views.length>8)fail('來源照片視角數量無效');
 return views.map((v,i)=>{
  const p=fusion.sourceViews[i];
  if(!v||v.cameraId!==p.cameraId||v.sourceImageSha256!==p.sourceImageSha256)fail('來源照片 provenance 不一致');
  if(!Number.isSafeInteger(v.width)||!Number.isSafeInteger(v.height)||v.width<1||v.height<1||v.width*v.height>40000000||!ArrayBuffer.isView(v.rgba)||v.rgba instanceof DataView||v.rgba.BYTES_PER_ELEMENT!==1||v.rgba.length!==v.width*v.height*4)fail('來源照片 RGBA8 緩衝或尺寸無效');
  return v;
 });
}
/**
 * Estimate conservative per-camera RGB gains from mesh vertices observed by
 * at least two cameras. This is a global exposure/white-balance approximation,
 * not intrinsic color recovery; callers may disable it.
 */
export function estimatePhotoColorGains(mesh,fusion,sourceViews,{minimumSharedSamples=12,minGain=0.8,maxGain=1.25}={}){
 const views=validate(mesh,fusion,sourceViews);
 if(!Number.isSafeInteger(minimumSharedSamples)||minimumSharedSamples<1||!Number.isFinite(minGain)||!Number.isFinite(maxGain)||minGain<=0||maxGain<minGain)fail('色彩校正參數無效');
 const samples=views.map(()=>[[],[],[]]);
 for(let vertex=0;vertex<mesh.geometry.vertexCount;vertex++){
  const candidates=fusion.blendWeights[vertex]??[];
  const seen=candidates.filter(c=>Number.isInteger(c.cameraIndex)&&c.cameraIndex>=0&&c.cameraIndex<views.length&&Number.isFinite(c.u)&&Number.isFinite(c.v)&&Number.isFinite(c.weight)&&c.weight>0);
  if(seen.length<2)continue;
  for(const c of seen){const rgb=bilinear(views[c.cameraIndex].rgba,views[c.cameraIndex].width,views[c.cameraIndex].height,c.u,c.v);for(let ch=0;ch<3;ch++)samples[c.cameraIndex][ch].push(rgb[ch]);}
 }
 const medians=samples.map(channels=>channels.map(median));
 const usable=medians.map((m,i)=>({i,m,count:samples[i][0].length})).filter(x=>x.count>=minimumSharedSamples&&x.m.every(v=>v!==null&&v>1));
 const target=[0,1,2].map(ch=>median(usable.map(x=>x.m[ch])));
 const gains=views.map((v,i)=>{
  const item=usable.find(x=>x.i===i);
  return item?item.m.map((value,ch)=>clamp(target[ch]/value,minGain,maxGain)):[1,1,1];
 });
 return Object.freeze({colorBalanceVersion:'aivault-photo-color-gains-v1',method:'SHARED_VISIBLE_VERTEX_MEDIAN',minimumSharedSamples,sharedSampleCounts:Object.freeze(samples.map(x=>x[0].length)),cameraMedians:Object.freeze(medians.map(Object.freeze)),targetMedian:Object.freeze(target),gains:Object.freeze(gains.map(Object.freeze)),adjustedCameraCount:usable.length,limitations:Object.freeze(['GLOBAL_PER_CAMERA_RGB_GAIN_ONLY','NO_GAMUT_OR_GAMMA_MATCHING','NO_INTRINSIC_ALBEDO_RECOVERY','SAMPLE_DISTRIBUTION_CAN_BIAS_ESTIMATE'])});
}
function applyGains(views,gains){
 return views.map((v,i)=>{
  const rgba=new Uint8Array(v.rgba.length),gain=gains[i];
  for(let p=0;p<v.rgba.length;p+=4){rgba[p]=Math.round(clamp(v.rgba[p]*gain[0],0,255));rgba[p+1]=Math.round(clamp(v.rgba[p+1]*gain[1],0,255));rgba[p+2]=Math.round(clamp(v.rgba[p+2]*gain[2],0,255));rgba[p+3]=v.rgba[p+3];}
  return {...v,rgba};
 });
}
/**
 * Extends chart-edge RGB into unused texels inside the same triangle cell.
 * Padding alpha remains zero so it is available for filtering without expanding
 * the visible silhouette or bleeding across neighboring charts.
 */
export function dilateTextureAtlasPadding(atlas,{paddingPixels=2,maxPaddingPixels=16}={}){
 if(atlas?.textureVersion!=='aivault-photo-texture-atlas-v1'||!Number.isInteger(atlas.width)||!Number.isInteger(atlas.height)||!(atlas.rgba instanceof Uint8Array)||atlas.rgba.length!==atlas.width*atlas.height*4||!Array.isArray(atlas.faceCharts))fail('DH-15 Texture Atlas 無效');
 if(!Number.isInteger(paddingPixels)||paddingPixels<0||paddingPixels>maxPaddingPixels||!Number.isInteger(maxPaddingPixels)||maxPaddingPixels<0||maxPaddingPixels>32)fail('paddingPixels 超出限制');
 const rgba=new Uint8Array(atlas.rgba),paddingMask=new Uint8Array(atlas.width*atlas.height),radius2=paddingPixels*paddingPixels;
 let padded=0;
 for(const chart of atlas.faceCharts){
  const {originX:ox,originY:oy,size}=chart;
  if(!Number.isInteger(ox)||!Number.isInteger(oy)||!Number.isInteger(size)||ox<0||oy<0||size<1||ox+size>atlas.width||oy+size>atlas.height)fail('UV Chart 範圍無效');
  const count=size*size,nearest=new Int32Array(count),distance=new Uint8Array(count),queue=new Int32Array(count);
  nearest.fill(-1);distance.fill(255);
  let head=0,tail=0;
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){const local=y*size+x,p=((oy+y)*atlas.width+ox+x)*4;if(rgba[p+3]>0){nearest[local]=local;distance[local]=0;queue[tail++]=local;}}
  while(head<tail){
   const local=queue[head++],x=local%size,y=Math.floor(local/size),nextDistance=distance[local]+1;
   if(nextDistance>paddingPixels)continue;
   for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
    if(dx===0&&dy===0)continue;
    const nx=x+dx,ny=y+dy;if(nx<0||ny<0||nx>=size||ny>=size)continue;
    const ni=ny*size+nx;if(distance[ni]!==255)continue;
    distance[ni]=nextDistance;nearest[ni]=nearest[local];queue[tail++]=ni;
   }
  }
  for(let local=0;local<count;local++){
   if(distance[local]===0||distance[local]===255)continue;
   const y=Math.floor(local/size),x=local%size,pixel=(oy+y)*atlas.width+ox+x,p=pixel*4,seed=nearest[local],sx=seed%size,sy=Math.floor(seed/size),sp=((oy+sy)*atlas.width+ox+sx)*4;
   rgba[p]=rgba[sp];rgba[p+1]=rgba[sp+1];rgba[p+2]=rgba[sp+2];rgba[p+3]=0;paddingMask[pixel]=1;padded++;
  }
 }
 return Object.freeze({...atlas,rgba,paddingMask,padding:Object.freeze({paddingPixels,paddedTexels:padded,alphaPreserved:true,scope:'WITHIN_EACH_TRIANGLE_CHART_CELL'}),limitations:Object.freeze([...(atlas.limitations??[]),'PADDING_DILATION_ONLY_NOT_GEOMETRIC_SEAM_STITCHING'])});
}
export function buildSeamCorrectedTextureAtlas(mesh,fusion,sourceViews,options={}){
 const {colorBalance=true,minimumSharedSamples=12,minGain=0.8,maxGain=1.25,paddingPixels=2,...atlasOptions}=options;
 const views=validate(mesh,fusion,sourceViews);
 const balance=colorBalance?estimatePhotoColorGains(mesh,fusion,views,{minimumSharedSamples,minGain,maxGain}):null;
 const adjusted=balance?applyGains(views,balance.gains):views;
 const base=buildPhotoTextureAtlas(mesh,fusion,adjusted,atlasOptions);
 const padded=dilateTextureAtlasPadding(base,{paddingPixels});
 return Object.freeze({...padded,seamCorrectionVersion:'aivault-texture-seam-correction-v1',colorBalance:balance??Object.freeze({enabled:false}),sourceViews:Object.freeze(views.map(v=>Object.freeze({cameraId:v.cameraId,width:v.width,height:v.height,sourceImageSha256:v.sourceImageSha256}))),validation:'CPU_GLOBAL_CAMERA_COLOR_GAIN_AND_CHART_LOCAL_PADDING'});
}
export function validateSeamCorrectedTextureAtlas(atlas){
 if(atlas?.seamCorrectionVersion!=='aivault-texture-seam-correction-v1'||atlas.textureVersion!=='aivault-photo-texture-atlas-v1'||!(atlas.paddingMask instanceof Uint8Array)||atlas.paddingMask.length!==atlas.width*atlas.height||atlas.rgba?.length!==atlas.width*atlas.height*4)fail('DH-16 接縫修補材質結構無效');
 let padded=0;for(let i=0;i<atlas.paddingMask.length;i++){if(atlas.paddingMask[i]){padded++;if(atlas.rgba[i*4+3]!==0)fail('Padding 不得改變 alpha');}}
 if(padded!==atlas.padding.paddedTexels)fail('Padding 統計不一致');
 return Object.freeze({valid:true,width:atlas.width,height:atlas.height,paddedTexels:padded,colorAdjusted:atlas.colorBalance.enabled!==false&&atlas.colorBalance.adjustedCameraCount>0});
}
