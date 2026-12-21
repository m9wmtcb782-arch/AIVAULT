/**
 * DH-86: local browser audio-to-LOG_MEL sample extractor for DH-65 CTC.
 * Audio is decoded and processed in-browser; no upload, network, or paid API.
 */
const SHA256 = /^[a-f0-9]{64}$/i;
const TARGET_RATE = 16000;
const FRAME_LENGTH = 400; // 25 ms at 16 kHz
const HOP_LENGTH = 160;   // 10 ms at 16 kHz
const FFT_SIZE = 1024;
const MEL_BINS = 80;
const MAX_FRAMES = 6000;
const MAX_SEGMENT_SECONDS = 55;
const MAX_AUDIO_BYTES = 100 * 1024 * 1024;
const MAX_AUDIO_SECONDS = 300;
export const DH86_FEATURE_SPEC = Object.freeze({
  type:"LOG_MEL", dimension:MEL_BINS, melBins:MEL_BINS,
  sampleRate:TARGET_RATE, frameLength:FRAME_LENGTH, hopLength:HOP_LENGTH,
  fftSize:FFT_SIZE, preEmphasis:0.97, window:"HAMMING",
  melScale:"HTK", fMin:20, fMax:7600, logFloor:1e-10,
  contract:"AIVAULT_DH86_LOG_MEL_16K_V1"
});
function assert(ok, code) { if (!ok) throw new TypeError(code); }
function validText(value) { return typeof value === "string" && value.trim().length > 0; }
async function sha256Bytes(bytes) {
  assert(globalThis.crypto?.subtle, "WEB_CRYPTO_UNAVAILABLE_USE_HTTPS");
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2,"0")).join("");
}
function sinc(x) { return Math.abs(x) < 1e-12 ? 1 : Math.sin(Math.PI*x)/(Math.PI*x); }

/** Windowed-sinc resampler; returns a new mono Float32Array. */
export function resampleDh86Pcm(input, sourceRate, targetRate = TARGET_RATE) {
  assert(input && Number.isInteger(input.length) && input.length > 0, "PCM_INPUT_REQUIRED");
  assert(Number.isFinite(sourceRate) && sourceRate >= 8000 && sourceRate <= 192000, "SOURCE_SAMPLE_RATE_INVALID");
  assert(Number.isFinite(targetRate) && targetRate >= 8000 && targetRate <= 48000, "TARGET_SAMPLE_RATE_INVALID");
  for (let i=0;i<input.length;i++) assert(Number.isFinite(input[i]), "PCM_SAMPLE_NOT_FINITE");
  if (sourceRate === targetRate) return new Float32Array(input);
  const ratio = sourceRate / targetRate;
  const cutoff = Math.min(1, targetRate / sourceRate) * 0.94;
  const radius = 24;
  const output = new Float32Array(Math.floor(input.length / ratio));
  for (let i=0;i<output.length;i++) {
    const position = i * ratio, center = Math.floor(position);
    const first = Math.max(0, center-radius+1), last = Math.min(input.length-1, center+radius);
    let weighted = 0, weightSum = 0;
    for (let k=first;k<=last;k++) {
      const distance = position-k, normalized = distance/radius;
      const window = 0.42 + 0.5*Math.cos(Math.PI*normalized) + 0.08*Math.cos(2*Math.PI*normalized);
      const weight = cutoff * sinc(cutoff*distance) * window;
      weighted += input[k] * weight;
      weightSum += weight;
    }
    output[i] = Math.abs(weightSum) > 1e-12 ? weighted/weightSum : input[Math.min(center,input.length-1)];
  }
  return output;
}
function fft(real, imag) {
  const n = real.length;
  let j = 0;
  for (let i=1;i<n;i++) {
    let bit=n>>1;
    while (j & bit) { j ^= bit; bit >>= 1; }
    j ^= bit;
    if (i<j) {
      [real[i],real[j]]=[real[j],real[i]];
      [imag[i],imag[j]]=[imag[j],imag[i]];
    }
  }
  for (let size=2;size<=n;size<<=1) {
    const angle=-2*Math.PI/size, stepR=Math.cos(angle), stepI=Math.sin(angle);
    for (let start=0;start<n;start+=size) {
      let wr=1, wi=0;
      for (let offset=0;offset<size/2;offset++) {
        const even=start+offset, odd=even+size/2;
        const tr=wr*real[odd]-wi*imag[odd], ti=wr*imag[odd]+wi*real[odd];
        real[odd]=real[even]-tr; imag[odd]=imag[even]-ti;
        real[even]+=tr; imag[even]+=ti;
        const nextWr=wr*stepR-wi*stepI;
        wi=wr*stepI+wi*stepR; wr=nextWr;
      }
    }
  }
}
function hzToMel(hz) { return 2595*Math.log10(1+hz/700); }
function melToHz(mel) { return 700*(10**(mel/2595)-1); }
function makeMelFilters() {
  const minMel=hzToMel(DH86_FEATURE_SPEC.fMin), maxMel=hzToMel(DH86_FEATURE_SPEC.fMax);
  const points=Array.from({length:MEL_BINS+2},(_,i)=>melToHz(minMel+(maxMel-minMel)*i/(MEL_BINS+1)));
  const frequencies=Array.from({length:FFT_SIZE/2+1},(_,i)=>i*TARGET_RATE/FFT_SIZE);
  return Array.from({length:MEL_BINS},(_,m)=>{
    const left=points[m], center=points[m+1], right=points[m+2];
    return frequencies.map(hz=>hz<left||hz>right?0:hz<=center?(hz-left)/(center-left):(right-hz)/(right-center));
  });
}
const MEL_FILTERS=makeMelFilters();
const HAMMING=Float64Array.from({length:FRAME_LENGTH},(_,i)=>0.54-0.46*Math.cos(2*Math.PI*i/(FRAME_LENGTH-1)));

