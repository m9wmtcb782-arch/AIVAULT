/**
 * DH-68 Mandarin lyric-to-phone compiler and candidate transcript matcher.
 * Pronunciation resolution is injected from the AIVAULT-owned DH-38 lexicon.
 * No dictionary entries are fabricated and no unresolved character is guessed.
 */
const HAN=/\p{Script=Han}/u;
const PUNCT=/[，。！？；：、,.!?;:]/u;
function assert(ok,code){if(!ok)throw new TypeError(code)}
function editDistance(a,b){
 const prev=Array.from({length:b.length+1},(_,i)=>i);
 for(let i=1;i<=a.length;i++){
  let diagonal=prev[0];prev[0]=i;
  for(let j=1;j<=b.length;j++){
   const above=prev[j],cost=a[i-1]===b[j-1]?0:1;
   prev[j]=Math.min(prev[j]+1,prev[j-1]+1,diagonal+cost);diagonal=above;
  }
 }
 return prev[b.length];
}
export function compileDh68MandarinLyrics({text,resolver,phoneMap,modelPhoneInventory,contextByCharacter={},includeTone=false}={}){
 assert(typeof text==="string"&&text.trim(),"LYRIC_TEXT_REQUIRED");
 assert(resolver&&typeof resolver.resolve==="function","DH38_LEXICON_RESOLVER_REQUIRED");
 assert(phoneMap&&typeof phoneMap==="object"&&!Array.isArray(phoneMap),"EXPLICIT_PHONE_MAP_REQUIRED");
 assert(Array.isArray(modelPhoneInventory)&&modelPhoneInventory.length>=2,"MODEL_PHONE_INVENTORY_REQUIRED");
 const inventory=new Set(modelPhoneInventory),tokens=[],targetPhones=[],unresolved=[];
 let characterIndex=0;
 for(const char of Array.from(text)){
  if(/\s/u.test(char))continue;
  if(PUNCT.test(char)){tokens.push({source:char,kind:"pause",pause:"short"});continue}
  if(!HAN.test(char)){unresolved.push({source:char,index:characterIndex,reason:"NON_HAN_CHARACTER_REQUIRES_EXPLICIT_TOKEN_MAPPING"});characterIndex++;continue}
  const contexts=contextByCharacter[characterIndex]??[];
  assert(Array.isArray(contexts)&&contexts.every(x=>typeof x==="string"),"CHARACTER_CONTEXT_TAGS_INVALID");
  const resolved=resolver.resolve(char,contexts);
  if(resolved?.status!=="resolved"||!resolved.parsed?.ok){
   unresolved.push({source:char,index:characterIndex,status:resolved?.status??"invalid_resolver_result",details:resolved});characterIndex++;continue;
  }
  const parsed=resolved.parsed,syllablePhones=[];
  for(const unit of parsed.phonemes){
   const mapped=phoneMap[unit];
   if(typeof mapped!=="string"||!inventory.has(mapped)){unresolved.push({source:char,index:characterIndex,status:"phone_mapping_missing",unit});break}
   syllablePhones.push(mapped);
  }
  if(includeTone){
   const toneLabel=phoneMap["T"+parsed.tone];
   if(typeof toneLabel!=="string"||!inventory.has(toneLabel))unresolved.push({source:char,index:characterIndex,status:"tone_mapping_missing",unit:"T"+parsed.tone});
   else syllablePhones.push(toneLabel);
  }
  if(!unresolved.some(x=>x.index===characterIndex)){
   targetPhones.push(...syllablePhones);
   tokens.push({source:char,kind:"resolved_hanzi",pinyin:resolved.pinyin,phones:syllablePhones,sourceProvenance:resolved.source??null,characterIndex});
  }
  characterIndex++;
 }
 return Object.freeze({
  schemaVersion:"1.0.0",method:"DH68_DH38_LEXICON_TO_DH65_PHONE_SEQUENCE",
  sourceText:text,tokens,targetPhones,unresolved,
  complete:unresolved.length===0&&targetPhones.length>0,
  trainingTargetEligible:unresolved.length===0&&targetPhones.length>0,
  modelInference:false,
  limitations:["This compiles supplied lyrics; it does not independently transcribe audio into Hanzi.","Every character requires a reviewed DH-38 lexicon reading and an explicit mapping to the DH-65 phone inventory.","Polyphonic characters without supplied context remain unresolved.","Tone tokens are included only when includeTone is true and the caller supplies explicit tone mappings."]
 });
}
export function rankDh68LyricCandidates({recognizedCandidates,lyricCandidates,resolver,phoneMap,modelPhoneInventory,contextByCandidate={},includeTone=false}={}){
 assert(Array.isArray(recognizedCandidates)&&recognizedCandidates.length>0,"RECOGNIZED_PHONE_CANDIDATES_REQUIRED");
 assert(Array.isArray(lyricCandidates)&&lyricCandidates.length>0&&lyricCandidates.length<=500,"LYRIC_CANDIDATE_LIST_INVALID");
 const recognized=recognizedCandidates.map((candidate,index)=>{
  const phones=candidate?.phones??candidate?.recognizedPhones;
  assert(Array.isArray(phones)&&phones.every(x=>typeof x==="string"&&x.trim()),"RECOGNIZED_PHONE_SEQUENCE_INVALID:"+index);
  return{phones,acousticLogProbability:Number.isFinite(candidate.acousticLogProbability)?candidate.acousticLogProbability:-Infinity,index};
 });
 const results=lyricCandidates.map((candidate,index)=>{
  assert(typeof candidate==="string"&&candidate.trim(),"LYRIC_CANDIDATE_INVALID:"+index);
  const compiled=compileDh68MandarinLyrics({text:candidate,resolver,phoneMap,modelPhoneInventory,contextByCharacter:contextByCandidate[index]??{},includeTone});
  if(!compiled.complete)return{candidate,index,status:"unresolved",unresolved:compiled.unresolved};
  const comparisons=recognized.map(rec=>{
   const distance=editDistance(compiled.targetPhones,rec.phones),denominator=Math.max(compiled.targetPhones.length,rec.phones.length,1);
   return{recognizedCandidateIndex:rec.index,editDistance:distance,normalizedSimilarity:1-distance/denominator,acousticLogProbability:rec.acousticLogProbability};
  }).sort((a,b)=>a.editDistance-b.editDistance||b.acousticLogProbability-a.acousticLogProbability);
  return{candidate,index,status:"scored_candidate",targetPhones:compiled.targetPhones,sourceTokens:compiled.tokens,comparisons,best:comparisons[0]};
 }).sort((a,b)=>{
  if(a.status!==b.status)return a.status==="scored_candidate"?-1:1;
  if(a.status!=="scored_candidate")return a.index-b.index;
  return a.best.editDistance-b.best.editDistance||b.best.acousticLogProbability-a.best.acousticLogProbability;
 });
 return Object.freeze({schemaVersion:"1.0.0",method:"DH68_REVIEWED_LYRIC_CANDIDATE_RANKING",rankedCandidates:results,selected:results.find(x=>x.status==="scored_candidate")??null,status:"CANDIDATE_REQUIRES_HUMAN_REVIEW",automaticLyricRecognition:false,limitations:["Ranks only the lyric candidates supplied by the caller; it does not generate unrestricted lyric text.","Similarity is phone edit distance, not a calibrated probability or confidence score.","A correct ranking depends on lexicon coverage, polyphone context, phone mapping, and the acoustic model.","Human review is mandatory before accepting transcript or training labels."]});
}
