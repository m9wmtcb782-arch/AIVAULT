import { analyzeAudioChunks } from "./dh44-chunked-analysis-core.mjs";
let cancelled=false,running=false;
self.addEventListener("message",async event=>{
 const m=event.data??{};
 if(m.type==="cancel"){cancelled=true;return}
 if(m.type!=="start"||running)return;
 running=true;cancelled=false;
 try{
  const channels=(m.channelBuffers??[]).map(buffer=>new Float32Array(buffer));
  const result=await analyzeAudioChunks({channels,sampleRate:m.sampleRate,segments:m.segments??[],chunkSeconds:m.chunkSeconds??2,maxDurationMs:m.maxDurationMs??20000,minF0Hz:m.minF0Hz??65,maxF0Hz:m.maxF0Hz??800,searchWindowMs:m.searchWindowMs??120},{isCancelled:()=>cancelled,onProgress:p=>self.postMessage({type:"progress",...p})});
  if(!cancelled)self.postMessage({type:"result",result});
 }catch(error){if(cancelled&&error?.name==="AbortError")self.postMessage({type:"cancelled"});else if(!cancelled)self.postMessage({type:"error",error:{name:error?.name??"Error",message:error?.message??String(error)}})}
 finally{running=false}
});