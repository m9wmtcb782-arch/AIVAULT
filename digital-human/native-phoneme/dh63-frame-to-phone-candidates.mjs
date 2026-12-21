/**
 * DH-63 — Conservative frame-level DH-52 phone predictions to reviewable segment candidates.
 * This module never marks machine predictions as aligned or approved.
 */
const SHA256=/^[a-f0-9]{64}$/i;
const MAX_FRAMES=3000;
const MAX_DURATION_MS=20_000;
const finite=Number.isFinite;

function fail(code,detail=""){
 const error=new TypeError(detail?code+":"+detail:code);
 error.code=code;
 throw error;
}
function rangeFail(code){
 const error=new RangeError(code);
 error.code=code;
 throw error;
}
function round(value){return Number(value.toFixed(3));}
function median(values){
 const sorted=[...values].sort((a,b)=>a-b);
 if(!sorted.length)return 0;
 const mid=Math.floor(sorted.length/2);
 return sorted.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2;
}
function validateInference(inference){
 if(!inference||inference.schema!=="aivault.dh52.audio-file-inference.v1")
  fail("DH63_DH52_INFERENCE_REQUIRED");
 if(typeof inference.sourceAudioSha256!=="string"||!SHA256.test(inference.sourceAudioSha256))
  fail("DH63_SOURCE_AUDIO_SHA256_INVALID");
 if(!finite(inference.durationMs)||inference.durationMs<=0||inference.durationMs>MAX_DURATION_MS)
  fail("DH63_DURATION_INVALID");
 if(!Array.isArray(inference.frames)||!inference.frames.length||inference.frames.length>MAX_FRAMES||
  inference.frameCount!==inference.frames.length)fail("DH63_FRAME_COUNT_INVALID");
 const frames=[];
 let previous=-Infinity;
 for(let index=0;index<inference.frames.length;index++){
  const frame=inference.frames[index];
  if(!frame||frame.index!==index||!finite(frame.timestampMs)||frame.timestampMs<0||
   frame.timestampMs>=inference.durationMs||frame.timestampMs<=previous)
   fail("DH63_FRAME_TIMESTAMP_INVALID",String(index));
  if(!finite(frame.confidence)||frame.confidence<0||frame.confidence>1)
   fail("DH63_FRAME_CONFIDENCE_INVALID",String(index));
  if(!["predicted","unresolved"].includes(frame.status))
   fail("DH63_FRAME_STATUS_INVALID",String(index));
  if(frame.status==="predicted"&&
   (typeof frame.phone!=="string"||!frame.phone.trim()||!Number.isInteger(frame.tone)||frame.tone<1||frame.tone>5))
   fail("DH63_PREDICTED_FRAME_LABEL_INVALID",String(index));
  if(frame.status==="unresolved"&&frame.phone!==null)
   fail("DH63_UNRESOLVED_FRAME_MUST_ABSTAIN",String(index));
  const candidate=frame.candidate;
  if(candidate!==null&&candidate!==undefined&&typeof candidate!=="object")fail("DH63_CANDIDATE_INVALID",String(index));
  if(candidate?.tone!==null&&candidate?.tone!==undefined&&
   (!Number.isInteger(candidate.tone)||candidate.tone<1||candidate.tone>5))
   fail("DH63_CANDIDATE_TONE_INVALID",String(index));
  const candidatePhone=typeof candidate?.phone==="string"&&candidate.phone.trim()
   ?candidate.phone.trim()
   :typeof frame.phone==="string"&&frame.phone.trim()?frame.phone.trim():null;
  if(candidatePhone!==null&&candidatePhone.length>64)fail("DH63_CANDIDATE_PHONE_INVALID",String(index));
  const candidateTone=Number.isInteger(candidate?.tone)&&candidate.tone>=1&&candidate.tone<=5
   ?candidate.tone:Number.isInteger(frame.tone)&&frame.tone>=1&&frame.tone<=5?frame.tone:null;
  frames.push({index,timestampMs:frame.timestampMs,confidence:frame.confidence,status:frame.status,
   candidatePhone,candidateTone});
  previous=frame.timestampMs;
 }
 if(inference.unresolvedFrames!==undefined){
  const actual=frames.filter(frame=>frame.status==="unresolved").length;
  if(!Number.isInteger(inference.unresolvedFrames)||inference.unresolvedFrames!==actual)
   fail("DH63_UNRESOLVED_FRAME_COUNT_INVALID");
 }
 return frames;
}

/**
 * Group DH-52 frame predictions into candidate time segments.
 * Returned items have candidatePhone/candidateTone only; they intentionally do not
 * expose phone/tone or status=aligned, so they cannot be mistaken for reviewed DH-55 input.
 */
