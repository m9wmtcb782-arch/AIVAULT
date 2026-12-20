const fail = message => { throw new TypeError(message); };
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const isPowerOfTwo=n=>Number.isInteger(n)&&n>0&&(n&(n-1))===0;

function validate(input, options) {
  const pcm=input?.pcm;
  if(!(pcm instanceof Float32Array)&&!(pcm instanceof Float64Array)) fail('pcm 必須是 Float32Array 或 Float64Array');
  if(!Number.isInteger(input.sampleRate)||input.sampleRate<8000||input.sampleRate>192000) fail('sampleRate 必須介於 8000 至 192000 Hz');
  if(pcm.length<1||pcm.length>14_400_000) fail('PCM 樣本數超出上限（最多 14,400,000）');
  for(let i=0;i<pcm.length;i++) if(!Number.isFinite(pcm[i])||pcm[i]<-1.0001||pcm[i]>1.0001) fail('PCM 必須是有限且正規化至 [-1,1] 的浮點樣本');
  const frameSize=options.frameSize??1024, hopSize=options.hopSize??256;
  if(!isPowerOfTwo(frameSize)||frameSize<256||frameSize>8192) fail('frameSize 必須是 256 至 8192 的 2 次方');
  if(!Number.isInteger(hopSize)||hopSize<64||hopSize>frameSize) fail('hopSize 必須介於 64 與 frameSize');
  const minPitch=options.minPitchHz??65,maxPitch=options.maxPitchHz??500;
  if(!Number.isFinite(minPitch)||!Number.isFinite(maxPitch)||minPitch<40||maxPitch>1000||minPitch>=maxPitch) fail('音高搜尋範圍無效');
  return {pcm,sampleRate:input.sampleRate,frameSize,hopSize,minPitch,maxPitch};
}

function estimatePitch(frame, sampleRate, minHz, maxHz, rms) {
  if(rms<0.012) return {pitchHz:null,voicing:0};
  const minLag=Math.max(2,Math.floor(sampleRate/maxHz));
  const maxLag=Math.min(frame.length-2,Math.ceil(sampleRate/minHz));
  if(maxLag<=minLag) return {pitchHz:null,voicing:0};
  let bestLag=0,best=-1;
  // Normalized autocorrelation over a bounded lag window; CPU-only and deterministic.
  for(let lag=minLag;lag<=maxLag;lag++){
    let cross=0,left=0,right=0;
    for(let i=0;i<frame.length-lag;i++){
      const a=frame[i],b=frame[i+lag];cross+=a*b;left+=a*a;right+=b*b;
    }
    const score=left>1e-12&&right>1e-12?cross/Math.sqrt(left*right):0;
    if(score>best){best=score;bestLag=lag;}
  }
  if(best<0.35||!bestLag) return {pitchHz:null,voicing:clamp(best,0,1)};
  return {pitchHz:sampleRate/bestLag,voicing:clamp(best,0,1)};
}

/**
 * Analyze already-decoded, normalized mono PCM. This module does not decode media files.
 */
export function analyzePcmAudio(input, options={}) {
  const {pcm,sampleRate,frameSize,hopSize,minPitch,maxPitch}=validate(input,options);
  const frames=[];
  for(let start=0;start<pcm.length;start+=hopSize){
    const end=Math.min(start+frameSize,pcm.length),length=end-start;
    let sum=0,peak=0,crossings=0,previous=0;
    const frame=new Float32Array(frameSize);
    for(let i=0;i<length;i++){
      const value=pcm[start+i];frame[i]=value;
      sum+=value*value;peak=Math.max(peak,Math.abs(value));
      if(i>0&&((value>=0&&previous<0)||(value<0&&previous>=0))) crossings++;
      previous=value;
    }
    const rms=Math.sqrt(sum/Math.max(1,length));
    const pitch=estimatePitch(frame,sampleRate,minPitch,maxPitch,rms);
    frames.push(Object.freeze({
      startSeconds:start/sampleRate,
      endSeconds:end/sampleRate,
      centerSeconds:(start+length/2)/sampleRate,
      rms,peak,
      zeroCrossingRate:length>1?crossings/(length-1):0,
      pitchHz:pitch.pitchHz,
      voicing:pitch.voicing,
      voiced:pitch.pitchHz!==null,
      sampleCount:length
    }));
    if(frames.length>100000) fail('分析 frame 數量超出上限');
  }
  const durationSeconds=pcm.length/sampleRate;
  const meanRms=frames.reduce((s,f)=>s+f.rms,0)/frames.length;
  const peak=frames.reduce((m,f)=>Math.max(m,f.peak),0);
  const voicedFrames=frames.filter(f=>f.voiced);
  const pitchValues=voicedFrames.map(f=>f.pitchHz).sort((a,b)=>a-b);
  const medianPitchHz=pitchValues.length?pitchValues[Math.floor(pitchValues.length/2)]:null;
  const activeThreshold=Math.max(0.008,meanRms*0.18);
  const activeFrames=frames.filter(f=>f.rms>=activeThreshold).length;
  return Object.freeze({
    version:'aivault-pcm-analysis-v1',
    sampleRate,channels:1,sampleFormat:'normalized-float-pcm',
    durationSeconds,frameSize,hopSize,
    frames:Object.freeze(frames),
    summary:Object.freeze({
      frameCount:frames.length,meanRms,peak,
      activeRatio:activeFrames/frames.length,
      voicedRatio:voicedFrames.length/frames.length,
      medianPitchHz,
      pitchStatus:medianPitchHz===null?'NO_RELIABLE_PITCH_ESTIMATE':'ESTIMATED_AUTOCORRELATION'
    }),
    provenance:Object.freeze({input:'CALLER_SUPPLIED_DECODED_PCM',audioBytesStored:false}),
    limitations:Object.freeze([
      'NO_AUDIO_FILE_DECODING',
      'MONO_PCM_ONLY',
      'NO_SPEECH_RECOGNITION_OR_PHONEME_ALIGNMENT',
      'PITCH_ESTIMATE_IS_AUTOCORRELATION_APPROXIMATION',
      'NO_GENDER_OR_IDENTITY_INFERENCE',
      'NO_SPECTRAL_FORMANT_OR_SINGING_SOURCE_SEPARATION'
    ])
  });
}

export function validatePcmAnalysis(result) {
  if(result?.version!=='aivault-pcm-analysis-v1'||!Array.isArray(result.frames)||!result.frames.length) fail('PCM analysis 結構無效');
  let last=-1;
  for(const frame of result.frames){
    if(!Number.isFinite(frame.startSeconds)||!Number.isFinite(frame.endSeconds)||frame.startSeconds<last||frame.endSeconds<frame.startSeconds||!Number.isFinite(frame.rms)||frame.rms<0||frame.rms>1.0001||!Number.isFinite(frame.peak)||frame.peak<0||frame.peak>1.0001) fail('PCM analysis frame 無效');
    if(frame.pitchHz!==null&&(!Number.isFinite(frame.pitchHz)||frame.pitchHz<=0)) fail('pitchHz 無效');
    last=frame.startSeconds;
  }
  return Object.freeze({valid:true,frameCount:result.frames.length,durationSeconds:result.durationSeconds,voicedRatio:result.summary?.voicedRatio??null});
}
