/**
 * DH-49 — AIVAULT native CPU singing-analysis layer.
 * Builds singing-specific descriptors on top of DH-42; does not separate vocals
 * or recognize lyrics. All confidence and interference indicators are heuristics.
 */
import { analyzeSpectrum } from "./dh42-cpu-spectrum-core.mjs";

export const DH49_SCHEMA = "aivault.dh49.native-singing-analysis.v1";
const finite = Number.isFinite;
const clamp = (x, low, high) => Math.max(low, Math.min(high, x));
const fail = (code) => { const error = new TypeError(code); error.code = code; throw error; };

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a,b)=>a-b);
  const middle = Math.floor(sorted.length/2);
  return sorted.length%2 ? sorted[middle] : (sorted[middle-1]+sorted[middle])/2;
}
function linearDetrend(values) {
  const n=values.length;
  if(n<3)return values.map(()=>0);
  let sx=0,sy=0,sxx=0,sxy=0;
  for(let i=0;i<n;i++){sx+=i;sy+=values[i];sxx+=i*i;sxy+=i*values[i]}
  const denom=n*sxx-sx*sx;
  const slope=denom?(n*sxy-sx*sy)/denom:0;
  const intercept=(sy-slope*sx)/n;
  return values.map((v,i)=>v-(intercept+slope*i));
}
function robustPitchTrack(frames) {
  const result=[];
  let previous=null;
  for(let i=0;i<frames.length;i++){
    const frame=frames[i];
    let hz=frame.voiced&&finite(frame.f0Hz)&&frame.f0Hz>0?frame.f0Hz:null;
    let corrected=false;
    if(hz!==null&&previous!==null&&frame.f0Confidence>=0.58){
      const candidates=[hz,hz*2,hz/2].filter(x=>x>=45&&x<=1400);
      const nearest=candidates.reduce((best,value)=>
        Math.abs(Math.log2(value/previous))<Math.abs(Math.log2(best/previous))?value:best,candidates[0]);
      if(Math.abs(Math.log2(nearest/hz))>0.001&&Math.abs(Math.log2(nearest/previous))<0.45){
        hz=nearest;corrected=true;
      }
      if(Math.abs(Math.log2(hz/previous))>0.8&&frame.f0Confidence<0.78)hz=null;
    }
    if(hz!==null)previous=hz;
    result.push({hz:hz===null?null:Number(hz.toFixed(2)),voiced:hz!==null,
      confidence:frame.f0Confidence,octaveCorrected:corrected});
  }
  return result;
}
function vibratoAt(track,index,hopMs,windowMs=600) {
  const radius=Math.max(3,Math.round(windowMs/(2*hopMs)));
  const from=Math.max(0,index-radius),to=Math.min(track.length,index+radius+1);
  const samples=[];
  for(let i=from;i<to;i++)if(track[i].hz!==null)samples.push({index:i,value:1200*Math.log2(track[i].hz)});
  if(samples.length<8)return {rateHz:null,depthCents:null,detected:false};
  const detrended=linearDetrend(samples.map(x=>x.value));
  const crossings=[];
  for(let i=1;i<detrended.length;i++)if(detrended[i-1]<=0&&detrended[i]>0)crossings.push(i);
  const durationSeconds=(samples.at(-1).index-samples[0].index)*hopMs/1000;
  const rate=durationSeconds>0?(crossings.length-1)/durationSeconds:null;
  const depth=Math.sqrt(detrended.reduce((sum,v)=>sum+v*v,0)/detrended.length)*Math.SQRT2;
  const detected=rate!==null&&rate>=3.2&&rate<=9.5&&depth>=12&&depth<=180;
  return {rateHz:rate===null?null:Number(rate.toFixed(2)),depthCents:Number(depth.toFixed(1)),detected};
}
function noteEvents(frames,track,hopMs,{minimumFrames=8,semitoneTolerance=0.7}={}) {
  const events=[];
  let start=0,lastMidi=null;
  const midi=hz=>hz===null?null:69+12*Math.log2(hz/440);
  const flush=end=>{
    if(lastMidi===null||end-start<minimumFrames)return;
    const values=track.slice(start,end).filter(x=>x.hz!==null).map(x=>midi(x.hz));
    if(!values.length)return;
    const center=median(values),hz=440*2**((center-69)/12);
    events.push({startMs:Number(frames[start].startMs.toFixed(2)),
      endMs:Number((frames[end-1].startMs+hopMs).toFixed(2)),
      midi:Number(center.toFixed(2)),frequencyHz:Number(hz.toFixed(2)),
      frameCount:end-start});
  };
  for(let i=0;i<track.length;i++){
    const current=midi(track[i].hz);
    if(current===null){flush(i);start=i+1;lastMidi=null;continue}
    if(lastMidi===null){start=i;lastMidi=current;continue}
    if(Math.abs(current-lastMidi)>semitoneTolerance){
      flush(i);start=i;lastMidi=current;
    } else {
      lastMidi=lastMidi*0.75+current*0.25;
    }
  }
  flush(track.length);
  return events;
}

/**
 * Analyze mono PCM for singing-oriented pitch, vibrato, note, onset and pause cues.
 * sourceAudioSha256 must be calculated by the caller from the exact original PCM asset.
 */
