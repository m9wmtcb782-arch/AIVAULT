/**
 * DH-51 — CPU digital-human performance timeline compiler.
 * Compiles DH-50 phone/viseme cues into a deterministic mouth-event track.
 * This is animation scheduling data, not a renderer or morph-target implementation.
 */
const finite=Number.isFinite;
const SHA256=/^[a-f0-9]{64}$/i;
const round=(n,p=3)=>Math.round(n*10**p)/10**p;

function validate(alignment,options){
 if(!alignment||alignment.schema!=="aivault.dh50.rhythm-alignment.v1"||
    !Array.isArray(alignment.syllables))throw new TypeError("DH51_DH50_ALIGNMENT_REQUIRED");
 if(!finite(options.blendInMs)||options.blendInMs<0||options.blendInMs>250||
    !finite(options.blendOutMs)||options.blendOutMs<0||options.blendOutMs>250)
  throw new RangeError("DH51_BLEND_DURATION_INVALID");
 if(options.sourceAudioSha256!=null&&!SHA256.test(options.sourceAudioSha256))
  throw new TypeError("DH51_SOURCE_AUDIO_SHA256_INVALID");
 let previousSyllableStart=-Infinity,previousPhoneEnd=-Infinity;
 for(const [i,s] of alignment.syllables.entries()){
  if(!finite(s.acousticStartMs)||!finite(s.acousticEndMs)||
     s.acousticStartMs<0||s.acousticEndMs<=s.acousticStartMs||
     s.acousticStartMs<previousSyllableStart||!Array.isArray(s.phoneEvents))
   throw new RangeError("DH51_SYLLABLE_TIMELINE_INVALID_"+i);
  previousSyllableStart=s.acousticStartMs;
  for(const [j,p] of s.phoneEvents.entries()){
   if(!finite(p.startMs)||!finite(p.endMs)||p.startMs<s.acousticStartMs||
      p.endMs<=p.startMs||p.endMs>s.acousticEndMs||p.startMs<previousPhoneEnd||
      typeof p.viseme!=="string"||!p.viseme)
    throw new RangeError("DH51_PHONE_EVENT_INVALID_"+i+"_"+j);
   previousPhoneEnd=p.endMs;
  }
 }
}

export function compileDH51PerformanceTimeline(alignment,options={}){
 const config={
  blendInMs:options.blendInMs??25,
  blendOutMs:options.blendOutMs??35,
  sourceAudioSha256:options.sourceAudioSha256??alignment?.sourceAudioSha256??null
 };
 validate(alignment,config);
 const events=[];
 let cueIndex=0,reviewCount=0,unmappedCount=0;
 for(const syllable of alignment.syllables){
  const syllableReview=syllable.status==="REQUIRES_REVIEW"||
    syllable.beatMatch==="REQUIRES_REVIEW";
  if(syllableReview)reviewCount++;
  for(const phone of syllable.phoneEvents){
   const mapped=phone.viseme!=="UNMAPPED"&&phone.visemeStatus==="MAPPED";
   if(!mapped)unmappedCount++;
   const duration=phone.endMs-phone.startMs;
   const blendIn=Math.min(config.blendInMs,duration/2);
   const blendOut=Math.min(config.blendOutMs,duration/2);
   events.push({
    cueIndex:cueIndex++,track:"face.mouth.viseme",
    kind:"VISEME_CUE",viseme:phone.viseme,
    phone:phone.phone,expectedPhone:phone.expectedPhone,
    startMs:round(phone.startMs),endMs:round(phone.endMs),
    durationMs:round(duration),
    blendInMs:round(blendIn),blendOutMs:round(blendOut),
    source:"DH50_PHONE_ALIGNMENT",
    status:!mapped||syllableReview?"REQUIRES_REVIEW":"READY"
   });
  }
 }
 events.sort((a,b)=>a.startMs-b.startMs||a.endMs-b.endMs||a.cueIndex-b.cueIndex);
 const readyCount=events.filter(e=>e.status==="READY").length;
 return {
  schema:"aivault.dh51.performance-timeline.v1",
  engine:"AIVAULT_DH51_CPU_PERFORMANCE_COMPILER",
  durationMs:round(Math.max(0,...events.map(e=>e.endMs))),
  sourceAudioSha256:config.sourceAudioSha256,
  tracks:[{
   trackId:"face.mouth.viseme",property:"viseme",
   interpolation:"STEP_WITH_BLEND_ENVELOPES",
   events
  }],
  eventCount:events.length,readyCount,reviewCount,unmappedCount,
  status:reviewCount||unmappedCount?"REQUIRES_REVIEW":"COMPILED",
  synchronizationPolicy:"SOURCE_AUDIO_TIMESTAMPS_PRESERVED",
  rendererStatus:"NOT_CONNECTED",
  limitations:[
   "Emits a renderer-neutral event schedule; does not modify GLB morph targets or bones.",
   "Viseme labels require a downstream renderer mapping.",
   "No audio playback, real-time clock, or browser/iPhone rendering is implemented here."
  ]
 };
}
