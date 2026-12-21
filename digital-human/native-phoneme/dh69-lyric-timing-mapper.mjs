/**
 * DH-69 maps a reviewed DH-68 Mandarin lyric compilation onto a DH-63
 * forced-alignment result. It does not invent or adjust frame boundaries.
 */
const SHA256=/^[a-f0-9]{64}$/i;
function assert(ok,code){if(!ok)throw new TypeError(code)}
function distance(a,b){const row=Array.from({length:b.length+1},(_,i)=>i);for(let i=1;i<=a.length;i++){let diag=row[0];row[0]=i;for(let j=1;j<=b.length;j++){const up=row[j];row[j]=Math.min(row[j]+1,row[j-1]+1,diag+(a[i-1]===b[j-1]?0:1));diag=up}}return row[b.length]}
export function mapDh69LyricTiming({compiledLyrics,alignment,sourceAudioSha256,recognizedPhoneCandidates=[]}={}){
 assert(compiledLyrics?.method==="DH68_DH38_LEXICON_TO_DH65_PHONE_SEQUENCE"&&compiledLyrics.complete===true,"DH68_COMPLETE_COMPILED_LYRICS_REQUIRED");
 assert(alignment?.method==="DH63_MONOTONIC_DURATION_CONSTRAINED_SINGING_ALIGNMENT"&&Array.isArray(alignment.phonemes),"DH63_ALIGNMENT_RESULT_REQUIRED");
 assert(SHA256.test(sourceAudioSha256||"")&&sourceAudioSha256.toLowerCase()===alignment.sourceAudioSha256?.toLowerCase(),"SOURCE_AUDIO_HASH_MISMATCH");
 assert(alignment.alignmentStatus==="candidate_requires_human_review","DH63_ALIGNMENT_NOT_CANDIDATE");
 const lyricTokens=compiledLyrics.tokens.filter(t=>t.kind==="resolved_hanzi");
 const expected=[];
 for(const token of lyricTokens){
  assert(Number.isInteger(token.characterIndex)&&Array.isArray(token.phones)&&token.phones.length>0,"DH68_TOKEN_SHAPE_INVALID");
  for(const symbol of token.phones)expected.push({symbol,syllableId:"char-"+token.characterIndex,text:token.source,characterIndex:token.characterIndex});
 }
 assert(expected.length===alignment.phonemes.length,"LYRIC_ALIGNMENT_PHONE_COUNT_MISMATCH");
 const mapped=[];
 for(let i=0;i<expected.length;i++){
  const want=expected[i],got=alignment.phonemes[i];
  assert(got?.symbol===want.symbol,"LYRIC_ALIGNMENT_PHONE_SEQUENCE_MISMATCH:"+i);
  assert(got.syllableId===null||got.syllableId===undefined||got.syllableId===want.syllableId,"LYRIC_ALIGNMENT_SYLLABLE_ID_MISMATCH:"+i);
  assert(Number.isFinite(got.startMs)&&Number.isFinite(got.endMs)&&got.startMs>=0&&got.endMs>got.startMs,"DH63_SEGMENT_TIME_INVALID:"+i);
  mapped.push({...got,characterIndex:want.characterIndex,character:want.text});
 }
 const byCharacter=new Map();
 for(const segment of mapped){
  let item=byCharacter.get(segment.characterIndex);
  if(!item){item={characterIndex:segment.characterIndex,character:segment.character,startMs:segment.startMs,endMs:segment.endMs,phonemes:[]};byCharacter.set(segment.characterIndex,item)}
  item.startMs=Math.min(item.startMs,segment.startMs);item.endMs=Math.max(item.endMs,segment.endMs);
  item.phonemes.push({symbol:segment.symbol,startMs:segment.startMs,endMs:segment.endMs,durationMs:segment.durationMs,meanFramePosterior:segment.meanFramePosterior});
 }
 const characters=[...byCharacter.values()].sort((a,b)=>a.characterIndex-b.characterIndex).map((x,i)=>({...x,index:i,durationMs:x.endMs-x.startMs,requiresHumanReview:true}));
 const recognized=recognizedPhoneCandidates.map((candidate,index)=>{
  const phones=candidate?.phones??candidate?.recognizedPhones;
  assert(Array.isArray(phones)&&phones.every(x=>typeof x==="string"),"RECOGNIZED_PHONE_CANDIDATE_INVALID:"+index);
  return{index,editDistance:distance(expected.map(x=>x.symbol),phones),candidatePhones:phones};
 }).sort((a,b)=>a.editDistance-b.editDistance);
 const punctuation=compiledLyrics.tokens.filter(t=>t.kind==="pause").map(t=>({text:t.source,timingStatus:"NOT_ALIGNED_BY_DH63"}));
 return Object.freeze({
  schemaVersion:"1.0.0",method:"DH69_DH68_LYRIC_TO_DH63_TIMING_MAP",
  sourceAudioSha256:alignment.sourceAudioSha256,durationMs:alignment.durationMs,
  characters,phonemes:mapped,punctuation,recognizedPhoneComparisons:recognized,
  coverage:{lyricCharacterCount:lyricTokens.length,alignedCharacterCount:characters.length,phonemeCount:mapped.length,complete:characters.length===lyricTokens.length},
  status:"CANDIDATE_REQUIRES_HUMAN_REVIEW",sourceAlignmentMutated:false,
  limitations:[
   "DH-69 only maps an existing DH-63 forced alignment; it does not create or improve acoustic boundaries.",
   "DH-63 currently assigns every frame to the supplied phone sequence and has no optional-silence or transcript-mismatch recovery.",
   "Punctuation and pauses are not assigned audio intervals in this version.",
   "Per-character timing is the envelope of its mapped phoneme intervals; it is not a word-level semantic boundary.",
   "Recognized-phone edit distance is a mismatch diagnostic, not a calibrated confidence score."
  ]
 });
}
