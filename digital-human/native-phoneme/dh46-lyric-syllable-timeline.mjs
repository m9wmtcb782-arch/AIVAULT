/**
 * DH-46 human-reviewed lyric/syllable timeline builder.
 * Beat/onset events are contextual hints only; they never move or invent phoneme boundaries.
 * This is not ASR, singing recognition, or forced alignment.
 */
const finite=Number.isFinite;
const SHA256=/^[a-f0-9]{64}$/i;
function nearest(items,timeMs,toleranceMs,field="timeMs"){
 let best=null;
 for(const item of items){const t=item?.[field];if(!finite(t))continue;const distanceMs=Math.abs(t-timeMs);if(distanceMs<=toleranceMs&&(!best||distanceMs<best.distanceMs))best={timeMs:t,distanceMs:Number(distanceMs.toFixed(2)),confidence:item.confidence??null}}
 return best;
}
function validateInput(input){
 if(!input||typeof input!=="object")throw new TypeError("LYRIC_TIMELINE_INPUT_REQUIRED");
 const {durationMs,syllables}=input;
 if(!finite(durationMs)||durationMs<=0||durationMs>600000)throw new RangeError("DURATION_MS_INVALID");
 if(!Array.isArray(syllables)||syllables.length<1||syllables.length>5000)throw new TypeError("SYLLABLES_ARRAY_INVALID");
 if(input.sourceAudioSha256!=null&&!SHA256.test(input.sourceAudioSha256))throw new TypeError("SOURCE_AUDIO_SHA256_INVALID");
 const toleranceMs=input.hintToleranceMs??120;
 if(!finite(toleranceMs)||toleranceMs<0||toleranceMs>1000)throw new RangeError("HINT_TOLERANCE_INVALID");
 const ids=new Set();
 const normalized=syllables.map((s,index)=>{
  if(!s||typeof s!=="object")throw new TypeError("SYLLABLE_OBJECT_REQUIRED:"+index);
  if(typeof s.id!=="string"||!s.id.trim()||ids.has(s.id))throw new TypeError("SYLLABLE_ID_INVALID:"+index);
  ids.add(s.id);
  if(typeof s.text!=="string"||Array.from(s.text.trim()).length!==1)throw new TypeError("ONE_GRAPHEME_REQUIRED:"+index);
  if(typeof s.pinyin!=="string"||!s.pinyin.trim())throw new TypeError("PINYIN_REQUIRED:"+index);if(!/^[a-zvê]+$/iu.test(s.pinyin.trim()))throw new TypeError("PINYIN_FORMAT_INVALID:"+index);
  if(!Number.isInteger(s.tone)||s.tone<1||s.tone>5)throw new RangeError("TONE_INVALID:"+index);
  if(!finite(s.startMs)||!finite(s.endMs)||s.startMs<0||s.endMs<=s.startMs||s.endMs>durationMs)throw new RangeError("SYLLABLE_INTERVAL_INVALID:"+index);
  if(!Array.isArray(s.phones)||s.phones.length<1||s.phones.length>16)throw new TypeError("PHONES_REQUIRED:"+index);
  let lastStart=-Infinity,lastEnd=-Infinity;
  const phones=s.phones.map((p,phoneIndex)=>{
   if(!p||typeof p.symbol!=="string"||!p.symbol.trim())throw new TypeError("PHONE_SYMBOL_REQUIRED:"+index+":"+phoneIndex);
   if(!finite(p.startMs)||!finite(p.endMs)||p.startMs<s.startMs||p.endMs> s.endMs||p.endMs<=p.startMs)throw new RangeError("PHONE_INTERVAL_INVALID:"+index+":"+phoneIndex);
   if(p.startMs<lastStart||p.startMs<lastEnd)throw new RangeError("PHONE_ORDER_OR_OVERLAP_INVALID:"+index+":"+phoneIndex);
   if(p.confidence!=null&&(!finite(p.confidence)||p.confidence<0||p.confidence>1))throw new RangeError("PHONE_CONFIDENCE_INVALID:"+index+":"+phoneIndex);
   lastStart=p.startMs;lastEnd=p.endMs;
   return {symbol:p.symbol.trim(),startMs:p.startMs,endMs:p.endMs,confidence:p.confidence??null};
  });
  return {id:s.id,text:s.text.trim(),pinyin:s.pinyin.trim(),tone:s.tone,startMs:s.startMs,endMs:s.endMs,reviewed:s.reviewed===true,phones};
 });
 return {durationMs,syllables:normalized,toleranceMs,sourceAudioSha256:input.sourceAudioSha256??null,beatTimeline:input.beatTimeline??null};
}
export function buildLyricSyllableTimeline(input){
 const data=validateInput(input);
 const beats=Array.isArray(data.beatTimeline?.beats)?data.beatTimeline.beats:[];
 const onsets=Array.isArray(data.beatTimeline?.onsets)?data.beatTimeline.onsets:[];
 const syllables=data.syllables.map(s=>{
  const beatHint=nearest(beats,s.startMs,data.toleranceMs);
  const onsetHint=nearest(onsets,s.startMs,data.toleranceMs);
  return {...s,beatHint,onsetHint};
 });
 const phones=syllables.flatMap(s=>s.phones.map(p=>({symbol:p.symbol,start:p.startMs/1000,end:p.endMs/1000,confidence:p.confidence,syllableId:s.id,text:s.text,pinyin:s.pinyin,tone:s.tone}))).sort((a,b)=>a.start-b.start||a.end-b.end);
 return Object.freeze({
  schemaVersion:"1.0.0",
  method:"DH46_HUMAN_REVIEWED_LYRIC_PHONE_TIMELINE",
  durationMs:data.durationMs,
  sourceAudioSha256:data.sourceAudioSha256,
  syllables,
  phonemeTimeline:{durationSeconds:data.durationMs/1000,sourceAudioSha256:data.sourceAudioSha256,phonemes:phones},
  summary:{syllableCount:syllables.length,phonemeCount:phones.length,reviewedSyllables:syllables.filter(s=>s.reviewed).length,needsReview:syllables.some(s=>!s.reviewed)},
  alignmentStatus:syllables.every(s=>s.reviewed)?"human_reviewed":"draft_needs_review",
  modelInference:false,
  automaticBoundaryInference:false,
  beatHintsAreAdvisory:true,
  limitations:["Syllable and phoneme boundaries must be supplied by a human or an independently validated aligner.","Beat and onset hints never alter boundaries and are not phoneme alignment.","No ASR, singing recognition, G2P inference, forced alignment, or trained model is performed."]
 });
}
