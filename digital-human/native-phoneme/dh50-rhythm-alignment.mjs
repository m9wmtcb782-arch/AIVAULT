/**
 * DH-50 — CPU rhythm-grid and phoneme cue synchronizer.
 * Uses a supplied metrical grid; it does not claim to detect beats from audio.
 * Quantization is advisory only: original acoustic timings are never rewritten.
 */
const finite=Number.isFinite;
const SHA256=/^[a-f0-9]{64}$/i;
const round=(n,p=3)=>Math.round(n*10**p)/10**p;

function validate(timeline,grid,options){
 if(!timeline||timeline.schema!=="aivault.dh49.syllable-pitch-timeline.v1"||
    !Array.isArray(timeline.syllables))throw new TypeError("DH50_DH49_TIMELINE_REQUIRED");
 if(!grid||grid.schema!=="aivault.dh50.beat-grid.v1"||
    !finite(grid.bpm)||grid.bpm<30||grid.bpm>300||
    !finite(grid.originMs)||grid.originMs<0||
    !Number.isInteger(grid.beatsPerBar)||grid.beatsPerBar<1||grid.beatsPerBar>12||
    !Number.isInteger(grid.subdivisionsPerBeat)||grid.subdivisionsPerBeat<1||grid.subdivisionsPerBeat>8||
    !finite(grid.durationMs)||grid.durationMs<=0)throw new TypeError("DH50_BEAT_GRID_INVALID");
 if(!finite(options.toleranceMs)||options.toleranceMs<0||options.toleranceMs>1000)
   throw new RangeError("DH50_TOLERANCE_INVALID");
 if(options.sourceAudioSha256!=null&&!SHA256.test(options.sourceAudioSha256))
   throw new TypeError("DH50_SOURCE_AUDIO_SHA256_INVALID");
 let previousEnd=-Infinity;
 for(const [i,s] of timeline.syllables.entries()){
  if(!finite(s.startMs)||!finite(s.endMs)||s.startMs<0||s.endMs<=s.startMs||
     s.endMs>grid.durationMs||s.startMs<previousEnd||!Array.isArray(s.phones))
    throw new RangeError("DH50_SYLLABLE_TIMELINE_INVALID_"+i);
  previousEnd=s.endMs;
  let phoneEnd=s.startMs;
  for(const p of s.phones){
   if(!finite(p.startMs)||!finite(p.endMs)||p.startMs<s.startMs||p.endMs<=p.startMs||
      p.endMs>s.endMs||p.startMs<phoneEnd||typeof p.expected!=="string")
     throw new RangeError("DH50_PHONE_TIMELINE_INVALID_"+i);
   phoneEnd=p.endMs;
  }
 }
}

function buildGrid(grid){
 const stepMs=60000/grid.bpm/grid.subdivisionsPerBeat;
 const points=[];
 for(let index=0;;index++){
  const time=grid.originMs+index*stepMs;
  if(time>grid.durationMs+1e-7)break;
  const beatOrdinal=index/grid.subdivisionsPerBeat;
  const beatInBar=Math.floor(beatOrdinal)%grid.beatsPerBar;
  points.push({
   gridIndex:index,timeMs:round(time),
   beatIndex:Math.floor(beatOrdinal),
   beatInBar:beatInBar+1,
   subdivisionIndex:index%grid.subdivisionsPerBeat,
   barIndex:Math.floor(beatOrdinal/grid.beatsPerBar)+1
  });
  if(index>grid.durationMs/stepMs+2)throw new RangeError("DH50_GRID_POINT_LIMIT");
 }
 return points;
}

function nearestGridPoint(timeMs,points){
 let best=null,bestDelta=Infinity;
 for(const point of points){
  const delta=Math.abs(point.timeMs-timeMs);
  if(delta<bestDelta){best=point;bestDelta=delta;}
  else if(delta===bestDelta&&point.timeMs<best.timeMs){best=point;}
 }
 return {point:best,deltaMs:bestDelta};
}

