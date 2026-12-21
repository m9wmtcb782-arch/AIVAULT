/**
 * DH-60 adapts DH-40 human-reviewed annotation exports to DH-55 phone segments.
 * This is a playback/alignment bridge, not a training-rights validator or ASR model.
 */
const finite=Number.isFinite;
const HASH=/^[a-f0-9]{64}$/i;
const MAX_UNITS=50000;
export function adaptDH40AnnotationToDH55Segments({annotationDocument,expectedAudioSha256,expectedDurationMs}){
 const doc=annotationDocument;
 if(!doc||doc.schemaVersion!=="1.0.0"||!doc.audio||!doc.annotation||
  !Array.isArray(doc.annotation.units)||!doc.annotation.units.length||doc.annotation.units.length>MAX_UNITS)
  throw new TypeError("DH60_DH40_DOCUMENT_INVALID");
 if(typeof doc.audio.sha256!=="string"||!HASH.test(doc.audio.sha256)||
  typeof expectedAudioSha256!=="string"||!HASH.test(expectedAudioSha256))
  throw new TypeError("DH60_AUDIO_HASH_REQUIRED");
 if(doc.audio.sha256.toLowerCase()!==expectedAudioSha256.toLowerCase())
  throw new Error("DH60_AUDIO_HASH_MISMATCH");
 if(!finite(doc.audio.durationMs)||!finite(expectedDurationMs)||expectedDurationMs<=0||
  Math.abs(doc.audio.durationMs-expectedDurationMs)>1)
  throw new RangeError("DH60_AUDIO_DURATION_MISMATCH");
 let previousStart=-Infinity,previousEnd=0;
 const phoneSegments=doc.annotation.units.map((unit,index)=>{
  if(!unit||unit.kind!=="phoneme"||!finite(unit.startMs)||!finite(unit.endMs)||
   unit.startMs<0||unit.endMs<=unit.startMs||unit.endMs>expectedDurationMs||
   unit.startMs<previousStart||unit.startMs<previousEnd-0.001)
   throw new RangeError("DH60_ANNOTATION_UNIT_RANGE_INVALID_"+index);
  if(unit.confidence!==null&&unit.confidence!==undefined&&
   (!finite(unit.confidence)||unit.confidence<0||unit.confidence>1))
   throw new RangeError("DH60_ANNOTATION_CONFIDENCE_INVALID_"+index);
  if(unit.tone!==null&&unit.tone!==undefined&&
   (!Number.isInteger(unit.tone)||unit.tone<1||unit.tone>5))
   throw new RangeError("DH60_ANNOTATION_TONE_INVALID_"+index);
  const phone=typeof unit.phone==="string"?unit.phone.trim():"";
  const text=typeof unit.text==="string"?unit.text.trim():"";
  previousStart=unit.startMs;previousEnd=unit.endMs;
  return {startMs:unit.startMs,endMs:unit.endMs,phone:phone||null,
   status:phone?"resolved":"unresolved",char:text||null,
   tone:Number.isInteger(unit.tone)&&unit.tone>=1&&unit.tone<=5?unit.tone:null,
   meanScore:finite(unit.confidence)?unit.confidence:null};
 });
 return {schemaVersion:"1.0.0",method:"DH60_DH40_HUMAN_ANNOTATION_ADAPTER",
  sourceAudioSha256:doc.audio.sha256.toLowerCase(),durationMs:doc.audio.durationMs,
  phoneSegments,annotationStatus:doc.annotation.status??"unknown",
  rightsStatus:{basis:doc.rights?.basis??"NOT_DECLARED",consentConfirmed:doc.rights?.consentConfirmed===true},
  warnings:["Segments are human annotations from DH-40; this adapter performs no ASR or automatic alignment.",
   "Audio hash and duration must match the selected local audio file.",
   "DH-40 rights/consent fields are declarations only; they do not prove legal rights.",
   "Output is for local playback validation, not automatically approved training data."]};
}
