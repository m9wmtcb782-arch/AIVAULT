export const AIVAULT_HUMAN_JOINTS=Object.freeze(['nose','left_eye','right_eye','left_ear','right_ear','left_shoulder','right_shoulder','left_elbow','right_elbow','left_wrist','right_wrist','left_hip','right_hip','left_knee','right_knee','left_ankle','right_ankle']);
export const AIVAULT_FACE_CHANNELS=Object.freeze(['jawOpen','mouthClose','mouthFunnel','mouthPucker','mouthSmileLeft','mouthSmileRight','mouthFrownLeft','mouthFrownRight','eyeBlinkLeft','eyeBlinkRight','browInnerUp','browDownLeft','browDownRight']);
export const AIVAULT_VISEMES=Object.freeze(['sil','PP','FF','TH','DD','kk','CH','SS','nn','RR','aa','E','I','O','U']);
const PARENTS={nose:null,left_eye:'nose',right_eye:'nose',left_ear:'left_eye',right_ear:'right_eye,left_shoulder:null,right_shoulder:null,left_elbow:'left_shoulder',right_elbow:'right_shoulder',left_wrist:'left_elbow',right_wrist:'right_elbow',left_hip:null,right_hip:null,left_knee:'left_hip',right_knee:'right_hip',left_ankle:'left_knee',right_ankle:'right_knee'};
const fail=s=>{throw new TypeError(s)},finiteArray=(a,n)=>Array.isArray(a)&&a.length===n&&a.every(Number.isFinite);
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
function quaternion(q,label){if(!finiteArray(q,4))fail(label+' quaternion 必須是四個有限數');const n=Math.hypot(...q);if(n<1e-8||Math.abs(n-1)>0.02)fail(label+' quaternion 必須接近單位長度');return q.map(x=>x/n);}
function validateKeys(keys,duration,label,validateValue){
 if(!Array.isArray(keys)||keys.length<1||keys.length>10000)fail(label+' keyframes 數量無效');
 let last=-1;for(const k of keys){if(!Number.isFinite(k.time)||k.time<0||k.time>duration||k.time<=last)fail(label+' keyframe 時間必須嚴格遞增且在 clip 範圍內');last=k.time;validateValue(k);}
}
function cloneTrack(track,kind,duration){
 if(kind==='joint'){
  if(!AIVAULT_HUMAN_JOINTS.includes(track.joint))fail('未知骨架關節：'+track.joint);
  validateKeys(track.keyframes,duration,'joint '+track.joint,k=>{if(!finiteArray(k.translation,3)||!finiteArray(k.scale,3)||k.scale.some(x=>x<=0))fail('Joint translation/scale 無效：'+track.joint);quaternion(k.rotation,track.joint);});
  return Object.freeze({joint:track.joint,keyframes:Object.freeze(track.keyframes.map(k=>Object.freeze({time:k.time,translation:Object.freeze([...k.translation]),rotation:Object.freeze(quaternion(k.rotation,track.joint)),scale:Object.freeze([...k.scale])})))});
 }
 const allowed=kind==='face'?AIVAULT_FACE_CHANNELS:AIVAULT_VISEMES;
 if(!allowed.includes(track.channel))fail('未知'+(kind==='face'?'表情':'口型')+'通道：'+track.channel);
 validateKeys(track.keyframes,duration,kind+' '+track.channel,k=>{if(!Number.isFinite(k.weight)||k.weight<0||k.weight>1)fail('權重必須介於 0 至 1');});
 return Object.freeze({channel:track.channel,keyframes:Object.freeze(track.keyframes.map(k=>Object.freeze({time:k.time,weight:k.weight})))});
}
export function createHumanAnimationClip(input){
 if(input?.version!=='aivault-human-animation-v1'||!Number.isFinite(input.durationSeconds)||input.durationSeconds<=0||input.durationSeconds>600)fail('動畫 Clip 版本或 duration 無效（0 至 600 秒）');
 const duration=input.durationSeconds,joints=input.jointTracks??[],faces=input.faceTracks??[],visemes=input.visemeTracks??[];
 if(!Array.isArray(joints)||joints.length>17||!Array.isArray(faces)||faces.length>13||!Array.isArray(visemes)||visemes.length>15)fail('Animation tracks 數量超出上限');
 for(const [arr,key,label] of [[joints,'joint','joint'],[faces,'channel','face'],[visemes,'channel','viseme']]){const ids=arr.map(x=>x[key]);if(new Set(ids).size!==ids.length)fail(label+' track 不可重複');}
 const jointTracks=joints.map(x=>cloneTrack(x,'joint',duration)),faceTracks=faces.map(x=>cloneTrack(x,'face',duration)),visemeTracks=visemes.map(x=>cloneTrack(x,'viseme',duration));
 return Object.freeze({version:'aivault-human-animation-v1',skeletonVersion:'aivault-human-skeleton-17-v1',durationSeconds:duration,loop:input.loop===true,jointTracks:Object.freeze(jointTracks),faceTracks:Object.freeze(faceTracks),visemeTracks:Object.freeze(visemeTracks),metadata:Object.freeze({sourceAudioSha256:input.sourceAudioSha256??null,sourceMotion:input.sourceMotion??'UNSPECIFIED',timeUnit:'seconds',rotationFormat:'xyzw-unit-quaternion',interpolation:'LINEAR_TRANSLATION_SCALE_SLERP_ROTATION'})});
}
function mix(a,b,t){return a.map((x,i)=>x+(b[i]-x)*t);}
function slerp(a,b,t){
 let dot=a.reduce((s,x,i)=>s+x*b[i],0),end=[...b];if(dot<0){dot=-dot;end=end.map(x=>-x);}if(dot>0.9995){const q=mix(a,end,t),n=Math.hypot(...q);return q.map(x=>x/n);}
 const theta=Math.acos(clamp(dot,-1,1)),sin=Math.sin(theta),wa=Math.sin((1-t)*theta)/sin,wb=Math.sin(t*theta)/sin;return a.map((x,i)=>x*wa+end[i]*wb);
}
function segment(keys,time){if(time<=keys[0].time)return [keys[0],keys[0],0];const last=keys[keys.length-1];if(time>=last.time)return [last,last,0];let lo=0,hi=keys.length-1;while(hi-lo>1){const mid=(lo+hi)>>1;if(keys[mid].time<=time)lo=mid;else hi=mid;}const a=keys[lo],b=keys[hi];return [a,b,(time-a.time)/(b.time-a.time)];}
export function sampleHumanAnimation(clip,timeSeconds,{loop=clip?.loop??false}={}){
 if(clip?.version!=='aivault-human-animation-v1'||clip.skeletonVersion!=='aivault-human-skeleton-17-v1'||!Number.isFinite(timeSeconds))fail('Animation Clip 或取樣時間無效');
 let t=loop&&clip.durationSeconds>0?((timeSeconds%clip.durationSeconds)+clip.durationSeconds)%clip.durationSeconds:clamp(timeSeconds,0,clip.durationSeconds);
 const joints={};for(const name of AIVAULT_HUMAN_JOINTS)joints[name]={translation:[0,0,0],rotation:[0,0,0,1],scale:[1,1,1]};
 for(const track of clip.jointTracks){const [a,b,u]=segment(track.keyframes,t);joints[track.joint]={translation:mix(a.translation,b.translation,u),rotation:slerp(a.rotation,b.rotation,u),scale:mix(a.scale,b.scale,u)};}
 const faceWeights=Object.fromEntries(AIVAULT_FACE_CHANNELS.map(x=>[x,0])),visemeWeights=Object.fromEntries(AIVAULT_VISEMES.map(x=>[x,0]));
 for(const [tracks,out] of [[clip.faceTracks,faceWeights],[clip.visemeTracks,visemeWeights]])for(const track of tracks){const [a,b,u]=segment(track.keyframes,t);out[track.channel]=a.weight+(b.weight-a.weight)*u;}
 return Object.freeze({version:'aivault-human-animation-sample-v1',timeSeconds:t,joints:Object.freeze(Object.fromEntries(Object.entries(joints).map(([k,v])=>[k,Object.freeze({translation:Object.freeze(v.translation),rotation:Object.freeze(v.rotation),scale:Object.freeze(v.scale)})]))),faceWeights:Object.freeze(faceWeights),visemeWeights:Object.freeze(visemeWeights),poseStatus:'ANIMATION_SAMPLE_ONLY_NOT_PHYSICS_SOLVED'});
}
export function validateHumanAnimationClip(clip){
 const rebuilt=createHumanAnimationClip(clip);return Object.freeze({valid:true,durationSeconds:rebuilt.durationSeconds,jointTrackCount:rebuilt.jointTracks.length,faceTrackCount:rebuilt.faceTracks.length,visemeTrackCount:rebuilt.visemeTracks.length,animatedJoints:rebuilt.jointTracks.map(x=>x.joint)});
}
