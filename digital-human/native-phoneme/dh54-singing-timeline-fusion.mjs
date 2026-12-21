/**
 * DH-54 singing timeline fusion.
 * Joins timestamped phone segments, DH-51 prosody review, optional externally
 * supplied note events, and optional DH-50 CTC sequence candidates.
 * It does not infer notes or force-align CTC tokens to timestamps.
 */
import {analyzeSingingTimeline} from "./dh51-singing-dynamics.mjs";
import {decodeCtcPrefixBeamSearch} from "./dh50-ctc-prefix-beam-search.mjs";
function validateFeatures(features){
 if(!features||!Array.isArray(features.frames)||!Number.isFinite(features.durationMs)||features.durationMs<=0)
  throw new TypeError("DH54_FEATURES_REQUIRED");
}
function validatePhones(segments,durationMs){
 if(!Array.isArray(segments))throw new TypeError("DH54_PHONE_SEGMENTS_REQUIRED");
 let previous=0;
 for(const s of segments){
  if(!s||!Number.isFinite(s.startMs)||!Number.isFinite(s.endMs)||s.startMs<0||
   s.endMs<=s.startMs||s.endMs>durationMs||s.startMs<previous)
   throw new RangeError("DH54_PHONE_SEGMENT_INVALID");
  if(s.status!=="unresolved"&&(typeof s.phone!=="string"||!s.phone.trim()))
   throw new TypeError("DH54_PHONE_LABEL_INVALID");
  previous=s.startMs;
 }
}
function validateNotes(notes,durationMs){
 if(notes===undefined)return [];
 if(!Array.isArray(notes))throw new TypeError("DH54_NOTE_EVENTS_ARRAY_REQUIRED");
 let previous=0;
 return notes.map((n,index)=>{
  if(!n||!Number.isFinite(n.startMs)||!Number.isFinite(n.endMs)||n.startMs<0||
   n.endMs<=n.startMs||n.endMs>durationMs||n.startMs<previous||
   (n.midi!==null&&n.midi!==undefined&&(!Number.isInteger(n.midi)||n.midi<0||n.midi>127)))
   throw new RangeError("DH54_NOTE_EVENT_INVALID");
  previous=n.startMs;
  return {id:n.id??"note-"+index,startMs:n.startMs,endMs:n.endMs,
   midi:n.midi??null,source:n.source??"EXTERNAL_NOTE_EVENT"};
 });
}
function overlap(a,b){return Math.max(0,Math.min(a.endMs,b.endMs)-Math.max(a.startMs,b.startMs));}
export function createDH54SingingTimeline(input,options={}){
 const {features,phoneSegments}=input??{};
 validateFeatures(features);validatePhones(phoneSegments,features.durationMs);
 const noteEvents=validateNotes(input.noteEvents,features.durationMs);
 const prosody=analyzeSingingTimeline(features,phoneSegments,options.prosody??{});
 const phones=phoneSegments.map((segment,index)=>{
  const dynamics=prosody.dynamics[index],boundary=prosody.boundaries[index];
  const linkedNotes=noteEvents.map(note=>({note,overlapMs:overlap(segment,note)}))
   .filter(x=>x.overlapMs>0).map(x=>({...x.note,overlapMs:Number(x.overlapMs.toFixed(2))}));
  return {index,phone:segment.phone??null,status:segment.status??"resolved",
   startMs:segment.startMs,endMs:segment.endMs,durationMs:Number((segment.endMs-segment.startMs).toFixed(2)),
   confidence:segment.meanScore??segment.confidence??null,
   prosody:{pitch:dynamics.pitch,sustain:dynamics.sustain,vibrato:dynamics.vibrato},
   boundaryReview:boundary,noteEvents:linkedNotes};
 });
 let ctcCandidates=null;
 if(input.ctcLogits!==undefined){
  ctcCandidates=decodeCtcPrefixBeamSearch(input.ctcLogits,{
   blankIndex:options.blankIndex??0,beamWidth:options.beamWidth??10,
   topK:options.topK??5,labels:options.ctcLabels
  }).map(candidate=>({...candidate,timestampAlignment:null,
   status:"SEQUENCE_CANDIDATE_NOT_TIME_ALIGNED"}));
 }
 return {
  schemaVersion:"1.0.0",method:"DH54_PHONE_PROSODY_NOTE_TIMELINE_FUSION",
  durationMs:features.durationMs,phoneCount:phones.length,noteEventCount:noteEvents.length,
  phones,ctcCandidates,
  summary:{
   sustainedPhoneCandidates:phones.filter(p=>p.prosody.sustain.candidate).length,
   vibratoPhoneCandidates:phones.filter(p=>p.prosody.vibrato.status==="VIBRATO_CANDIDATE").length,
   phonesWithExternalNoteEvents:phones.filter(p=>p.noteEvents.length).length,
   unresolvedPhones:phones.filter(p=>p.status==="unresolved").length,
   boundariesAwaitingReview:phones.filter(p=>p.boundaryReview.status==="REVIEW_REQUIRED").length
  },
  modelInference:false,notesInferred:false,ctcForcedAlignment:false,
  acceptedAutomatically:false,requiresHumanReview:true,
  limitations:[
   "DH-51 pitch and vibrato analysis inherits DH-42 autocorrelation errors and accompaniment tracking.",
   "Optional note events are caller-supplied; this module does not transcribe melody or MIDI.",
   "DH-50 CTC candidates are sequence hypotheses only and are not aligned to timeline timestamps.",
   "Phone boundary proposals remain review-only; sustained vowels may have no clear boundary."
  ]
 };
}