export function createDH63PhoneSegmentCandidates(inference,options={}){
 if(!options||typeof options!=="object"||Array.isArray(options))throw new TypeError("DH63_OPTIONS_INVALID");
 const minConfidence=options.minConfidence??0.65;
 const minSegmentFrames=options.minSegmentFrames??2;
 const maxFrameGapMs=options.maxFrameGapMs??25;
 if(!finite(minConfidence)||minConfidence<0||minConfidence>1)rangeFail("DH63_MIN_CONFIDENCE_INVALID");
 if(!Number.isInteger(minSegmentFrames)||minSegmentFrames<1||minSegmentFrames>MAX_FRAMES)
  rangeFail("DH63_MIN_SEGMENT_FRAMES_INVALID");
 if(!finite(maxFrameGapMs)||maxFrameGapMs<0||maxFrameGapMs>500)
  rangeFail("DH63_MAX_FRAME_GAP_INVALID");
 const frames=validateInference(inference);
 const times=frames.map(frame=>frame.timestampMs);
 const frameStepMs=round(median(times.slice(1).map((time,index)=>time-times[index]))||
  inference.durationMs/frames.length);
 const boundaries=new Array(frames.length+1);
 boundaries[0]=0;
 for(let i=1;i<frames.length;i++)boundaries[i]=Math.min(inference.durationMs,(times[i-1]+times[i])/2);
 boundaries[frames.length]=inference.durationMs;
 const groups=[];
 let current=null;
 for(let i=0;i<frames.length;i++){
  const frame=frames[i];
  const key=frame.candidatePhone===null?"<unknown>":JSON.stringify([frame.candidatePhone,frame.candidateTone]);
  const gap=i===0?0:times[i]-times[i-1];
  if(!current||current.key!==key||gap>maxFrameGapMs){
   current={key,candidatePhone:frame.candidatePhone,candidateTone:frame.candidateTone,
    startIndex:i,endIndex:i,confidences:[],predictedFrameCount:0,unresolvedFrameCount:0};
   groups.push(current);
  }
  current.endIndex=i;
  current.confidences.push(frame.confidence);
  if(frame.status==="predicted")current.predictedFrameCount++;
  else current.unresolvedFrameCount++;
 }
 const segments=groups.map((group,index)=>{
  const values=group.confidences;
  const meanConfidence=values.reduce((sum,value)=>sum+value,0)/values.length;
  const minFrameConfidence=Math.min(...values),maxFrameConfidence=Math.max(...values);
  let reviewState;
  if(group.candidatePhone===null)reviewState="unknown_candidate";
  else if(values.length<minSegmentFrames)reviewState="short_run";
  else if(group.predictedFrameCount===0)reviewState="model_abstained";
  else if(minFrameConfidence<minConfidence||group.unresolvedFrameCount>0)reviewState="low_confidence_candidate";
  else reviewState="high_confidence_candidate";
  return {
   id:"dh63-candidate-"+String(index+1).padStart(4,"0"),
   startMs:round(boundaries[group.startIndex]),
   endMs:round(boundaries[group.endIndex+1]),
   candidatePhone:group.candidatePhone,
   candidateTone:group.candidateTone,
   meanConfidence:Number(meanConfidence.toFixed(6)),
   minConfidence:Number(minFrameConfidence.toFixed(6)),
   maxConfidence:Number(maxFrameConfidence.toFixed(6)),
   frameCount:values.length,
   firstFrameIndex:group.startIndex,
   lastFrameIndex:group.endIndex,
   predictedFrameCount:group.predictedFrameCount,
   unresolvedFrameCount:group.unresolvedFrameCount,
   reviewState,
   status:"candidate",
   reviewRequired:true
  };
 });
 const highConfidenceCandidates=segments.filter(segment=>segment.reviewState==="high_confidence_candidate").length;
 const lowConfidenceCandidates=segments.filter(segment=>segment.reviewState==="low_confidence_candidate"||
  segment.reviewState==="short_run"||segment.reviewState==="model_abstained").length;
 const unknownCandidates=segments.filter(segment=>segment.reviewState==="unknown_candidate").length;
 return {
  schema:"aivault.dh63.phone-segment-candidates.v1",
  engine:"AIVAULT_DH63_FRAME_RUN_CANDIDATE_SEGMENTER",
  sourceAudioSha256:inference.sourceAudioSha256.toLowerCase(),
  durationMs:inference.durationMs,
  frameCount:frames.length,
  frameStepMs,
  minConfidence,
  minSegmentFrames,
  maxFrameGapMs,
  segments,
  summary:{
   candidateSegmentCount:segments.length,
   highConfidenceCandidates,
   lowConfidenceCandidates,
   unknownCandidates,
   predictedFrames:frames.filter(frame=>frame.status==="predicted").length,
   unresolvedFrames:frames.filter(frame=>frame.status==="unresolved").length,
   meanFrameConfidence:Number((frames.reduce((sum,frame)=>sum+frame.confidence,0)/frames.length).toFixed(6))
  },
  modelInference:true,
  automaticAlignment:false,
  autoAligned:false,
  transcriptGenerated:false,
  humanReviewRequired:true,
  uploaded:false,
  persisted:false,
  warnings:[
   "DH-63 groups frame-level DH-52 predictions; boundaries are estimated from adjacent frame centers.",
   "Every segment remains a candidate and requires human review; no segment is marked aligned or approved.",
   "This is not CTC decoding, transcript decoding, forced alignment, or automatic lyric transcription.",
   "Singing, accompaniment, vibrato, melisma, Mandarin tone accuracy, and iPhone Safari remain REQUIRES TEST."
  ]
 };
}
