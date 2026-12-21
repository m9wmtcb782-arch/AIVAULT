/**
 * DH-55 phoneme/viseme timeline bridge.
 * Consumes caller-supplied phone alignments and DH-54 contour events.
 * It does not recognize lyrics, force-align audio, or invent viseme mappings.
 */
const finite=Number.isFinite;
const MAX_DURATION_MS=600000,MAX_FRAMES=36000,MAX_PHONE_SEGMENTS=50000,MAX_PITCH_EVENTS=50000,MAX_VISEME_MAPPINGS=512;
function validate(input){
 const {phoneSegments,singingTimeline,visemeMap,durationMs,frameRate=30,sourceAudioSha256}=input??{};
 if(!Array.isArray(phoneSegments)||phoneSegments.length>MAX_PHONE_SEGMENTS)throw new TypeError("DH55_PHONE_SEGMENTS_REQUIRED");
 if(!singingTimeline||!Array.isArray(singingTimeline.events)||singingTimeline.events.length>MAX_PITCH_EVENTS)throw new TypeError("DH55_SINGING_TIMELINE_REQUIRED");
 if(!visemeMap||typeof visemeMap!=="object"||Array.isArray(visemeMap))throw new TypeError("DH55_VISEME_MAP_REQUIRED");
 if(!finite(durationMs)||durationMs<=0||durationMs>MAX_DURATION_MS)throw new RangeError("DH55_DURATION_INVALID");
 if(!finite(singingTimeline.durationMs)||Math.abs(singingTimeline.durationMs-durationMs)>1)
  throw new RangeError("DH55_TIMELINE_DURATION_MISMATCH");
 if(!Number.isInteger(frameRate)||frameRate<24||frameRate>60)throw new RangeError("DH55_FRAME_RATE_INVALID");
 if(typeof sourceAudioSha256!=="string"||!/^[a-f0-9]{64}$/i.test(sourceAudioSha256))throw new TypeError("DH55_SOURCE_AUDIO_SHA256_REQUIRED");
 if(Math.ceil(durationMs*frameRate/1000)>MAX_FRAMES)throw new RangeError("DH55_FRAME_COUNT_LIMIT_EXCEEDED");
 if(Object.keys(visemeMap).length>MAX_VISEME_MAPPINGS)throw new RangeError("DH55_VISEME_MAP_LIMIT_EXCEEDED");
 if(typeof singingTimeline.sourceAudioSha256==="string"&&
  singingTimeline.sourceAudioSha256.toLowerCase()!==sourceAudioSha256.toLowerCase())
  throw new Error("DH55_SOURCE_AUDIO_HASH_MISMATCH");
 for(const [phone,viseme] of Object.entries(visemeMap)){
  if(!phone||typeof viseme!=="string"||!viseme.trim())throw new TypeError("DH55_VISEME_MAPPING_INVALID");
 }
 let previousStart=-Infinity,previousEnd=0;
 for(const segment of phoneSegments){
  if(!segment||!finite(segment.startMs)||!finite(segment.endMs)||segment.startMs<0||
   segment.endMs<=segment.startMs||segment.endMs>durationMs||segment.startMs<previousStart||
   segment.startMs<previousEnd-0.001)throw new RangeError("DH55_PHONE_SEGMENT_RANGE_INVALID");
  const effectiveStatus=segment.status??(typeof segment.phone==="string"&&segment.phone.trim()?"resolved":"unresolved");
  if(effectiveStatus!=="resolved"&&effectiveStatus!=="unresolved"&&effectiveStatus!=="aligned")
   throw new TypeError("DH55_PHONE_STATUS_INVALID");
  if((effectiveStatus==="resolved"||effectiveStatus==="aligned")&&
    (typeof segment.phone!=="string"||!segment.phone.trim()))
   throw new TypeError("DH55_RESOLVED_PHONE_REQUIRED");
  if(segment.meanScore!==undefined&&(!finite(segment.meanScore)||segment.meanScore<0||segment.meanScore>1))
   throw new RangeError("DH55_PHONE_SCORE_INVALID");
  previousStart=segment.startMs;previousEnd=segment.endMs;
 }
 let lastEventStart=-Infinity,lastEventEnd=0;
 for(const event of singingTimeline.events){
  if(!event||!finite(event.startMs)||!finite(event.endMs)||event.startMs<0||event.endMs<=event.startMs||
   event.endMs>durationMs||event.startMs<lastEventStart||event.startMs<lastEventEnd-0.001||
   typeof event.eventType!=="string"||!event.eventType.trim()||
   (event.medianF0Hz!==null&&event.medianF0Hz!==undefined&&(!finite(event.medianF0Hz)||event.medianF0Hz<=0)))
   throw new RangeError("DH55_PITCH_EVENT_RANGE_INVALID");
  lastEventStart=event.startMs;lastEventEnd=event.endMs;
 }
 return {phoneSegments,singingTimeline,visemeMap,durationMs,frameRate,sourceAudioSha256};
}
function findPitchEvents(segment,events){
 let lo=0,hi=events.length;
 while(lo<hi){const mid=(lo+hi)>>1;if(events[mid].endMs<=segment.startMs)lo=mid+1;else hi=mid;}
 const matches=[];
 for(let i=lo;i<events.length&&events[i].startMs<segment.endMs;i++){
  const event=events[i];
  if(event.endMs<=segment.startMs)continue;
  const overlapMs=Math.max(0,Math.min(segment.endMs,event.endMs)-Math.max(segment.startMs,event.startMs));
  matches.push({id:event.id??null,eventType:event.eventType,medianF0Hz:event.medianF0Hz??null,
   overlapMs:Number(overlapMs.toFixed(2)),overlapRatio:Number((overlapMs/(segment.endMs-segment.startMs)).toFixed(4))});
 }
 return matches;
}
export function createDH55PhonemeVisemeTimeline(input){
 const cfg=validate(input),{phoneSegments,singingTimeline,visemeMap,durationMs,frameRate,sourceAudioSha256}=cfg;
 const phonemes=phoneSegments.map((segment,index)=>{
  const effectiveStatus=segment.status??(typeof segment.phone==="string"&&segment.phone.trim()?"resolved":"unresolved");
  const resolved=(effectiveStatus==="resolved"||effectiveStatus==="aligned")&&typeof segment.phone==="string";
  const viseme=resolved?visemeMap[segment.phone]??null:null;
  return {index,phone:resolved?segment.phone:null,status:resolved?"resolved":"unresolved",
   char:typeof segment.char==="string"?segment.char:null,
   pinyin:typeof segment.pinyin==="string"?segment.pinyin:null,
   tone:Number.isInteger(segment.tone)&&segment.tone>=1&&segment.tone<=5?segment.tone:null,
   tokenIndex:Number.isInteger(segment.tokenIndex)&&segment.tokenIndex>=0?segment.tokenIndex:null,
   mappingStatus:!resolved?"not_applicable":viseme?"mapped":"unmapped",
   viseme,startMs:segment.startMs,endMs:segment.endMs,durationMs:Number((segment.endMs-segment.startMs).toFixed(2)),
   meanScore:finite(segment.meanScore)?segment.meanScore:null,
   pitchEvents:findPitchEvents(segment,singingTimeline.events)};
 });
 const stepMs=1000/frameRate,frames=[];let phoneIndex=0,eventIndex=0;
 const frameCount=Math.ceil(durationMs*frameRate/1000);
 for(let frameIndex=0;frameIndex<frameCount;frameIndex++){
  const timeMs=frameIndex*stepMs;
  while(phoneIndex<phonemes.length&&phonemes[phoneIndex].endMs<=timeMs)phoneIndex++;
  while(eventIndex<singingTimeline.events.length&&singingTimeline.events[eventIndex].endMs<=timeMs)eventIndex++;
  const phone=phonemes[phoneIndex],activePhone=phone&&phone.startMs<=timeMs&&timeMs<phone.endMs?phone:null;
  const event=singingTimeline.events[eventIndex],activeEvent=event&&event.startMs<=timeMs&&timeMs<event.endMs?event:null;
  frames.push({frameIndex:frames.length,timeMs:Number(timeMs.toFixed(3)),
   phone:activePhone?.phone??null,phonemeStatus:activePhone?.status??"silence_or_unaligned",
   viseme:activePhone?.viseme??null,visemeStatus:activePhone?.mappingStatus??"not_applicable",
   pitchEventType:activeEvent?.eventType??null,medianF0Hz:activeEvent?.medianF0Hz??null});
 }
 return {schemaVersion:"1.0.0",method:"DH55_PHONE_VISEME_PITCH_TIMELINE_BRIDGE",
  sourceAudioSha256,durationMs,frameRate,frameDurationMs:Number(stepMs.toFixed(4)),
  phonemes,frames,frameCount:frames.length,
  summary:{resolvedPhones:phonemes.filter(x=>x.status==="resolved").length,
   unresolvedPhones:phonemes.filter(x=>x.status==="unresolved").length,
   mappedVisemes:phonemes.filter(x=>x.mappingStatus==="mapped").length,
   unmappedVisemes:phonemes.filter(x=>x.mappingStatus==="unmapped").length,
   framesWithViseme:frames.filter(x=>x.viseme!==null).length},
  alignmentStatus:"INHERITED_ALIGNMENT_REQUIRES_REVIEW",
  modelInference:false,automaticBoundaryCorrection:false,
  limitations:["Phone segments and their boundaries are supplied by the caller; DH-55 does not recognize or force-align lyrics.",
   "Viseme mapping is caller-supplied; no default phoneme-to-mouth mapping is fabricated.",
   "Pitch events are descriptive overlays and do not alter phoneme timing.",
   "No facial blendshape deformation, audio playback, real-time rendering or iPhone validation is performed."]};
}
