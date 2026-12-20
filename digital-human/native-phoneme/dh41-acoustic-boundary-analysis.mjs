/**
 * DH-41 CPU acoustic boundary analysis.
 * Extracts signal-level features and proposes timing refinements for human review.
 * It does NOT recognize phonemes, words, lyrics, or singing technique.
 */
const clamp=(value,min,max)=>Math.min(max,Math.max(min,value));

export function extractAcousticFrames(pcm,{sampleRate,frameMs=20,hopMs=10}={}) {
  if (!(pcm instanceof Float32Array || pcm instanceof Float64Array)) throw new TypeError("PCM_FLOAT_ARRAY_REQUIRED");
  if (!Number.isInteger(sampleRate)||sampleRate<8000||sampleRate>192000) throw new RangeError("SAMPLE_RATE_INVALID");
  if (!Number.isFinite(frameMs)||frameMs<5||frameMs>100) throw new RangeError("FRAME_MS_INVALID");
  if (!Number.isFinite(hopMs)||hopMs<=0||hopMs>frameMs) throw new RangeError("HOP_MS_INVALID");
  const frameSize=Math.max(1,Math.round(sampleRate*frameMs/1000));
  const hopSize=Math.max(1,Math.round(sampleRate*hopMs/1000));
  const frames=[];
  for(let start=0;start+frameSize<=pcm.length;start+=hopSize){
    let sum=0,crossings=0,peak=0,previous=pcm[start]||0;
    for(let i=0;i<frameSize;i++){
      const value=Number.isFinite(pcm[start+i])?pcm[start+i]:0;
      sum+=value*value;peak=Math.max(peak,Math.abs(value));
      if(i>0&&((value>=0&&previous<0)||(value<0&&previous>=0)))crossings++;
      previous=value;
    }
    frames.push({
      startMs:start/sampleRate*1000,
      endMs:(start+frameSize)/sampleRate*1000,
      centerMs:(start+frameSize/2)/sampleRate*1000,
      rms:Math.sqrt(sum/frameSize),
      peak,
      zeroCrossingRate:crossings/Math.max(1,frameSize-1)
    });
  }
  return {sampleRate,frameMs,hopMs,frameSize,hopSize,durationMs:pcm.length/sampleRate*1000,frames};
}

function percentile(values,p) {
  if(!values.length)return 0;
  const sorted=[...values].sort((a,b)=>a-b);
  return sorted[Math.min(sorted.length-1,Math.floor((sorted.length-1)*p))];
}

function localBoundary(frames,targetMs,windowMs,durationMs,edge) {
  const candidates=frames.filter(frame=>Math.abs(frame.centerMs-targetMs)<=windowMs);
  if(candidates.length<2)return {timeMs:targetMs,confidence:0,reason:"INSUFFICIENT_LOCAL_FRAMES"};
  const energies=candidates.map(frame=>frame.rms);
  const floor=percentile(energies,.2);
  const ceiling=percentile(energies,.9);
  if(ceiling-floor<1e-7)return {timeMs:targetMs,confidence:0,reason:"LOW_ENERGY_CONTRAST"};
  const threshold=floor+(ceiling-floor)*.35;
  let chosen=candidates[0];
  if(edge==="start"){
    chosen=candidates.find(frame=>frame.rms>=threshold)||candidates[candidates.length-1];
  }else{
    for(let i=candidates.length-1;i>=0;i--){if(candidates[i].rms>=threshold){chosen=candidates[i];break}}
  }
  const delta=Math.abs(chosen.centerMs-targetMs);
  const contrast=clamp((ceiling-floor)/(ceiling+1e-9),0,1);
  const confidence=clamp(contrast*(1-delta/Math.max(windowMs,1)),0,1);
  return {timeMs:Math.round(clamp(chosen.centerMs,0,durationMs)),confidence:Number(confidence.toFixed(4)),reason:"RMS_ENERGY_TRANSITION"};
}

export function suggestSegmentBoundaries(features,segment,{searchWindowMs=120,minDurationMs=15}={}) {
  if(!features||!Array.isArray(features.frames)||!features.frames.length)throw new TypeError("ACOUSTIC_FEATURES_REQUIRED");
  if(!segment||!Number.isFinite(segment.startMs)||!Number.isFinite(segment.endMs)||segment.endMs<=segment.startMs)throw new RangeError("SEGMENT_RANGE_INVALID");
  const durationMs=features.durationMs;
  const start=localBoundary(features.frames,segment.startMs,searchWindowMs,durationMs,"start");
  const end=localBoundary(features.frames,segment.endMs,searchWindowMs,durationMs,"end");
  const valid=end.timeMs-start.timeMs>=minDurationMs;
  return {
    segmentId:segment.id??null,
    original:{startMs:segment.startMs,endMs:segment.endMs},
    suggestion:{startMs:start.timeMs,endMs:end.timeMs},
    confidence:Number(Math.min(start.confidence,end.confidence).toFixed(4)),
    accepted:false,
    status:valid?"REVIEW_SUGGESTION":"REVIEW_REQUIRED",
    evidence:{start,end,method:"LOCAL_RMS_ENERGY"},
    note:"Signal-energy boundary only; not a phoneme recognition or forced-alignment result."
  };
}

export function analyzeAnnotatedTimeline(features,segments,{searchWindowMs=120}={}) {
  if(!Array.isArray(segments))throw new TypeError("SEGMENTS_ARRAY_REQUIRED");
  const suggestions=segments.map(segment=>suggestSegmentBoundaries(features,segment,{searchWindowMs}));
  const ordered=[...segments].sort((a,b)=>a.startMs-b.startMs);
  const overlaps=[];
  for(let i=1;i<ordered.length;i++){
    if(ordered[i].startMs<ordered[i-1].endMs)overlaps.push({leftId:ordered[i-1].id??null,rightId:ordered[i].id??null,overlapMs:ordered[i-1].endMs-ordered[i].startMs});
  }
  return {
    schemaVersion:"1.0.0",
    method:"CPU_RMS_BOUNDARY_REVIEW",
    durationMs:features.durationMs,
    segmentCount:segments.length,
    suggestions,
    overlaps,
    summary:{suggestionsNeedingReview:suggestions.filter(item=>item.status==="REVIEW_REQUIRED").length,overlapCount:overlaps.length},
    modelInference:false
  };
}