/** Converts 16 kHz mono PCM to 80-bin log-Mel frames. */
export function extractDh86LogMelFrames(pcm, { maxFrames = MAX_FRAMES } = {}) {
  assert(pcm && pcm.length >= FRAME_LENGTH, "AUDIO_SEGMENT_TOO_SHORT");
  for (let i=0;i<pcm.length;i++) assert(Number.isFinite(pcm[i]), "PCM_SAMPLE_NOT_FINITE");
  assert(Number.isInteger(maxFrames) && maxFrames > 0, "MAX_FRAMES_INVALID");
  const frameCount=1+Math.floor((pcm.length-FRAME_LENGTH)/HOP_LENGTH);
  assert(frameCount<=maxFrames, "AUDIO_SEGMENT_EXCEEDS_FRAME_BUDGET");
  const frames=[];
  for(let frame=0;frame<frameCount;frame++){
    const start=frame*HOP_LENGTH, real=new Float64Array(FFT_SIZE), imag=new Float64Array(FFT_SIZE);
    for(let n=0;n<FRAME_LENGTH;n++){
      const current=pcm[start+n], previous=start+n>0?pcm[start+n-1]:0;
      real[n]=(current-DH86_FEATURE_SPEC.preEmphasis*previous)*HAMMING[n];
    }
    fft(real,imag);
    const power=Array.from({length:FFT_SIZE/2+1},(_,k)=>(real[k]*real[k]+imag[k]*imag[k])/FFT_SIZE);
    const features=MEL_FILTERS.map(weights=>{
      let energy=0;
      for(let k=0;k<weights.length;k++) energy+=power[k]*weights[k];
      return Math.log(Math.max(energy,DH86_FEATURE_SPEC.logFloor));
    });
    frames.push(Object.freeze({features:Object.freeze(features)}));
  }
  return Object.freeze(frames);
}

/** Builds a DH-65-compatible sequence sample from already decoded mono PCM. */
export function createDh86SampleFromPcm({
  pcm, sampleRate, sourceAudioSha256, sampleId, speakerId,
  phoneInventory, targetPhones, startSeconds=0, endSeconds,
  rightsConfirmed=false, annotationConfirmed=false, maxFrames=MAX_FRAMES
}) {
  assert(validText(sampleId), "SAMPLE_ID_REQUIRED");
  assert(validText(speakerId), "SPEAKER_ID_REQUIRED");
  assert(SHA256.test(sourceAudioSha256||""), "SOURCE_AUDIO_HASH_REQUIRED");
  assert(rightsConfirmed===true, "RIGHTS_DECLARATION_REQUIRED");
  assert(annotationConfirmed===true, "HUMAN_PHONE_ANNOTATION_REQUIRED");
  assert(Array.isArray(phoneInventory)&&phoneInventory.length>=2&&
    phoneInventory.every(validText)&&new Set(phoneInventory).size===phoneInventory.length,
    "PHONE_INVENTORY_INVALID");
  assert(Array.isArray(targetPhones)&&targetPhones.length>0&&targetPhones.length<=240&&
    targetPhones.every(phone=>phoneInventory.includes(phone)),
    "TARGET_PHONE_SEQUENCE_INVALID");
  assert(pcm&&Number.isInteger(pcm.length)&&pcm.length>0, "PCM_INPUT_REQUIRED");
  assert(Number.isFinite(sampleRate)&&sampleRate>=8000&&sampleRate<=192000, "SOURCE_SAMPLE_RATE_INVALID");
  assert(Number.isFinite(startSeconds)&&startSeconds>=0, "SEGMENT_START_INVALID");
  const duration=pcm.length/sampleRate;
  const end=endSeconds===undefined?Math.min(duration,startSeconds+MAX_SEGMENT_SECONDS):endSeconds;
  assert(Number.isFinite(end)&&end>startSeconds&&end<=duration, "SEGMENT_END_INVALID");
  assert(end-startSeconds<=MAX_SEGMENT_SECONDS, "SEGMENT_EXCEEDS_55_SECONDS");
  const startIndex=Math.floor(startSeconds*sampleRate), endIndex=Math.floor(end*sampleRate);
  const segment=pcm.slice(startIndex,endIndex);
  const resampled=resampleDh86Pcm(segment,sampleRate,TARGET_RATE);
  const frames=extractDh86LogMelFrames(resampled,{maxFrames});
  return Object.freeze({
    schemaVersion:"1.0.0", sampleId, speakerId,
    sourceAudioSha256:sourceAudioSha256.toLowerCase(),
    rightsGate:"PASSED_DECLARATIONS_ONLY",
    annotationGate:"APPROVED_HUMAN_ANNOTATION",
    modelTraining:false, audioUploaded:false,
    featureSpec:DH86_FEATURE_SPEC,
    phoneInventory:Object.freeze([...phoneInventory]),
    targetPhones:Object.freeze([...targetPhones]),
    segmentStartSeconds:startSeconds, segmentEndSeconds:end,
    segmentDurationSeconds:end-startSeconds,
    sourceSampleRate:sampleRate,
    frames
  });
}