export function analyzeDH49Singing(pcm,{sampleRate,sourceAudioSha256,
  frameMs=40,hopMs=10,melBins=40,minF0Hz=65,maxF0Hz=1100,
  silenceRms=0.008,vibratoWindowMs=600,minimumNoteFrames=8,
  accompanimentRiskThreshold=0.55}={}) {
  if(!(pcm instanceof Float32Array||pcm instanceof Float64Array)||pcm.length<sampleRate*0.25)fail("DH49_PCM_INVALID");
  if(!Number.isInteger(sampleRate)||sampleRate<8000||sampleRate>192000)fail("DH49_SAMPLE_RATE_INVALID");
  if(!/^[a-f0-9]{64}$/i.test(sourceAudioSha256??""))fail("DH49_SOURCE_AUDIO_HASH_REQUIRED");
  if(!finite(silenceRms)||silenceRms<0||silenceRms>0.2)fail("DH49_SILENCE_THRESHOLD_INVALID");
  if(!finite(vibratoWindowMs)||vibratoWindowMs<300||vibratoWindowMs>1200)fail("DH49_VIBRATO_WINDOW_INVALID");
  if(!Number.isInteger(minimumNoteFrames)||minimumNoteFrames<3||minimumNoteFrames>100)fail("DH49_MIN_NOTE_FRAMES_INVALID");
  if(!finite(accompanimentRiskThreshold)||accompanimentRiskThreshold<0.1||accompanimentRiskThreshold>0.95)fail("DH49_RISK_THRESHOLD_INVALID");

  const acoustic=analyzeSpectrum(pcm,{sampleRate,frameMs,hopMs,melBins,minF0Hz,maxF0Hz});
  if(acoustic.frames.length<3)fail("DH49_TOO_FEW_ANALYSIS_FRAMES");
  const pitch=robustPitchTrack(acoustic.frames);
  const fluxValues=acoustic.frames.map(x=>x.spectralFlux);
  const fluxMedian=median(fluxValues);
  const fluxMad=median(fluxValues.map(x=>Math.abs(x-fluxMedian)))||1e-6;
  const onsetThreshold=fluxMedian+Math.max(3*fluxMad,0.015);

  const frames=acoustic.frames.map((frame,index)=>{
    const vibrato=vibratoAt(pitch,index,hopMs,vibratoWindowMs);
    const voiced=pitch[index].voiced;
    const onset=frame.spectralFlux>=onsetThreshold;
    const lowEnergy=frame.rms<silenceRms;
    const accompanimentRiskScore=clamp(
      (voiced?0:0.45)+(frame.spectralFlux>fluxMedian+2*fluxMad?0.2:0)+
      (frame.spectralCentroidHz>3500?0.15:0)+
      (frame.rms>=silenceRms&&!voiced?0.2:0),0,1);
    return {
      index,centerMs:frame.centerMs,startMs:frame.startMs,
      rms:frame.rms,voiced,f0Hz:pitch[index].hz,
      f0Confidence:frame.f0Confidence,octaveCorrected:pitch[index].octaveCorrected,
      vibratoRateHz:vibrato.rateHz,vibratoDepthCents:vibrato.depthCents,
      vibratoDetected:vibrato.detected,onset,lowEnergy,
      accompanimentRiskScore:Number(accompanimentRiskScore.toFixed(3)),
      accompanimentInterferenceLikely:accompanimentRiskScore>=accompanimentRiskThreshold
    };
  });
  const notes=noteEvents(acoustic.frames,pitch,hopMs,{minimumFrames:minimumNoteFrames});
  const pauses=[];
  let pauseStart=null;
  for(let i=0;i<frames.length;i++){
    const isPause=frames[i].lowEnergy&&!frames[i].voiced;
    if(isPause&&pauseStart===null)pauseStart=i;
    if((!isPause||i===frames.length-1)&&pauseStart!==null){
      const end=isPause&&i===frames.length-1?i+1:i;
      const durationMs=(end-pauseStart)*hopMs;
      if(durationMs>=100)pauses.push({startMs:frames[pauseStart].startMs,
        endMs:Number((frames[pauseStart].startMs+durationMs).toFixed(2)),durationMs});
      pauseStart=null;
    }
  }
  const voicedFrames=frames.filter(x=>x.voiced);
  const vibratoFrames=frames.filter(x=>x.vibratoDetected);
  const onsetFrames=frames.filter(x=>x.onset);
  return {
    schema:DH49_SCHEMA,engine:"AIVAULT_DH49_NATIVE_CPU_SINGING_ANALYSIS",
    version:"0.1.0",sourceAudioSha256:sourceAudioSha256.toLowerCase(),
    sourceMethod:acoustic.method,sampleRate,frameMs,hopMs,durationMs:acoustic.durationMs,
    summary:{
      frameCount:frames.length,voicedFrameRatio:Number((voicedFrames.length/frames.length).toFixed(4)),
      noteEventCount:notes.length,vibratoFrameRatio:Number((vibratoFrames.length/frames.length).toFixed(4)),
      onsetCount:onsetFrames.length,pauseCount:pauses.length,
      accompanimentInterferenceFrameRatio:Number((frames.filter(x=>x.accompanimentInterferenceLikely).length/frames.length).toFixed(4))
    },
    frames,notes,pauses,
    limitations:[
      "MONO_MIX_ANALYSIS_ONLY_NO_VOCAL_SOURCE_SEPARATION",
      "F0_IS_AUTOCORRELATION_ESTIMATE_AND_MAY_TRACK_INSTRUMENTS",
      "OCTAVE_CORRECTION_IS_HEURISTIC",
      "VIBRATO_DETECTION_IS_A_LOCAL_PITCH_CONTOUR_HEURISTIC",
      "ONSET_AND_PAUSE_CUES_ARE_NOT_LYRIC_OR_BREATH_RECOGNITION",
      "ACCOMPANIMENT_INTERFERENCE_SCORE_IS_NOT_A_CLASSIFIER",
      "NO_ASR_NO_PHONEME_ALIGNMENT_NO_SINGING_STYLE_CLASSIFIER",
      "REAL_SINGING_RECORDINGS_REQUIRE_VALIDATION"
    ]
  };
}