export function createDH50RhythmAlignment(timeline,beatGrid,options={}){
 const config={
  toleranceMs:options.toleranceMs??80,
  sourceAudioSha256:options.sourceAudioSha256??timeline?.sourceAudioSha256??null,
  phoneToViseme:options.phoneToViseme??{}
 };
 validate(timeline,beatGrid,config);
 if(!config.phoneToViseme||typeof config.phoneToViseme!=="object"||Array.isArray(config.phoneToViseme))
  throw new TypeError("DH50_PHONE_VISEME_MAP_INVALID");
 const points=buildGrid(beatGrid);
 if(!points.length)throw new RangeError("DH50_EMPTY_BEAT_GRID");
 const syllables=timeline.syllables.map((syllable,index)=>{
  const nearest=nearestGridPoint(syllable.startMs,points);
  const matched=nearest.deltaMs<=config.toleranceMs;
  const phoneEvents=syllable.phones.map((phone,phoneIndex)=>{
   const label=phone.observed??phone.expected;
   const viseme=config.phoneToViseme[label]??"UNMAPPED";
   return {
    eventIndex:phoneIndex,phone:label,expectedPhone:phone.expected,
    viseme,visemeStatus:viseme==="UNMAPPED"?"REQUIRES_MAPPING":"MAPPED",
    startMs:phone.startMs,endMs:phone.endMs,
    durationMs:round(phone.endMs-phone.startMs),
    timingSource:"ORIGINAL_ACOUSTIC_ALIGNMENT"
   };
  });
  return {
   syllableIndex:index,syllableId:syllable.syllableId,text:syllable.text,
   lexicalTone:syllable.lexicalTone,
   acousticStartMs:syllable.startMs,acousticEndMs:syllable.endMs,
   suggestedGridStartMs:nearest.point.timeMs,
   onsetDeviationMs:round(syllable.startMs-nearest.point.timeMs),
   nearestGridPoint:nearest.point,
   beatMatch:matched?"WITHIN_TOLERANCE":"REQUIRES_REVIEW",
   phoneEvents,
   status:syllable.status==="REQUIRES_REVIEW"||!matched||
     phoneEvents.some(event=>event.visemeStatus!=="MAPPED")
     ?"REQUIRES_REVIEW":"SCHEDULED"
  };
 });
 const unmappedCount=syllables.reduce((n,s)=>n+s.phoneEvents.filter(e=>e.visemeStatus!=="MAPPED").length,0);
 const reviewCount=syllables.filter(s=>s.status==="REQUIRES_REVIEW").length;
 return {
  schema:"aivault.dh50.rhythm-alignment.v1",
  engine:"AIVAULT_DH50_CPU_RHYTHM_SYNCHRONIZER",
  beatGrid:{bpm:beatGrid.bpm,originMs:beatGrid.originMs,
   beatsPerBar:beatGrid.beatsPerBar,subdivisionsPerBeat:beatGrid.subdivisionsPerBeat,
   stepMs:round(60000/beatGrid.bpm/beatGrid.subdivisionsPerBeat)},
  syllables,gridPointCount:points.length,unmappedVisemeCount:unmappedCount,
  reviewCount,status:reviewCount||unmappedCount?"REQUIRES_REVIEW":"SCHEDULED",
  sourceAudioSha256:config.sourceAudioSha256,
  timingPolicy:"ADVISORY_QUANTIZATION_ONLY_ORIGINAL_PHONE_TIMINGS_PRESERVED",
  beatGridProvenance:"CALLER_SUPPLIED_METRICAL_GRID_NOT_AUDIO_BEAT_DETECTION",
  notes:[
   "Suggested grid onsets do not alter recorded syllable or phone timestamps.",
   "Beat-grid BPM and origin must be measured or reviewed by the caller.",
   "Unmapped phones remain explicit; no viseme is fabricated."
  ]
 };
}
