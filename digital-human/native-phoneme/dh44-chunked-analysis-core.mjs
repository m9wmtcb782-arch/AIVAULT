import { extractAcousticFrames, analyzeAnnotatedTimeline } from "./dh41-acoustic-boundary-analysis.mjs";
import { analyzeSpectrum } from "./dh42-cpu-spectrum-core.mjs";
import { analyzeBeatTimeline } from "./dh45-beat-timeline.mjs";
export const DH44_MAX_DURATION_MS=20000,DH44_MAX_CHANNELS=8,DH44_MAX_CHUNK_SECONDS=4;
const yieldToWorker=()=>new Promise(resolve=>setTimeout(resolve,0));
function validateInput(channels,sampleRate,segments,chunkSeconds,maxDurationMs){
 if(!Array.isArray(channels)||channels.length<1||channels.length>DH44_MAX_CHANNELS)throw new TypeError("CHANNELS_INVALID");
 if(!Number.isInteger(sampleRate)||sampleRate<8000||sampleRate>192000)throw new RangeError("SAMPLE_RATE_INVALID");
 if(!Array.isArray(segments))throw new TypeError("SEGMENTS_ARRAY_REQUIRED");
 if(!Number.isFinite(chunkSeconds)||chunkSeconds<.25||chunkSeconds>DH44_MAX_CHUNK_SECONDS)throw new RangeError("CHUNK_SECONDS_INVALID");
 if(!Number.isFinite(maxDurationMs)||maxDurationMs<=0||maxDurationMs>DH44_MAX_DURATION_MS)throw new RangeError("MAX_DURATION_LIMIT_EXCEEDED");
 const length=channels[0]?.length;
 if(!Number.isInteger(length)||length<1||channels.some(c=>!(c instanceof Float32Array)||c.length!==length))throw new TypeError("CHANNEL_DATA_INVALID");
 const durationMs=length/sampleRate*1000;if(durationMs>maxDurationMs)throw new RangeError("AUDIO_DURATION_LIMIT_EXCEEDED");
 for(const s of segments)if(!s||!Number.isFinite(s.startMs)||!Number.isFinite(s.endMs)||s.endMs<=s.startMs)throw new RangeError("SEGMENT_RANGE_INVALID");
 return {length,durationMs};
}
export async function analyzeAudioChunks({channels,sampleRate,segments=[],chunkSeconds=2,maxDurationMs=DH44_MAX_DURATION_MS,minF0Hz=65,maxF0Hz=800,searchWindowMs=120},hooks={}){
 const {length,durationMs}=validateInput(channels,sampleRate,segments,chunkSeconds,maxDurationMs),isCancelled=hooks.isCancelled??(()=>false),onProgress=hooks.onProgress??(()=>{}),yieldControl=hooks.yieldControl??yieldToWorker;
 const timingFrames=[],spectrumFrames=[],frameMs=25,hopMs=20,frameSize=Math.round(sampleRate*frameMs/1000),hopSize=Math.round(sampleRate*hopMs/1000);
 let nfft=1024;while(nfft<frameSize)nfft*=2;
 const chunkSamples=Math.max(hopSize,Math.floor(chunkSeconds*sampleRate/hopSize)*hopSize),overlapSamples=Math.ceil(frameSize/hopSize)*hopSize,totalChunks=Math.ceil(length/chunkSamples);
 for(let chunkIndex=0;chunkIndex<totalChunks;chunkIndex++){
  if(isCancelled())throw new DOMException("Analysis cancelled","AbortError");
  const coreStart=chunkIndex*chunkSamples,coreEnd=Math.min(length,coreStart+chunkSamples),analysisStart=Math.max(0,coreStart-overlapSamples),analysisEnd=Math.min(length,coreEnd+overlapSamples),localLength=analysisEnd-analysisStart,mono=new Float32Array(localLength);
  for(let i=0;i<localLength;i++){let sum=0;for(const channel of channels){const v=channel[analysisStart+i];sum+=Number.isFinite(v)?v:0}mono[i]=sum/channels.length}
  const timing=extractAcousticFrames(mono,{sampleRate,frameMs:20,hopMs:10}),spectrum=analyzeSpectrum(mono,{sampleRate,frameMs,hopMs,nfft,melBins:40,minF0Hz,maxF0Hz});
  const offsetMs=analysisStart/sampleRate*1000,coreStartMs=coreStart/sampleRate*1000,coreEndMs=coreEnd/sampleRate*1000;
  for(const f of timing.frames){const centerMs=f.centerMs+offsetMs;if(centerMs+1e-6>=coreStartMs&&centerMs<coreEndMs)timingFrames.push({...f,startMs:f.startMs+offsetMs,endMs:f.endMs+offsetMs,centerMs})}
  for(const f of spectrum.frames){const centerMs=f.centerMs+offsetMs;if(centerMs+1e-6>=coreStartMs&&centerMs<coreEndMs)spectrumFrames.push({...f,startMs:f.startMs+offsetMs,centerMs})}
  onProgress({phase:"analysis",completedChunks:chunkIndex+1,totalChunks,progress:Number((coreEnd/length*100).toFixed(1))});
  await yieldControl();
 }
 if(isCancelled())throw new DOMException("Analysis cancelled","AbortError");
 const timing={sampleRate,frameMs:20,hopMs:10,durationMs,frames:timingFrames};
 const spectrum={schemaVersion:"1.0.0",method:"CPU_STFT_MEL_AUTOCORRELATION_CHUNKED",sampleRate,frameMs,hopMs,frameSize,hopSize,nfft,melBins:40,durationMs,frequencyResolutionHz:sampleRate/nfft,frames:spectrumFrames,modelInference:false,limitations:["Chunk boundaries use overlapping context.","F0 autocorrelation may produce octave errors or track accompaniment.","Mel features are signal descriptors, not phoneme probabilities.","No ASR, lyric recognition, source separation, or speech-versus-singing classifier."]};
 const beatTimeline=analyzeBeatTimeline(spectrum),timeline=analyzeAnnotatedTimeline(timing,segments,{searchWindowMs}),voiced=spectrumFrames.filter(f=>f.voiced),meanF0Hz=voiced.length?Number((voiced.reduce((sum,f)=>sum+f.f0Hz,0)/voiced.length).toFixed(2)):null;
 return {schemaVersion:"1.0.0",method:"DH44_WORKER_CHUNKED_PIPELINE",durationMs:Number(durationMs.toFixed(3)),sampleRate,channels:channels.length,timing,spectrum,beatTimeline,timeline,summary:{chunks:totalChunks,timingFrames:timingFrames.length,spectrumFrames:spectrumFrames.length,voicedFrames:voiced.length,voicedRatio:spectrumFrames.length?Number((voiced.length/spectrumFrames.length).toFixed(4)):0,meanF0Hz,melBins:40,annotationCount:segments.length,overlapCount:timeline.overlaps.length},modelInference:false,uploaded:false,limits:{maxDurationMs:DH44_MAX_DURATION_MS,maxChannels:DH44_MAX_CHANNELS,maxChunkSeconds:DH44_MAX_CHUNK_SECONDS},warnings:["Analysis runs in a Web Worker; decoding and copying channel PCM still occur on the main thread.","All timing suggestions remain unaccepted and require human review.","This is signal analysis, not trained speech, lyric, phoneme, or singing recognition."]};
}