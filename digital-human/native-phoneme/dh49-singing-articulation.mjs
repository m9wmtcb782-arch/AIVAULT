/** DH-49 singing-aware articulation analysis. CPU post-processing only. */
export const DH49_SCHEMA="aivault.dh49.singing-articulation.v1";
const VOWEL_VISEMES=new Set(["aa","E","I","O","U"]),finite=Number.isFinite;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const fail=code=>{throw new TypeError(code)};
function percentile(values,p){
 if(!values.length)return 0;
 const sorted=[...values].sort((a,b)=>a-b),at=(sorted.length-1)*p,lo=Math.floor(at),hi=Math.ceil(at);
 return sorted[lo]+(sorted[hi]-sorted[lo])*(at-lo);
}
function estimateVibrato(points,hopMs){
 const valid=points.filter(p=>p.voiced&&finite(p.f0Hz)&&p.f0Hz>0&&p.f0Confidence>=.55);
 if(valid.length<30||valid.length!==points.length)return {rateHz:null,depthSemitones:null,status:"INSUFFICIENT_STABLE_PITCH"};
 const semitones=valid.map(p=>12*Math.log2(p.f0Hz));
 const centered=semitones.map((v,i)=>{const start=Math.max(0,i-5),end=Math.min(semitones.length,i+6),mean=semitones.slice(start,end).reduce((s,x)=>s+x,0)/(end-start);return v-mean});
 const depth=Math.sqrt(centered.reduce((s,x)=>s+x*x,0)/centered.length)*Math.SQRT2;
 const minLag=Math.max(2,Math.floor(1000/(8*hopMs))),maxLag=Math.min(Math.floor(1000/(3*hopMs)),Math.floor(centered.length/3));
 if(maxLag<=minLag||depth<.12)return {rateHz:null,depthSemitones:Number(depth.toFixed(3)),status:"NO_RELIABLE_VIBRATO_ESTIMATE"};
 let bestLag=0,best=-1;
 for(let lag=minLag;lag<=maxLag;lag++){let xy=0,xx=0,yy=0;for(let i=0;i<centered.length-lag;i++){xy+=centered[i]*centered[i+lag];xx+=centered[i]*centered[i];yy+=centered[i+lag]*centered[i+lag]}const corr=xy/Math.sqrt(Math.max(xx*yy,1e-12));if(corr>best){best=corr;bestLag=lag}}
 const cycles=(valid.length*hopMs/1000)*(1000/(bestLag*hopMs));
 if(best<.6||cycles<3)return {rateHz:null,depthSemitones:Number(depth.toFixed(3)),status:"NO_RELIABLE_VIBRATO_ESTIMATE"};
 return {rateHz:Number((1000/(bestLag*hopMs)).toFixed(2)),depthSemitones:Number(depth.toFixed(3)),status:"HEURISTIC_ESTIMATE_NOT_VOCAL_ISOLATED"};
}
/** Enrich DH-48 phone events with DH-42 F0/RMS features and auxiliary jaw control. */
export function buildDH49SingingArticulation(visemeTimeline,acoustic,options={}){
 if(visemeTimeline?.schema!=="aivault.dh48.native-viseme-bridge.v1")fail("DH49_DH48_TIMELINE_REQUIRED");
 if(!Array.isArray(visemeTimeline.phonemeEvents)||!visemeTimeline.phonemeEvents.length)fail("DH49_PHONEME_EVENTS_REQUIRED");
 if(!acoustic||acoustic.method!=="CPU_STFT_MEL_AUTOCORRELATION"||!Array.isArray(acoustic.frames)||!acoustic.frames.length)fail("DH49_DH42_ACOUSTIC_FRAMES_REQUIRED");
 if(acoustic.sourceAudioSha256!==visemeTimeline.sourceAudioSha256)throw new Error("DH49_SOURCE_AUDIO_HASH_MISMATCH");
 if(!finite(acoustic.hopMs)||acoustic.hopMs<=0||!finite(acoustic.durationMs)||acoustic.durationMs<=0)fail("DH49_ACOUSTIC_TIMING_REQUIRED");
 if(!finite(visemeTimeline.durationSeconds)||visemeTimeline.durationSeconds<=0)fail("DH49_TIMELINE_DURATION_INVALID");
 const durationMs=visemeTimeline.durationSeconds*1000;
 if(Math.abs(durationMs-acoustic.durationMs)>Math.max(50,acoustic.hopMs*2))throw new RangeError("DH49_AUDIO_DURATION_MISMATCH");
 let previous=-Infinity;
 for(const [i,frame] of acoustic.frames.entries()){
  if(!finite(frame.centerMs)||frame.centerMs<=previous||frame.centerMs<0||frame.centerMs>acoustic.durationMs+acoustic.hopMs)throw new RangeError("DH49_FRAME_TIME_INVALID:"+i);
  if(!finite(frame.rms)||frame.rms<0)throw new TypeError("DH49_FRAME_RMS_INVALID:"+i);
  if(frame.voiced===true&&(!finite(frame.f0Hz)||frame.f0Hz<=0||!finite(frame.f0Confidence)))throw new TypeError("DH49_FRAME_F0_INVALID:"+i);
  previous=frame.centerMs;
 }
 const frames=acoustic.frames,events=visemeTimeline.phonemeEvents;
 let lastEnd=-1;
 const eventReports=events.map((event,index)=>{
  if(!finite(event.startMs)||!finite(event.endMs)||event.startMs<lastEnd||event.endMs<=event.startMs||event.endMs>durationMs+1)throw new RangeError("DH49_EVENT_TIME_INVALID:"+index);
  lastEnd=event.endMs;
  const selected=frames.filter(f=>f.centerMs>=event.startMs&&f.centerMs<event.endMs),vowel=VOWEL_VISEMES.has(event.viseme);
  const voiced=selected.filter(f=>f.voiced===true&&finite(f.f0Hz)&&f.f0Hz>0&&f.f0Confidence>=.55),f0=voiced.map(f=>f.f0Hz),rms=selected.map(f=>f.rms);
  const vibrato=vowel?estimateVibrato(selected,acoustic.hopMs):{rateHz:null,depthSemitones:null,status:"NOT_APPLICABLE_NON_VOWEL"};
  return {targetIndex:event.targetIndex??index,phone:event.phone,viseme:event.viseme,startMs:event.startMs,endMs:event.endMs,
   durationMs:Number((event.endMs-event.startMs).toFixed(2)),vowelSustain:vowel&&(event.endMs-event.startMs)>=(options.sustainThresholdMs??180),
   voicedFrameRatio:selected.length?Number((voiced.length/selected.length).toFixed(4)):0,
   medianF0Hz:f0.length?Number(percentile(f0,.5).toFixed(2)):null,
   f0RangeHz:f0.length?[Number(Math.min(...f0).toFixed(2)),Number(Math.max(...f0).toFixed(2))]:null,
   rmsP20:rms.length?Number(percentile(rms,.2).toFixed(6)):null,rmsP90:rms.length?Number(percentile(rms,.9).toFixed(6)):null,
   vibrato,analysisStatus:selected.length?(voiced.length?"ACOUSTIC_FEATURES_OBSERVED":"NO_CONFIDENT_PITCH"):"NO_ACOUSTIC_FRAMES_IN_EVENT"};
 });
 const voicedRms=frames.filter(f=>f.voiced===true&&f.f0Confidence>=.55).map(f=>f.rms),low=percentile(voicedRms,.2),high=percentile(voicedRms,.9),jawKeyframes=[];
 for(const frame of frames){
  const event=events.find(e=>frame.centerMs>=e.startMs&&frame.centerMs<=e.endMs);
  if(!event||!VOWEL_VISEMES.has(event.viseme))continue;
  const energy=high>low?clamp((frame.rms-low)/(high-low),0,1):0;
  const base=({aa:.82,E:.58,I:.34,O:.62,U:.38})[event.viseme],pitchSupport=frame.voiced===true&&frame.f0Confidence>=.55?1:.7;
  jawKeyframes.push({time:Number((frame.centerMs/1000).toFixed(6)),value:Number(clamp((base*.82+energy*.18)*pitchSupport,0,1).toFixed(5)),sourceViseme:event.viseme});
 }
 return Object.freeze({schema:DH49_SCHEMA,mode:"SINGING_ARTICULATION_ASSIST_NOT_SINGING_CLASSIFICATION",
  sourceAudioSha256:visemeTimeline.sourceAudioSha256,durationSeconds:visemeTimeline.durationSeconds,
  eventReports:Object.freeze(eventReports.map(Object.freeze)),
  auxiliaryTracks:Object.freeze(jawKeyframes.length?[{channel:"jawOpen",keyframes:jawKeyframes}]:[]),
  summary:Object.freeze({phonemeEvents:events.length,vowelEvents:eventReports.filter(e=>VOWEL_VISEMES.has(e.viseme)).length,
   sustainedVowels:eventReports.filter(e=>e.vowelSustain).length,eventsWithPitch:eventReports.filter(e=>e.medianF0Hz!==null).length}),
  limitations:Object.freeze(["DH42_F0_CAN_FOLLOW_ACCOMPANIMENT_OR_HARMONICS","NO_VOCAL_SOURCE_SEPARATION",
   "NO_SINGING_VS_SPEECH_CLASSIFIER","VIBRATO_IS_A_HEURISTIC_NOT_A_VOCAL_TECHNIQUE_LABEL",
   "JAW_OPEN_IS_AUXILIARY_CURVE_NOT_FACIAL_DEFORMATION","REAL_SINGING_CORPUS_VALIDATION_REQUIRED"])});
}
