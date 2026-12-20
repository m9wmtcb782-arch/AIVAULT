import { MOVENET_KEYPOINT_NAMES, HUMAN_SKELETON_EDGES } from './pose-contract.mjs';
const DEFAULT_RADIUS={upper:[0.055,0.05],forearm:[0.043,0.04],thigh:[0.085,0.075],shin:[0.055,0.05],torsoTop:[0.19,0.11],torsoBottom:[0.14,0.10],default:[0.045,0.04]};
const N=10, EPS=1e-8;
const add=(a,b)=>a.map((v,i)=>v+b[i]), sub=(a,b)=>a.map((v,i)=>v-b[i]), mul=(a,s)=>a.map(v=>v*s);
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0), cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const length=a=>Math.sqrt(dot(a,a)), unit=a=>{const n=length(a);return n>EPS?mul(a,1/n):null;};
const midpoint=(a,b)=>mul(add(a,b),0.5), vec=p=>[p.x,p.y,p.z];
function fail(s){throw new TypeError(s);}
function checkPoint(p,n){if(!p||![p.x,p.y,p.z].every(Number.isFinite))fail('3D 關節座標無效：'+n);}
function pair(v,n){if(!Array.isArray(v)||v.length!==2||v.some(x=>!Number.isFinite(x)||x<=0))fail(n+' 必須是兩個正數半徑');return v;}
export function buildProceduralHumanMesh(reconstruction,{radii={},head=null,radialSegments=N}={}){
 if(reconstruction?.reconstructionVersion!=='aivault-multiview-3d-v1'||reconstruction.depthStatus!=='CALIBRATED_MULTI_VIEW_DEPTH'||!Array.isArray(reconstruction.joints)||reconstruction.joints.length!==17)fail('Mesh 必須使用已校正的多視角 3D 重建資料');
 if(!Number.isInteger(radialSegments)||radialSegments<6||radialSegments>32)fail('radialSegments 必須介於 6 至 32');
 const jm=new Map(reconstruction.joints.map(j=>[j.name,j]));
 for(const name of MOVENET_KEYPOINT_NAMES){const j=jm.get(name);if(!j||j.status!=='TRIANGULATED'||!j.position)fail('缺少有效 3D 關節：'+name);checkPoint(j.position,name);}
 const positions=[],normals=[],indices=[],skinJoints=[],skinWeights=[],parts=[];
 const jidx=new Map(MOVENET_KEYPOINT_NAMES.map((n,i)=>[n,i]));
 function vertex(p,n,w){
  positions.push(...p);normals.push(...n);
  const entries=w.filter(x=>x[1]>0).slice(0,4),sum=entries.reduce((s,x)=>s+x[1],0)||1;
  const ids=[0,0,0,0],weights=[0,0,0,0];
  entries.forEach((x,i)=>{ids[i]=jidx.get(x[0])??0;weights[i]=x[1]/sum;});
  skinJoints.push(...ids);skinWeights.push(...weights);return positions.length/3-1;
 }
 function tube(name,aName,bName,a,b,ra,rb){
  const axis=unit(sub(b,a));if(!axis)return;
  const helper=Math.abs(axis[1])<0.9?[0,1,0]:[1,0,0],u=unit(cross(axis,helper)),v=unit(cross(axis,u)),base=positions.length/3;
  for(let ring=0;ring<2;ring++){const t=ring,c=add(a,mul(sub(b,a),t)),rx=ra[0]*(1-t)+rb[0]*t,rz=ra[1]*(1-t)+rb[1]*t;
   for(let k=0;k<radialSegments;k++){const q=2*Math.PI*k/radialSegments,cs=Math.cos(q),sn=Math.sin(q),normal=unit(add(mul(u,cs),mul(v,sn))),p=add(c,add(mul(u,rx*cs),mul(v,rz*sn)));vertex(p,normal,[[aName,1-t],[bName,t]]);}
  }
  const ca=vertex(a,mul(axis,-1),[[aName,1]]),cb=vertex(b,axis,[[bName,1]]);
  for(let k=0;k<radialSegments;k++){const n=(k+1)%radialSegments,A=base+k,B=base+n,C=base+radialSegments+n,D=base+radialSegments+k;indices.push(A,B,D,B,C,D,ca,B,A,cb,D,C);}
  parts.push({name,primitive:'TAPERED_BONE_TUBE',vertexStart:base,vertexCount:radialSegments*2+2});
 }
 for(const [a,b] of HUMAN_SKELETON_EDGES){
  const an=MOVENET_KEYPOINT_NAMES[a],bn=MOVENET_KEYPOINT_NAMES[b];
  const bone=reconstruction.bones.find(x=>x.from===an&&x.to===bn);
  if(!bone||bone.status!=='3D_LENGTH_AVAILABLE')continue;
  const key=an.endsWith('_hip')?'thigh':an.endsWith('_knee')?'shin':an.endsWith('_shoulder')?'upper':an.endsWith('_elbow')?'forearm':'default';
  const r=pair(radii[key]??DEFAULT_RADIUS[key],key);
  tube(an+'__'+bn,an,bn,vec(jm.get(an).position),vec(jm.get(bn).position),r,r);
 }
 const ls=vec(jm.get('left_shoulder').position),rs=vec(jm.get('right_shoulder').position),lh=vec(jm.get('left_hip').position),rh=vec(jm.get('right_hip').position);
 const top=midpoint(ls,rs),bottom=midpoint(lh,rh),axis=unit(sub(top,bottom));
 if(axis){
  const helper=Math.abs(axis[1])<0.9?[0,1,0]:[1,0,0],u=unit(cross(axis,helper)),v=unit(cross(axis,u)),base=positions.length/3;
  const rt=pair(radii.torsoTop??DEFAULT_RADIUS.torsoTop,'torsoTop'),rb=pair(radii.torsoBottom??DEFAULT_RADIUS.torsoBottom,'torsoBottom');
  for(let ring=0;ring<2;ring++){const t=ring,c=add(bottom,mul(sub(top,bottom),t)),rx=rb[0]*(1-t)+rt[0]*t,rz=rb[1]*(1-t)+rt[1]*t;
   for(let k=0;k<radialSegments;k++){const q=2*Math.PI*k/radialSegments,cs=Math.cos(q),sn=Math.sin(q),normal=unit(add(mul(u,cs),mul(v,sn))),p=add(c,add(mul(u,rx*cs),mul(v,rz*sn)));vertex(p,normal,[['left_hip',(1-t)*0.5],['right_hip',(1-t)*0.5],['left_shoulder',t*0.5],['right_shoulder',t*0.5]]);}
  }
  for(let k=0;k<radialSegments;k++){const n=(k+1)%radialSegments;indices.push(base+k,base+n,base+radialSegments+k,base+n,base+radialSegments+n,base+radialSegments+k);}
  parts.push({name:'torso',primitive:'TAPERED_TORSO',vertexStart:base,vertexCount:radialSegments*2});
 }
 if(head){
  checkPoint(head.center,'head.center');
  if(!Array.isArray(head.radii)||head.radii.length!==3||head.radii.some(x=>!Number.isFinite(x)||x<=0))fail('head.radii 必須是三個正數半徑');
  const base=positions.length/3,[rx,ry,rz]=head.radii,lat=8,lon=radialSegments;
  for(let i=0;i<=lat;i++){const phi=Math.PI*i/lat;for(let j=0;j<lon;j++){const theta=2*Math.PI*j/lon,n=[Math.sin(phi)*Math.cos(theta),Math.cos(phi),Math.sin(phi)*Math.sin(theta)],p=[head.center.x+rx*n[0],head.center.y+ry*n[1],head.center.z+rz*n[2]];vertex(p,unit([n[0]/rx,n[1]/ry,n[2]/rz]),[['nose',1]]);}}
  for(let i=0;i<lat;i++)for(let j=0;j<lon;j++){const n=(j+1)%lon,A=base+i*lon+j,B=base+i*lon+n,C=base+(i+1)*lon+n,D=base+(i+1)*lon+j;indices.push(A,B,D,B,C,D);}
  parts.push({name:'head',primitive:'PARAMETRIC_ELLIPSOID_ESTIMATE',vertexStart:base,vertexCount:(lat+1)*lon});
 }
 if(!positions.length||!indices.length)fail('沒有足夠有效骨骼端點建立網格');
 return Object.freeze({meshVersion:'aivault-procedural-human-mesh-v1',coordinateSpace:reconstruction.coordinateSpace,sourceReconstruction:reconstruction.reconstructionVersion,
  geometry:Object.freeze({positions:Object.freeze(positions),normals:Object.freeze(normals),indices:Object.freeze(indices),skinJoints:Object.freeze(skinJoints),skinWeights:Object.freeze(skinWeights),vertexCount:positions.length/3,triangleCount:indices.length/3}),
  parts:Object.freeze(parts.map(Object.freeze)),provenance:Object.freeze({boneSurface:'PARAMETRIC_ESTIMATE_FROM_CALIBRATED_JOINTS',torso:'PARAMETRIC_ESTIMATE_FROM_SHOULDER_AND_HIP_CENTERS',head:head?'USER_SUPPLIED_CENTER_AND_RADII':'NOT_INCLUDED',radii:'USER_PARAMETERS_OR_COARSE_DEFAULTS',photoTexture:'NOT_GENERATED'}),validation:'PROCEDURAL_MESH_WITH_LINEAR_SKIN_WEIGHTS'});
}
export function validateProceduralHumanMesh(mesh){
 const g=mesh?.geometry;
 if(mesh?.meshVersion!=='aivault-procedural-human-mesh-v1'||!g||g.positions.length!==g.normals.length||g.positions.length!==(g.skinJoints.length/4)*3||g.skinJoints.length!==g.skinWeights.length||g.indices.length%3!==0||g.positions.some(x=>!Number.isFinite(x))||g.normals.some(x=>!Number.isFinite(x))||g.indices.some(i=>!Number.isInteger(i)||i<0||i>=g.vertexCount)||g.skinWeights.some(x=>!Number.isFinite(x)||x<0||x>1))fail('人體 Mesh 幾何或 Skinning 欄位無效');
 for(let i=0;i<g.vertexCount;i++){const sum=g.skinWeights.slice(i*4,i*4+4).reduce((a,b)=>a+b,0);if(Math.abs(sum-1)>1e-5)fail('頂點 Skin Weight 未正規化：'+i);}
 return Object.freeze({valid:true,vertexCount:g.vertexCount,triangleCount:g.triangleCount,partCount:mesh.parts.length});
}
