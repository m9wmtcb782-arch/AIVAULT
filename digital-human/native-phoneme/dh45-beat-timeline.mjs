/**
 * DH-45 native CPU beat/timeline estimator.
 * Uses DH-42 spectral-flux novelty only; estimates are not ground-truth beat labels.
 */
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
const finite=Number.isFinite;
function median(values){if(!values.length)return 0;const a=[...values].sort((x,y)=>x-y),m=a.length>>1;return a.length%2?a[m]:(a[m-1]+a[m])/2}
function validate(frames,durationMs,hopMs,minBpm,maxBpm){
 if(!Array.isArray(frames))throw new TypeError("SPECTRUM_FRAMES_REQUIRED");
 if(!finite(durationMs)||durationMs<=0)throw new RangeError("DURATION_INVALID");
 if(!finite(hopMs)||hopMs<5||hopMs>100)throw new RangeError("HOP_MS_INVALID");
 if(!finite(minBpm)||!finite(maxBpm)||minBpm<40||maxBpm>240||maxBpm<=minBpm)throw new RangeError("BPM_RANGE_INVALID");
 let last=-Infinity;
 for(const f of frames){if(!f||!finite(f.centerMs)||!finite(f.spectralFlux)||f.centerMs<=last)throw new TypeError("SPECTRUM_FRAME_INVALID");last=f.centerMs}
}
function insufficientResult(durationMs,hopMs){
 return {schemaVersion:"1.0.0",method:"DH45_SPECTRAL_FLUX_AUTOCORRELATION",durationMs,hopMs,tempo:{bpm:null,beatIntervalMs:null,phaseMs:null,confidence:0,status:"insufficient_data",candidates:[]},beats:[],onsets:[],meter:{value:null,status:"not_inferred"},modelInference:false,uploaded:false,limitations:["At least eight valid spectral frames are required for tempo estimation.","No downbeat, bar, time-signature, lyric, phoneme, or mouth-shape inference is performed."]};
}
function normalizeNovelty(frames){
 const raw=frames.map(f=>Math.max(0,f.spectralFlux));
 const baseline=median(raw),centered=raw.map(v=>Math.max(0,v-baseline));
 const max=Math.max(...centered);
 return max>0?centered.map(v=>v/max):centered;
}
function correlationAt(values,lag){
 let xy=0,xx=0,yy=0;
 for(let i=lag;i<values.length;i++){const a=values[i],b=values[i-lag];xy+=a*b;xx+=a*a;yy+=b*b}
 return xx&&yy?xy/Math.sqrt(xx*yy):0;
}
function findOnsets(values,frames,hopMs,threshold){
 const peaks=[];
 for(let i=1;i<values.length-1;i++){
  if(values[i]>=threshold&&values[i]>=values[i-1]&&values[i]>values[i+1]){
   if(!peaks.length||i-peaks[peaks.length-1].frameIndex>=Math.ceil(80/hopMs))peaks.push({frameIndex:i,timeMs:Number(frames[i].centerMs.toFixed(2)),strength:Number(values[i].toFixed(4))});
   else if(values[i]>peaks[peaks.length-1].strength)peaks[peaks.length-1]={frameIndex:i,timeMs:Number(frames[i].centerMs.toFixed(2)),strength:Number(values[i].toFixed(4))};
  }
 }
 return peaks;
}
export function analyzeBeatTimeline(spectrum,{minBpm=60,maxBpm=180,hopMs=spectrum?.hopMs??20,minimumConfidence=.12}={}){
 const frames=spectrum?.frames,durationMs=spectrum?.durationMs;
 validate(frames,durationMs,hopMs,minBpm,maxBpm);
 if(!finite(minimumConfidence)||minimumConfidence<0||minimumConfidence>1)throw new RangeError("MINIMUM_CONFIDENCE_INVALID");
 if(frames.length<8)return insufficientResult(durationMs,hopMs);
 const novelty=normalizeNovelty(frames),usable=novelty.some(v=>v>0);
 const minLag=Math.max(2,Math.floor(60000/(maxBpm*hopMs))),maxLag=Math.min(frames.length-2,Math.ceil(60000/(minBpm*hopMs)));
 const candidates=[];
 if(usable&&minLag<=maxLag){
  for(let lag=minLag;lag<=maxLag;lag++){
   const score=correlationAt(novelty,lag);
   candidates.push({lag,bpm:60000/(lag*hopMs),correlation:score});
  }
 }
 candidates.sort((a,b)=>b.correlation-a.correlation);
 const best=candidates[0]??{lag:0,bpm:null,correlation:0};
 const confidence=Number(clamp(best.correlation,0,1).toFixed(4));
 const beatIntervalMs=best.lag?best.lag*hopMs:null;
 let phaseMs=null,beats=[];
 if(beatIntervalMs&&confidence>=minimumConfidence){
  let bestPhase=0,bestEnergy=-Infinity;
  for(let phase=0;phase<beatIntervalMs;phase+=hopMs){
   let energy=0,count=0;
   for(let t=phase;t<durationMs;t+=beatIntervalMs){const idx=Math.round((t-frames[0].centerMs)/hopMs);if(idx>=0&&idx<novelty.length){energy+=novelty[idx];count++}}
   const score=count?energy/Math.sqrt(count):0;
   if(score>bestEnergy){bestEnergy=score;bestPhase=phase}
  }
  phaseMs=Number(bestPhase.toFixed(2));
  const first=frames[0].centerMs+bestPhase;
  for(let t=first;t<=durationMs;t+=beatIntervalMs)if(t>=0)beats.push({timeMs:Number(t.toFixed(2)),index:beats.length+1,confidence});
 }
 const peaks=findOnsets(novelty,frames,hopMs,Math.max(.18,median(novelty)*2.5));
 const top=candidates.slice(0,5).map(c=>({bpm:Number(c.bpm.toFixed(2)),intervalMs:c.lag*hopMs,correlation:Number(c.correlation.toFixed(4))}));
 return {schemaVersion:"1.0.0",method:"DH45_SPECTRAL_FLUX_AUTOCORRELATION",durationMs,hopMs,tempo:{bpm:confidence>=minimumConfidence?Number(best.bpm.toFixed(2)):null,beatIntervalMs,phaseMs,confidence,status:confidence>=minimumConfidence?"estimated":"low_confidence",candidates:top},beats,onsets:peaks.map(({timeMs,strength})=>({timeMs,strength})),meter:{value:null,status:"not_inferred"},modelInference:false,uploaded:false,limitations:["BPM and beat phase are heuristic estimates from spectral flux, not ground-truth labels.","Half-time/double-time ambiguity may remain; inspect alternative BPM candidates.","Syncopation, rubato, silence, percussion, accompaniment, and singing can mislead onset and tempo estimates.","No downbeat, bar, time-signature, lyric, phoneme, or mouth-shape inference is performed."]};
}
