/**
 * DH-51 singing dynamics and phoneme-boundary review.
 * Analyzes DH-42 signal features; it is not a singing recognizer or forced aligner.
 */
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
const finite=Number.isFinite;
const MAX_FRAMES=30000,MAX_DURATION_MS=600000,MAX_SEGMENTS=5000;
function median(values){if(!values.length)return null;const s=[...values].sort((a,b)=>a-b);const m=s.length>>1;return s.length%2?s[m]:(s[m-1]+s[m])/2;}
function percentile(values,p){if(!values.length)return null;const s=[...values].sort((a,b)=>a-b);return s[Math.min(s.length-1,Math.floor((s.length-1)*p))];}
function validateFeatures(features){
 if(!features||!Array.isArray(features.frames)||!features.frames.length||features.frames.length>MAX_FRAMES||
  !finite(features.durationMs)||features.durationMs<=0||features.durationMs>MAX_DURATION_MS)
  throw new TypeError("DH51_SPECTRUM_FEATURES_REQUIRED");
 let previous=-Infinity;
 for(const f of features.frames){
  if(!f||!finite(f.centerMs)||f.centerMs<=previous||f.centerMs<0||f.centerMs>features.durationMs||
   !finite(f.rms)||f.rms<0||!finite(f.spectralFlux)||f.spectralFlux<0)
   throw new TypeError("DH51_FEATURE_FRAME_INVALID");
  previous=f.centerMs;
 }
}
function lowerBound(frames,timeMs){
 let lo=0,hi=frames.length;
 while(lo<hi){const mid=(lo+hi)>>1;if(frames[mid].centerMs<timeMs)lo=mid+1;else hi=mid;}
 return lo;
}
function upperBound(frames,timeMs){
 let lo=0,hi=frames.length;
 while(lo<hi){const mid=(lo+hi)>>1;if(frames[mid].centerMs<=timeMs)lo=mid+1;else hi=mid;}
 return lo;
}
function validateOptions(options){
 if(!options||typeof options!=="object"||Array.isArray(options))throw new TypeError("DH51_OPTIONS_INVALID");
}
function validateSegment(segment,durationMs){
 if(!segment||!finite(segment.startMs)||!finite(segment.endMs)||segment.startMs<0||segment.endMs<=segment.startMs||segment.endMs>durationMs)
  throw new RangeError("DH51_SEGMENT_RANGE_INVALID");
}
function movingAverageTrend(points,windowMs){
 const half=windowMs/2,out=new Array(points.length);let left=0,right=0,sum=0;
 for(let i=0;i<points.length;i++){
  const time=points[i].timeMs;
  while(right<points.length&&points[right].timeMs<=time+half){sum+=points[right].logHz;right++;}
  while(left<right&&points[left].timeMs<time-half){sum-=points[left].logHz;left++;}
  out[i]=sum/Math.max(1,right-left);
 }
 return out;
}
function positiveCrossings(points,residual){
 const times=[];
 for(let i=1;i<points.length;i++){
  if(residual[i-1]<=0&&residual[i]>0){
   const a=residual[i-1],b=residual[i],ratio=(-a)/(b-a);
   times.push(points[i-1].timeMs+(points[i].timeMs-points[i-1].timeMs)*ratio);
  }
 }
 return times;
}
export function analyzeSingingSegment(features,segment,options={}){
 validateFeatures(features);validateSegment(segment,features.durationMs);validateOptions(options);
 const confidenceThreshold=options.f0ConfidenceThreshold??0.55;
 const minSustainMs=options.minSustainMs??350;
 const trendWindowMs=options.trendWindowMs??400;
 if(!finite(confidenceThreshold)||confidenceThreshold<0||confidenceThreshold>1||
  !finite(minSustainMs)||minSustainMs<100||minSustainMs>30000||
  !finite(trendWindowMs)||trendWindowMs<150||trendWindowMs>5000)
  throw new RangeError("DH51_OPTIONS_INVALID");
 const first=lowerBound(features.frames,segment.startMs),last=upperBound(features.frames,segment.endMs);
 const inRange=features.frames.slice(first,last);
 const voiced=inRange.filter(f=>f.voiced===true&&finite(f.f0Hz)&&f.f0Hz>0&&finite(f.f0Confidence)&&f.f0Confidence>=confidenceThreshold);
 const durationMs=segment.endMs-segment.startMs,coverage=inRange.length?voiced.length/inRange.length:0;
 const hz=voiced.map(f=>f.f0Hz),medianF0Hz=median(hz);
 const points=voiced.map(f=>({timeMs:f.centerMs,logHz:Math.log2(f.f0Hz)}));
 let vibratoRateHz=null,vibratoExtentCents=null,vibratoCycles=0,vibratoStatus="INSUFFICIENT_VOICED_FRAMES";
 if(points.length>=8&&durationMs>=minSustainMs){
  const trend=movingAverageTrend(points,trendWindowMs),residual=points.map((p,i)=>p.logHz-trend[i]);
  const crossings=positiveCrossings(points,residual);
  const periods=[];for(let i=1;i<crossings.length;i++){const period=crossings[i]-crossings[i-1];if(period>=80&&period<=1000)periods.push(period);}
  vibratoCycles=periods.length;
  const cents=residual.map(x=>x*1200);
  vibratoExtentCents=Number((percentile(cents,.9)-percentile(cents,.1)).toFixed(2));
  if(periods.length>=2){
   vibratoRateHz=Number((1000/median(periods)).toFixed(3));
   vibratoStatus=vibratoRateHz>=2&&vibratoRateHz<=9?"VIBRATO_CANDIDATE":"PERIODIC_MODULATION_OUTSIDE_TYPICAL_RANGE";
  }else vibratoStatus="INSUFFICIENT_CYCLES";
 }
 const sustained=durationMs>=minSustainMs&&coverage>=0.7&&voiced.length>=8;
 return {
  schemaVersion:"1.0.0",method:"DH51_F0_CONTOUR_REVIEW",
  segment:{id:segment.id??null,phone:segment.phone??null,startMs:segment.startMs,endMs:segment.endMs,durationMs},
  pitch:{medianF0Hz:medianF0Hz===null?null:Number(medianF0Hz.toFixed(2)),
   p10F0Hz:percentile(hz,.1),p90F0Hz:percentile(hz,.9),voicedFrames:voiced.length,totalFrames:inRange.length,
   voicedCoverage:Number(coverage.toFixed(4))},
  sustain:{candidate:sustained,status:sustained?"SUSTAINED_NOTE_CANDIDATE":"SUSTAIN_NOT_ESTABLISHED"},
  vibrato:{status:vibratoStatus,rateHz:vibratoRateHz,extentPeakToPeakCents:vibratoExtentCents,observedCycles:vibratoCycles},
  accepted:false,requiresHumanReview:true,
  limitations:["F0 is inherited from DH-42 autocorrelation and may contain octave errors or accompaniment tracking.",
   "Periodic pitch modulation is only a vibrato candidate, not a musical-performance judgment.",
   "No phoneme recognition, note transcription, source separation, or forced alignment is performed."]
 };
}
function boundaryScore(left,right){
 const energy=Math.abs(Math.log((right.rms+1e-7)/(left.rms+1e-7)));
 const flux=Math.max(left.spectralFlux,right.spectralFlux);
 return energy+flux;
}
function suggestBoundary(features,targetMs,windowMs){
 const frames=features.frames,indices=[];
 const first=Math.max(1,lowerBound(frames,targetMs-windowMs)-1);
 const last=Math.min(frames.length-1,upperBound(frames,targetMs+windowMs));
 for(let i=first;i<=last;i++){
  const time=(frames[i-1].centerMs+frames[i].centerMs)/2;
  if(Math.abs(time-targetMs)<=windowMs)indices.push({time,score:boundaryScore(frames[i-1],frames[i])});
 }
 if(!indices.length)return {timeMs:targetMs,confidence:0,reason:"NO_LOCAL_FEATURE_TRANSITION"};
 indices.sort((a,b)=>b.score-a.score||a.time-b.time);
 const best=indices[0],baseline=median(indices.map(x=>x.score))??0;
 const contrast=best.score/(best.score+baseline+1e-9);
 const proximity=1-Math.abs(best.time-targetMs)/Math.max(windowMs,1);
 return {timeMs:Number(best.time.toFixed(2)),confidence:Number(clamp(contrast*proximity,0,1).toFixed(4)),
  reason:best.score>1e-5?"RMS_AND_SPECTRAL_FLUX_TRANSITION":"LOW_FEATURE_CONTRAST"};
}
export function suggestSingingPhoneBoundaries(features,segment,options={}){
 validateFeatures(features);validateSegment(segment,features.durationMs);validateOptions(options);
 const searchWindowMs=options.searchWindowMs??100;
 if(!finite(searchWindowMs)||searchWindowMs<20||searchWindowMs>500)throw new RangeError("DH51_SEARCH_WINDOW_INVALID");
 const start=suggestBoundary(features,segment.startMs,searchWindowMs);
 const end=suggestBoundary(features,segment.endMs,searchWindowMs);
 const valid=end.timeMs-start.timeMs>=10;
 return {schemaVersion:"1.0.0",method:"DH51_RMS_SPECTRAL_FLUX_BOUNDARY_REVIEW",
  segmentId:segment.id??null,original:{startMs:segment.startMs,endMs:segment.endMs},
  suggestion:{startMs:start.timeMs,endMs:end.timeMs},
  confidence:Number(Math.min(start.confidence,end.confidence).toFixed(4)),
  status:valid?"REVIEW_SUGGESTION":"REVIEW_REQUIRED",accepted:false,evidence:{start,end},
  note:"Feature-transition proposal only. Sustained vowels may have no clear acoustic boundary; human annotation remains authoritative."};
}
export function analyzeSingingTimeline(features,segments,options={}){
 validateFeatures(features);validateOptions(options);
 if(!Array.isArray(segments)||segments.length>MAX_SEGMENTS)throw new TypeError("DH51_SEGMENTS_ARRAY_REQUIRED");
 let previousEnd=0;
 for(const segment of segments){
  validateSegment(segment,features.durationMs);
  if(segment.startMs<previousEnd-0.001)throw new RangeError("DH51_SEGMENTS_OVERLAP_OR_UNSORTED");
  previousEnd=segment.endMs;
 }
 const dynamics=segments.map(segment=>analyzeSingingSegment(features,segment,options));
 const boundaries=segments.map(segment=>suggestSingingPhoneBoundaries(features,segment,options));
 return {schemaVersion:"1.0.0",method:"DH51_SINGING_REVIEW_PIPELINE",durationMs:features.durationMs,
  segmentCount:segments.length,dynamics,boundaries,
  summary:{sustainedCandidates:dynamics.filter(x=>x.sustain.candidate).length,
   vibratoCandidates:dynamics.filter(x=>x.vibrato.status==="VIBRATO_CANDIDATE").length,
   boundariesNeedingReview:boundaries.filter(x=>x.status==="REVIEW_REQUIRED").length},
  modelInference:false,acceptedAutomatically:false};
}