/** Decodes a local File with Web Audio, hashes original bytes, then extracts features. */
export async function createDh86SampleFromAudioFile(file, metadata) {
  assert(file && typeof file.arrayBuffer==="function" && Number.isFinite(file.size), "AUDIO_FILE_REQUIRED");
  assert(file.size>0&&file.size<=MAX_AUDIO_BYTES, "AUDIO_FILE_SIZE_LIMIT_EXCEEDED");
  const AudioContextCtor=globalThis.AudioContext||globalThis.webkitAudioContext;
  assert(AudioContextCtor, "WEB_AUDIO_UNAVAILABLE");
  const bytes=await file.arrayBuffer();
  const sourceAudioSha256=await sha256Bytes(bytes);
  const context=new AudioContextCtor();
  let audioBuffer;
  try { audioBuffer=await context.decodeAudioData(bytes.slice(0)); }
  finally { await context.close(); }
  assert(audioBuffer.duration>0&&audioBuffer.duration<=MAX_AUDIO_SECONDS, "AUDIO_DURATION_LIMIT_EXCEEDED");
  const mono=new Float32Array(audioBuffer.length);
  for(let channel=0;channel<audioBuffer.numberOfChannels;channel++){
    const data=audioBuffer.getChannelData(channel);
    for(let i=0;i<data.length;i++) mono[i]+=data[i]/audioBuffer.numberOfChannels;
  }
  return createDh86SampleFromPcm({
    ...metadata, pcm:mono, sampleRate:audioBuffer.sampleRate, sourceAudioSha256
  });
}
export function exportDh86TrainingSample(sample) {
  assert(sample && sample.schemaVersion==="1.0.0" && Array.isArray(sample.frames), "DH86_SAMPLE_REQUIRED");
  return JSON.stringify([sample],null,2)+"\n";
}
function parsePhones(value) {
  return value.trim().split(/[\s,，]+/u).filter(Boolean);
}
function setResult(value) {
  document.getElementById("result").textContent=JSON.stringify(value,null,2);
}
function downloadJson(text,filename) {
  const blob=new Blob([text],{type:"application/json"}),url=URL.createObjectURL(blob);
  const a=document.createElement("a");a.href=url;a.download=filename;
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
let sampleIdCounter=0;
function newSampleId() { return "sample-"+Date.now().toString(36)+"-"+(++sampleIdCounter).toString(36); }
function initDh86Ui() {
  const button=document.getElementById("extract");
  const sampleIdField=document.getElementById("sampleId");
  if(!sampleIdField.value.trim()) sampleIdField.value=newSampleId();
  button.addEventListener("click",async()=>{
    button.disabled=true;
    try{
      setResult({status:"PROCESSING",message:"正在本機解碼音訊與計算 Log-Mel 特徵…"});
      await new Promise(resolve=>requestAnimationFrame(resolve));
      const file=document.getElementById("audio").files?.[0];
      const sample=await createDh86SampleFromAudioFile(file,{
        sampleId:document.getElementById("sampleId").value.trim(),
        speakerId:document.getElementById("speakerId").value.trim(),
        phoneInventory:parsePhones(document.getElementById("inventory").value),
        targetPhones:parsePhones(document.getElementById("targetPhones").value),
        startSeconds:Number(document.getElementById("start").value||0),
        endSeconds:document.getElementById("end").value.trim()?Number(document.getElementById("end").value):undefined,
        rightsConfirmed:document.getElementById("rights").checked,
        annotationConfirmed:document.getElementById("annotation").checked
      });
      downloadJson(exportDh86TrainingSample(sample),sample.sampleId+".dh65-sample.json");
      setResult({
        status:"SAMPLE_CREATED_DOWNLOAD_REQUESTED",sampleId:sample.sampleId,speakerId:sample.speakerId,
        sourceAudioSha256:sample.sourceAudioSha256,frameCount:sample.frames.length,
        featureDimension:sample.featureSpec.dimension,segmentDurationSeconds:sample.segmentDurationSeconds,
        featureContract:sample.featureSpec.contract,rightsGate:sample.rightsGate,
        annotationGate:sample.annotationGate,trainingStarted:false
      });
      sampleIdField.value=newSampleId();
    }catch(error){setResult({status:"ERROR",message:error.message});}
    finally{button.disabled=false;}
  });
}
if(typeof document!=="undefined")initDh86Ui();
