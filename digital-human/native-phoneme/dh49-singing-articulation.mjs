/** DH-49 singing-aware articulation analysis. CPU post-processing only. */
export const DH49_SCHEMA="aivault.dh49.singing-articulation.v1";
const VOWEL_VISEMES=new Set(["aa","E","I","O","U"]),finite=Number.isFinite,clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const fail=code=>{throw new TypeError(code)};
function percentile(values,p){if(!values.length)return 0;const s=[...values].sort((a,b)=>a-b),at=(s.length-1)*p,lo=Math.floor(at),hi=Math.ceil(at);return s[lo]+(s[hi]-s[lo])*(at-lo)}
function lowerBound(frames,time){let lo=0,hi=frames.length;while(lo<hi){const mid=(lo+hi)>>1;if(frames[mid].centerMs<time)lo=mid+1;else hi=mid}return lo}
function estimateVibrato(points,hopMs){
 const valid=points.filter(p=>p.voiced&&finite(p.f0Hz)&&p.f0Hz>0&&p.f0Confidence>=.55);
 if(valid.length<30||valid.length!==points.length)return {rateHz:null,depthSemitones:null,status:"INSUFFICIENT_STABLE_PITCH"};
 const semitones=valid.map(p=>12*Math.log2(p.f0Hz));
 const centered=semitones.map((v,i)=>{const a=Math.max(0,i-5),b=Math.min(semitones.length,i+6),mean=semitones.slice(a,b).reduce((s,x)=>s+x,0)/(b-a);return v-mean});
 const depth=Math.sqrt(centered.reduce((s,x)=>s+x*x,0)/centered.length)*Math.SQRT2;
 const minLag=Math.max(2,Math.floor(1000/(8*hopMs))),maxLag=Math.min(Math.floor(1000/(3*hopMs)),Math.floor(centered.length/3));
 if(maxLag<=minLag||depth<.12)return {rateHz:null,depthSemitones:Number(depth.toFixed(3)),status:"NO_RELIABLE_VIBRATO_ESTIMATE"};
 let bestLag=0,best=-1;
 for(let lag=minLag;lag<=maxLag;lag++){let xy=0,xx=0,yy=0;for(let i=0;i<centered.length-lag;i++){xy+=centered[i]*centered[i+lag];xx+=centered[i]*centered[i];yy+=centered[i+lag]*centered[i+lag]}const corr=xy/Math.sqrt(Math.max(xx*yy,1e-12));if(corr>best){best=corr;bestLag=lag}}
 const cycles=valid.length*hopMs/1000*1000/(bestLag*hopMs);
 if(best<.6||cycles<3)return {rateHz:null,depthSemitones:Number(depth.toFixed(3)),status:"NO_RELIABLE_VIBRATO_ESTIMATE"};
 return {rateHz:Number((1000/(bestLag*hopMs)).toFixed(2)),depthSemitones:Number(depth.toFixed(3)),status:"HEURISTIC_ESTIMATE_NOT_VOCAL_ISOLATED"};
}
export function buildDH49SingingArticulation(visemeTimeline,acoustic,options={}){
 if(visemeTimeline?.schema!=="aivault.dh48.native-viseme-bridge.v1")fail("DH49_DH48_TIMELINE_REQUIRED");
 if(!Array.isArray(visemeTimeline.phonemeEvents)||!visemeTimeline.phonemeEvents.length||visemeTimeline.phonemeEvents.length>10000)fail("DH49_PHONEME_EVENTS_REQUIRED");
 if(!acoustic||acoustic.method!=="CPU_STFT_MEL_AUTOCORRELATION"||!Array.isArray(acoustic.frames)||!acoustic.frames.length||acoustic.frames.length>50000)fail("DH49_DH42_ACOUSTIC_FRAMES_REQUIRED");
 if(typeof visemeTimeline.sourceAudioSha256!=="string"||!/^[a-f0-9]{64}$/i.test(visemeTimeline.sourceAudioSha256))fail("DH49_SOURCE_AUDIO_HASH_REQUIRED");
 if(acoustic.sourceAudioSha256!==visemeTimeline.sourceAudioSha256)throw new Error("DH49_SOURCE_AUDIO_HASH_MISMATCH");
 if(!finite(acoustic.hopMs)||acoustic.hopMs<=0||!finite(acoustic.durationMs)||acoustic.durationMs<=0)fail("DH49_ACOUSTIC_TIMING_REQUIRED");
 if(!finite(visemeTimeline.durationSeconds)||visemeTimeline.durationSeconds<=0)fail("DH49_TIMELINE_DURATION_INVALID");
 if(!finite(options.sustainThresholdMs??180)||(options.sustainThresholdMs??180)<0)fail("DH49_SUSTAIN_THRESHOLD_INVALID");
 const durationMs=visemeTimeline.durationSeconds*1000;
 if(Math.abs(durationMs-acoustic.durationMs)>Math.max(50,acoustic.hopMs*2))throw new RangeError("DH49_AUDIO_DURATION_MISMATCH");
 const frames=acoustic.frames;let previous=-Infinity;
 for(const [i,f] of frames.entries()){
  if(!finite(f.centerMs)||f.centerMs<=previous||f.centerMs<0||f.centerMs>acoustic.durationMs+acoustic.hopMs)throw new RangeError("DH49_FRAME_TIME_INVALID:"+i);
  if(!finite(f.rms)||f.rms<0)throw new TypeError("DH49_FRAME_RMS_INVALID:"+i);
  if(f.voiced===true&&(!finite(f.f0Hz)||f.f0Hz<=0||!finite(f.f0Confidence)||f.f0Confidence<0||f.f0Confidence>1))throw new TypeError("DH49_FRAME_F0_INVALID:"+i);
  previous=f.centerMs;
 }
 const events=visemeTimeline.phonemeEvents,reports=[];let lastEnd=-1;
 for(let i=0;i<events.length;i++){
  const e=events[i];
  if(!finite(e.startMs)||!finite(e.endMs)||e.startMs<lastEnd||e.endMs<=e.startMs||e.endMs>durationMs+1||typeof e.viseme!=="string")throw new RangeError("DH49_EVENT_TIME_INVALID:"+i);
  lastEnd=e.endMs;
  const start=lowerBound(frames,e.startMs),end=lowerBound(frames,e.endMs),selected=frames.slice(start,end),vowel=VOWEL_VISEMES.has(e.viseme);
  const voiced=selected.filter(f=>f.voiced===true&&finite(f.f0Hz)&&f.f0Hz>0&&f.f0Confidence>=.55),f0=voiced.map(f=>f.f0Hz),rms=selected.map(f=>f.rms);
  reports.push({targetIndex:e.targetIndex??i,phone:e.phone,viseme:e.viseme,startMs:e.startMs,endMs:e.endMs,durationMs:Number((e.endMs-e.startMs).toFixed(2)),
   vowelSustain:vowel&&(e.endMs-e.startMs)>=(options.sustainThresholdMs??180),voicedFrameRatio:selected.length?Number((voiced.length/selected.length).toFixed(4)):0,
   medianF0Hz:f0.length?Number(percentile(f0,.5).toFixed(2)):null,f0RangeHz:f0.length?[Number(Math.min(...f0).toFixed(2)),Number(Math.max(...f0).toFixed(2))]:null,
   rmsP20:rms.length?Number(percentile(rms,.2).toFixed(6)):null,rmsP90:rms.length?Number(percentile(rms,.9).toFixed(6)):null,
   vibrato:vowel?estimateVibrato(selected,acoustic.hopMs):{rateHz:null,depthSemitones:null,status:"NOT_APPLICABLE_NON_VOWEL"},
   analysisStatus:selected.length?(voiced.length?"ACOUSTIC_FEATURES_OBSERVED":"NO_CONFIDENT_PITCH"):"NO_ACOUSTIC_FRAMES_IN_EVENT"});
 }
 const voicedRms=frames.filter(f=>f.voiced===true&&f.f0Confidence>=.55).map(f=>f.rms),low=percentile(voicedRms,.2),high=percentile(voicedRms,.9),jawKeyframes=[];
 let eventIndex=0;
 for(const f of frames){
  while(eventIndex<events.length&&events[eventIndex].endMs<=f.centerMs)eventIndex++;
  const e=events[eventIndex];
  if(!e||f.centerMs<e.startMs||f.centerMs>=e.endMs||!VOWEL_VISEMES.has(e.viseme))continue;
  const energy=high>low?clamp((f.rms-low)/(high-low),0,1):0,base=({aa:.82,E:.58,I:.34,O:.62,U:.38})[e.viseme],pitchSupport=f.voiced===true&&f.f0Confidence>=.55?1:.7;
  jawKeyframes.push({time:Number((f.centerMs/1000).toFixed(6)),value:Number(clamp((base*.82+energy*.18)*pitchSupport,0,1).toFixed(5)),sourceViseme:e.viseme});
 }
 return Object.freeze({schema:DH49_SCHEMA,mode:"SINGING_ARTICULATION_ASSIST_NOT_SINGING_CLASSIFICATION",sourceAudioSha256:visemeTimeline.sourceAudioSha256,
  durationSeconds:visemeTimeline.durationSeconds,eventReports:Object.freeze(reports.map(Object.freeze)),
  auxiliaryTracks:Object.freeze(jawKeyframes.length?[{channel:"jawOpen",keyframes:jawKeyframes}]:[]),
  summary:Object.freeze({phonemeEvents:events.length,vowelEvents:reports.filter(e=>VOWEL_VISEMES.has(e.viseme)).length,sustainedVowels:reports.filter(e=>e.vowelSustain).length,eventsWithPitch:reports.filter(e=>e.medianF0Hz!==null).length}),
  limitations:Object.freeze(["DH42_F0_CAN_FOLLOW_ACCOMPANIMENT_OR_HARMONICS","NO_VOCAL_SOURCE_SEPARATION","NO_SINGING_VS_SPEECH_CLASSIFIER","VIBRATO_IS_A_HEURISTIC_NOT_A_VOCAL_TECHNIQUE_LABEL","JAW_OPEN_IS_AUXILIARY_CURVE_NOT_FACIAL_DEFORMATION","REAL_SINGING_CORPUS_VALIDATION_REQUIRED"])});
}
