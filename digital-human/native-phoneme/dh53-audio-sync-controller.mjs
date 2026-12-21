/**
 * DH-53 — Audio-clock driven digital-human mouth playback synchronizer.
 * Uses an injected audio element, DH-52 morph binding and frame scheduler.
 */
import {applyDH52MorphFrame} from "./dh52-morph-target-binding.mjs";

const finite=Number.isFinite;
function validate(audio,mesh,binding,timeline,scheduler){
 if(!audio||typeof audio.addEventListener!=="function"||
    typeof audio.removeEventListener!=="function"||!finite(audio.currentTime))
  throw new TypeError("DH53_AUDIO_ELEMENT_REQUIRED");
 if(!mesh||!Array.isArray(mesh.morphTargetInfluences))
  throw new TypeError("DH53_MORPH_MESH_REQUIRED");
 if(!binding||binding.schema!=="aivault.dh52.morph-binding.v1")
  throw new TypeError("DH53_DH52_BINDING_REQUIRED");
 if(!timeline||timeline.schema!=="aivault.dh51.performance-timeline.v1")
  throw new TypeError("DH53_DH51_TIMELINE_REQUIRED");
 if(!scheduler||typeof scheduler.request!=="function"||typeof scheduler.cancel!=="function")
  throw new TypeError("DH53_FRAME_SCHEDULER_REQUIRED");
}

export function createDH53AudioSyncController({
 audio,mesh,binding,timeline,scheduler,onFrame=()=>{},onState=()=>{}
}={}){
 validate(audio,mesh,binding,timeline,scheduler);
 let disposed=false,frameHandle=null,lastTimeMs=-1,state="IDLE";
 const durationMs=Math.max(0,Number.isFinite(audio.duration)?audio.duration*1000:timeline.durationMs??0);
 const emitState=(next,detail={})=>{state=next;onState({state,...detail});};
 const cancel=()=>{
  if(frameHandle!==null){scheduler.cancel(frameHandle);frameHandle=null;}
 };
 const sample=(reason)=>{
  if(disposed)return null;
  const raw=audio.currentTime*1000;
  const timeMs=Math.max(0,Math.min(durationMs,raw));
  const frame=applyDH52MorphFrame(mesh,binding,timeline,timeMs);
  lastTimeMs=timeMs;
  onFrame({...frame,reason,audioTimeMs:timeMs});
  return frame;
 };
 const tick=()=>{
  frameHandle=null;
  if(disposed)return;
  if(audio.paused||audio.ended){sample(audio.ended?"ended":"paused");return;}
  sample("playback");
  frameHandle=scheduler.request(tick);
 };
 const begin=()=>{
  if(disposed)return;
  cancel();
  if(audio.ended){emitState("ENDED");sample("ended");return;}
  emitState("PLAYING");
  sample("play");
  frameHandle=scheduler.request(tick);
 };
 const pause=()=>{
  if(disposed)return;
  cancel();
  sample("pause");
  emitState("PAUSED");
 };
 const seeking=()=>{if(!disposed){cancel();sample("seeking");emitState("SEEKING");}};
 const seeked=()=>{
  if(disposed)return;
  sample("seeked");
  if(!audio.paused&&!audio.ended){emitState("PLAYING");frameHandle=scheduler.request(tick);}
  else emitState(audio.ended?"ENDED":"PAUSED");
 };
 const timeupdate=()=>{if(!disposed&&audio.paused)sample("timeupdate");};
 const ended=()=>{
  if(disposed)return;
  cancel();
  sample("ended");
  emitState("ENDED");
 };
 const handlers={play:begin,playing:begin,pause, seeking,seeked,timeupdate,ended};
 for(const [name,handler] of Object.entries(handlers))audio.addEventListener(name,handler);
 if(!audio.paused&&!audio.ended)begin();
 else {sample("initial");emitState(audio.ended?"ENDED":"PAUSED");}

 return {
  get state(){return state;},
  get lastTimeMs(){return lastTimeMs;},
  syncNow(reason="manual"){return sample(reason);},
  seek(seconds){
   if(disposed)throw new Error("DH53_CONTROLLER_DISPOSED");
   if(!finite(seconds)||seconds<0)throw new RangeError("DH53_SEEK_TIME_INVALID");
   const bounded=durationMs>0?Math.min(seconds,durationMs/1000):seconds;
   audio.currentTime=bounded;
   sample("seek-command");
   if(!audio.paused&&!audio.ended){cancel();frameHandle=scheduler.request(tick);emitState("PLAYING");}
   else emitState("PAUSED");
   return bounded;
  },
  pause(){if(disposed)return;audio.pause();pause();},
  async play(){
   if(disposed)throw new Error("DH53_CONTROLLER_DISPOSED");
   const result=audio.play();
   if(result&&typeof result.then==="function")await result;
   if(!audio.paused&&!audio.ended)begin();
   return state;
  },
  dispose(){
   if(disposed)return;
   disposed=true;cancel();
   for(const [name,handler] of Object.entries(handlers))audio.removeEventListener(name,handler);
   for(let i=0;i<mesh.morphTargetInfluences.length;i++)mesh.morphTargetInfluences[i]=0;
   emitState("DISPOSED");
  }
 };
}
