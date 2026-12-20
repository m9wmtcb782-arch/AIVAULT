const fail = message => { throw new TypeError(message); };
const MAX_COMPRESSED_BYTES=40*1024*1024;
const MAX_DURATION_SECONDS=300;
const MAX_OUTPUT_SAMPLES=4_800_000;

function checkAbort(signal){if(signal?.aborted){const e=new Error('音訊解碼已取消');e.name='AbortError';throw e;}}
function validateDecodedAudio(buffer, targetSampleRate) {
  if(!buffer||!Number.isFinite(buffer.duration)||buffer.duration<=0||buffer.duration>MAX_DURATION_SECONDS) fail('音訊長度必須大於 0 且不超過 300 秒');
  if(!Number.isInteger(buffer.numberOfChannels)||buffer.numberOfChannels<1||buffer.numberOfChannels>8) fail('聲道數必須介於 1 至 8');
  if(!Number.isInteger(buffer.sampleRate)||buffer.sampleRate<8000||buffer.sampleRate>192000) fail('來源取樣率必須介於 8000 至 192000 Hz');
  if(!Number.isInteger(targetSampleRate)||targetSampleRate<8000||targetSampleRate>48000) fail('目標取樣率必須介於 8000 至 48000 Hz');
  const expected=Math.ceil(buffer.duration*targetSampleRate);
  if(expected<1||expected>MAX_OUTPUT_SAMPLES) fail('輸出 PCM 樣本數超出上限');
  if(typeof buffer.getChannelData!=='function') fail('AudioBuffer 缺少 getChannelData');
  return expected;
}
function sinc(x){if(Math.abs(x)<1e-8)return 1;const p=Math.PI*x;return Math.sin(p)/p;}

/**
 * Convert a decoded AudioBuffer-like object into normalized mono Float32 PCM.
 * Uses bounded windowed-sinc resampling to reduce aliasing when downsampling.
 */
export function convertDecodedAudioToMonoPcm(buffer, options={}) {
  const targetSampleRate=options.targetSampleRate??16000;
  const outputLength=validateDecodedAudio(buffer,targetSampleRate);
  const sourceRate=buffer.sampleRate,channels=buffer.numberOfChannels;
  const channelData=[];
  for(let c=0;c<channels;c++){
    const data=buffer.getChannelData(c);
    if(!(data instanceof Float32Array)||data.length<1) fail('來源聲道必須是非空 Float32Array');
    channelData.push(data);
  }
  const mono=new Float32Array(channelData[0].length);
  for(let i=0;i<mono.length;i++){
    let sum=0;
    for(let c=0;c<channels;c++){const v=channelData[c][i];if(!Number.isFinite(v))fail('音訊含非有限樣本');sum+=v;}
    mono[i]=Math.max(-1,Math.min(1,sum/channels));
  }
  if(sourceRate===targetSampleRate){
    const copy=new Float32Array(outputLength);
    copy.set(mono.subarray(0,outputLength));
    return Object.freeze({pcm:copy,sampleRate:targetSampleRate,sourceSampleRate:sourceRate,sourceChannels:channels,durationSeconds:copy.length/targetSampleRate,resampler:'DIRECT_COPY',clippedSamples:0});
  }
  const output=new Float32Array(outputLength);
  const ratio=sourceRate/targetSampleRate;
  const radius=16;
  let clippedSamples=0;
  for(let i=0;i<outputLength;i++){
    const position=i*ratio;
    const cutoff=Math.min(1,targetSampleRate/sourceRate);
    const reach=Math.ceil(radius/cutoff);
    const first=Math.max(0,Math.floor(position)-reach);
    const last=Math.min(mono.length-1,Math.ceil(position)+reach);
    let weighted=0,weightSum=0;
    for(let j=first;j<=last;j++){
      const distance=(j-position)/radius;
      if(Math.abs(distance)>=1/cutoff)continue;
      const window=.5+.5*Math.cos(Math.PI*distance*cutoff);
      const weight=cutoff*sinc(distance*cutoff)*window;
      weighted+=mono[j]*weight;weightSum+=weight;
    }
    const value=weightSum?weighted/weightSum:0;
    if(value>1||value< -1)clippedSamples++;
    output[i]=Math.max(-1,Math.min(1,value));
  }
  return Object.freeze({pcm:output,sampleRate:targetSampleRate,sourceSampleRate:sourceRate,sourceChannels:channels,durationSeconds:output.length/targetSampleRate,resampler:'WINDOWED_SINC_CPU',clippedSamples});
}

/**
 * Decode a user-selected audio Blob/File in-browser. No upload or persistent storage.
 * AudioContextFactory is injectable for tests; default uses the browser Web Audio API.
 */
export async function decodeAudioBlobToMonoPcm(blob, options={}) {
  if(!blob||!Number.isFinite(blob.size)||typeof blob.arrayBuffer!=='function') fail('請提供支援 arrayBuffer() 的音訊 Blob/File');
  if(blob.size<1||blob.size>MAX_COMPRESSED_BYTES) fail('壓縮音訊檔案必須介於 1 byte 至 40 MB');
  checkAbort(options.signal);
  const Factory=options.AudioContextFactory??globalThis.AudioContext??globalThis.webkitAudioContext;
  if(typeof Factory!=='function') fail('此瀏覽器不支援 Web Audio AudioContext');
  let context;
  try{
    context=new Factory();
    const bytes=await blob.arrayBuffer();
    checkAbort(options.signal);
    const decoded=await context.decodeAudioData(bytes.slice(0));
    checkAbort(options.signal);
    const result=convertDecodedAudioToMonoPcm(decoded,{targetSampleRate:options.targetSampleRate??16000});
    return Object.freeze({...result,sourceBytes:blob.size,decodeEngine:'WEB_AUDIO_DECODE_AUDIO_DATA',audioPersisted:false});
  } finally {
    if(context&&typeof context.close==='function'&&context.state!=='closed'){
      try{await context.close();}catch{}
    }
  }
}
