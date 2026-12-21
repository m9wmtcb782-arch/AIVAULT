export const DH44_MAX_DURATION_MS=20000,DH44_MAX_CHANNELS=8,DH44_MAX_TRANSFER_BYTES=64*1024*1024;
function abortError(){if(typeof DOMException==="function")return new DOMException("Analysis cancelled","AbortError");const e=new Error("Analysis cancelled");e.name="AbortError";return e}
export function createWorkbenchAnalysisTask(buffer,{workerFactory=()=>new Worker(new URL("./dh44-analysis.worker.mjs",import.meta.url),{type:"module"}),segments=[],chunkSeconds=2,maxDurationMs=DH44_MAX_DURATION_MS,minF0Hz=65,maxF0Hz=800,searchWindowMs=120,onProgress=()=>{}}={}){
 if(!buffer||!Number.isInteger(buffer.numberOfChannels)||!Number.isInteger(buffer.length)||!Number.isInteger(buffer.sampleRate)||typeof buffer.getChannelData!=="function")throw new TypeError("AUDIO_BUFFER_REQUIRED");
 if(buffer.numberOfChannels<1||buffer.numberOfChannels>DH44_MAX_CHANNELS)throw new RangeError("CHANNEL_COUNT_UNSUPPORTED");
 if(buffer.length<1)throw new RangeError("AUDIO_BUFFER_EMPTY");if(!Array.isArray(segments))throw new TypeError("SEGMENTS_ARRAY_REQUIRED");
 const durationMs=buffer.length/buffer.sampleRate*1000;
 if(!Number.isFinite(maxDurationMs)||maxDurationMs<=0||maxDurationMs>DH44_MAX_DURATION_MS)throw new RangeError("MAX_DURATION_LIMIT_EXCEEDED");
 if(durationMs>maxDurationMs)throw new RangeError("AUDIO_DURATION_LIMIT_EXCEEDED");
 if(buffer.length*buffer.numberOfChannels*4>DH44_MAX_TRANSFER_BYTES)throw new RangeError("AUDIO_TRANSFER_MEMORY_LIMIT_EXCEEDED");
 const worker=workerFactory();let settled=false,rejectPromise,onMessage,onError;
 const cleanup=()=>{worker.removeEventListener?.("message",onMessage);worker.removeEventListener?.("error",onError);worker.terminate?.()};
 const promise=new Promise((resolve,reject)=>{
  rejectPromise=reject;
  onMessage=event=>{const m=event.data??{};if(m.type==="progress"){onProgress(m);return}if(m.type==="cancelled"){cleanup();return}if(settled)return;settled=true;cleanup();if(m.type==="result")resolve(m.result);else if(m.type==="error"){const e=new Error(m.error?.message??"WORKER_ANALYSIS_FAILED");e.name=m.error?.name??"Error";reject(e)}};
  onError=event=>{if(settled){cleanup();return}settled=true;cleanup();reject(event.error??new Error(event.message??"WORKER_ERROR"))};
  worker.addEventListener("message",onMessage);worker.addEventListener("error",onError);
 });
 try{const channelBuffers=[],transfer=[];for(let i=0;i<buffer.numberOfChannels;i++){const source=buffer.getChannelData(i);if(!source||source.length!==buffer.length)throw new TypeError("AUDIO_CHANNEL_LENGTH_MISMATCH");const copy=new Float32Array(source);channelBuffers.push(copy.buffer);transfer.push(copy.buffer)}
  worker.postMessage({type:"start",channelBuffers,sampleRate:buffer.sampleRate,segments,chunkSeconds,maxDurationMs,minF0Hz,maxF0Hz,searchWindowMs},transfer)
 }catch(error){if(!settled){settled=true;cleanup();rejectPromise(error)}}
 return {promise,cancel(){if(settled)return false;settled=true;try{worker.postMessage({type:"cancel"})}catch{cleanup()}rejectPromise(abortError());return true}};
}