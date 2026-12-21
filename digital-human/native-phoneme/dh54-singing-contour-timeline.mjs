/**
 * DH-54 singing pitch-contour timeline.
 * Consumes DH-42 F0 frames and DH-51 dynamics review; no note/lyric recognition.
 */
import { analyzeSingingSegment } from "./dh51-singing-dynamics.mjs";
const finite=Number.isFinite;
const MAX_FRAMES=30000,MAX_DURATION_MS=600000,MAX_EVENTS=10000;
function median(values){const a=[...values].sort((x,y)=>x-y),m=a.length>>1;return a.length%2?a[m]:(a[m-1]+a[m])/2;}
function validate(analysis,options){
 if(!analysis||!Array.isArray(analysis.frames)||!analysis.frames.length||analysis.frames.length>MAX_FRAMES||
  !finite(analysis.durationMs)||analysis.durationMs<=0||analysis.durationMs>MAX_DURATION_MS)
  throw new TypeError("DH54_DH42_ANALYSIS_REQUIRED");
 if(!options||typeof options!=="object"||Array.isArray(options))throw new TypeError("DH54_OPTIONS_INVALID");
 if(analysis.sampleRate!==undefined&&(!Number.isInteger(analysis.sampleRate)||analysis.sampleRate<8000||analysis.sampleRate>192000))
  throw new RangeError("DH54_SAMPLE_RATE_INVALID");
 if(analysis.hopMs!==undefined&&(!finite(analysis.hopMs)||analysis.hopMs<=0||analysis.hopMs>1000))
  throw new RangeError("DH54_HOP_MS_INVALID");
 if(analysis.frameMs!==undefined&&(!finite(analysis.frameMs)||analysis.frameMs<=0||analysis.frameMs>1000))
  throw new RangeError("DH54_FRAME_MS_INVALID");
 let previous=-Infinity;
 for(const f of analysis.frames){
  if(!f||!finite(f.centerMs)||f.centerMs<=previous||f.centerMs<0||f.centerMs>analysis.durationMs||
   !finite(f.rms)||f.rms<0||!finite(f.spectralFlux)||f.spectralFlux<0)
   throw new TypeError("DH54_FRAME_INVALID");
  if(f.voiced===true&&(!finite(f.f0Hz)||f.f0Hz<=0||!finite(f.f0Confidence)||f.f0Confidence<0||f.f0Confidence>1))
   throw new TypeError("DH54_F0_FRAME_INVALID");
  if(f.startMs!==undefined&&(!finite(f.startMs)||f.startMs<0||f.startMs>f.centerMs))
   throw new TypeError("DH54_FRAME_START_INVALID");
  previous=f.centerMs;
 }
 if(options.dynamics!==undefined&&(!options.dynamics||typeof options.dynamics!=="object"||Array.isArray(options.dynamics)))
  throw new TypeError("DH54_DYNAMICS_OPTIONS_INVALID");
 const minConfidence=options.minConfidence??.55,maxGapFrames=options.maxGapFrames??2,
  pitchJumpSemitones=options.pitchJumpSemitones??2.5,minEventMs=options.minEventMs??120;
 if(!finite(minConfidence)||minConfidence<0||minConfidence>1||!Number.isInteger(maxGapFrames)||maxGapFrames<0||maxGapFrames>20||
  !finite(pitchJumpSemitones)||pitchJumpSemitones<.5||pitchJumpSemitones>12||!finite(minEventMs)||minEventMs<40||minEventMs>2000)
  throw new RangeError("DH54_OPTIONS_INVALID");
 return {minConfidence,maxGapFrames,pitchJumpSemitones,minEventMs};
}
function smoothPitch(frames){
 const raw=frames.map(f=>Math.log2(f.f0Hz));
 return raw.map((_,i)=>median(raw.slice(Math.max(0,i-1),Math.min(raw.length,i+2))));
}
function splitAtLargeJumps(frames,pitchSemitones){
 const groups=[];let current=[frames[0]];
 for(let i=1;i<frames.length;i++){
  const before=current[current.length-1],now=frames[i];
  const jump=Math.abs(12*Math.log2(now.f0Hz/before.f0Hz));
  if(jump>=pitchSemitones){groups.push(current);current=[now];}else current.push(now);
 }
 if(current.length)groups.push(current);
 return groups;
}
function contourStats(frames){
 const smoothed=smoothPitch(frames),times=frames.map(f=>f.centerMs/1000),meanT=times.reduce((a,b)=>a+b,0)/times.length,
  meanP=smoothed.reduce((a,b)=>a+b,0)/smoothed.length;
 let numerator=0,denominator=0;
 for(let i=0;i<times.length;i++){numerator+=(times[i]-meanT)*(smoothed[i]-meanP);denominator+=(times[i]-meanT)**2;}
 const slopeSemitonesPerSecond=denominator?12*numerator/denominator:0;
 const cents=smoothed.map(x=>x*1200),rangeCents=Math.max(...cents)-Math.min(...cents);
 return {medianF0Hz:Number((2**median(smoothed)).toFixed(2)),
  pitchRangeSemitones:Number((rangeCents/100).toFixed(3)),
  slopeSemitonesPerSecond:Number(slopeSemitonesPerSecond.toFixed(3))};
}
function groupsFromFrames(frames,maxGapFrames){
 const groups=[];let current=[],gap=0;
 for(const frame of frames){
  if(frame.voiced){current.push(frame);gap=0;}
  else if(current.length){gap++;if(gap>maxGapFrames){groups.push(current);current=[];gap=0;}}
 }
 if(current.length)groups.push(current);
 return groups;
}
export function analyzeDH54SingingContour(analysis,options={}){
 const cfg=validate(analysis,options),voiced=analysis.frames.map(f=>({...f,voiced:f.voiced===true&&f.f0Confidence>=cfg.minConfidence}));
 const rawGroups=groupsFromFrames(voiced,cfg.maxGapFrames),events=[],gaps=[];
 const gapHalf=(analysis.hopMs??10)/2;
 for(const frame of voiced){
  if(!frame.voiced){
   const startMs=Math.max(0,frame.startMs??(frame.centerMs-gapHalf));
   const endMs=Math.min(analysis.durationMs,frame.centerMs+gapHalf);
   const last=gaps[gaps.length-1];
   if(last&&startMs<=last.endMs+0.001)last.endMs=Math.max(last.endMs,endMs);
   else gaps.push({startMs,endMs});
  }
 }
 for(const group of rawGroups){
  const split=splitAtLargeJumps(group,cfg.pitchJumpSemitones),hopMs=analysis.hopMs??10;
  for(let splitIndex=0;splitIndex<split.length;splitIndex++){
   const frames=split[splitIndex],previous=split[splitIndex-1],next=split[splitIndex+1];
   const startMs=previous
    ?(previous[previous.length-1].centerMs+frames[0].centerMs)/2
    :(frames[0].startMs??frames[0].centerMs);
   const endMs=next
    ?(frames[frames.length-1].centerMs+next[0].centerMs)/2
    :Math.min(analysis.durationMs,frames[frames.length-1].centerMs+hopMs);
   const durationMs=endMs-startMs;
   if(durationMs<cfg.minEventMs)continue;
   if(events.length>=MAX_EVENTS)throw new RangeError("DH54_EVENT_LIMIT_EXCEEDED");
   const stats=contourStats(frames),segment={id:"dh54-event-"+String(events.length+1).padStart(4,"0"),
    phone:null,startMs,endMs};
   const dynamics=analyzeSingingSegment({...analysis,frames:voiced},segment,options.dynamics??{});
   let eventType="PITCH_UNSTABLE_CANDIDATE";
   // A strong monotonic contour takes precedence over DH-51's local-median
   // periodicity heuristic, which can mistake a fast glide edge for modulation.
   if(stats.pitchRangeSemitones>=1.5&&Math.abs(stats.slopeSemitonesPerSecond)>=1)eventType="PITCH_GLIDE_CANDIDATE";
   else if(dynamics.vibrato.status==="VIBRATO_CANDIDATE")eventType="VIBRATO_CANDIDATE";
   else if(dynamics.sustain.candidate)eventType="SUSTAINED_PITCH_CANDIDATE";
   events.push({id:segment.id,startMs,endMs,durationMs:Number(durationMs.toFixed(2)),eventType,
    ...stats,voicedFrames:frames.length,dynamics});
  }
 }
 return {schemaVersion:"1.0.0",method:"DH54_DH42_DH51_PITCH_CONTOUR_TIMELINE",
  durationMs:analysis.durationMs,sourceAudioSha256:typeof analysis.sourceAudioSha256==="string"?analysis.sourceAudioSha256.toLowerCase():null,
  eventCount:events.length,events,gaps,
  summary:{sustainedPitchCandidates:events.filter(e=>e.eventType==="SUSTAINED_PITCH_CANDIDATE").length,
   vibratoCandidates:events.filter(e=>e.eventType==="VIBRATO_CANDIDATE").length,
   glideCandidates:events.filter(e=>e.eventType==="PITCH_GLIDE_CANDIDATE").length,
   unstableCandidates:events.filter(e=>e.eventType==="PITCH_UNSTABLE_CANDIDATE").length},
  modelInference:false,acceptedAutomatically:false,
  limitations:["F0 comes from DH-42 autocorrelation and may follow accompaniment or contain octave errors.",
   "Event classes are contour heuristics, not musical note transcription or vocal technique diagnosis.",
   "No lyrics, phonemes, beat grid, key, harmony, singer identity or source separation is inferred.",
   "Synthetic fixtures do not establish real singing performance accuracy."]};
}
