/**
 * DH-67 CTC prefix beam search and AIVAULT-owned phone bigram LM.
 * Training labels are recording-level human-reviewed phone sequences.
 */
const finite=Number.isFinite;
function assert(ok,code){if(!ok)throw new TypeError(code)}
function logAdd(a,b){if(a===-Infinity)return b;if(b===-Infinity)return a;const m=Math.max(a,b);return m+Math.log(Math.exp(a-m)+Math.exp(b-m))}
function logProb(p){return Math.log(Math.max(p,1e-30))}
function keyOf(prefix){return JSON.stringify(prefix)}
export function trainDh67PhoneBigramModel({samples,dh65Checkpoint,alpha=0.5}={}){
 assert(dh65Checkpoint?.model?.architecture==="AIVAULT_DH65_CTC_FRAME_MLP_V1","DH65_CHECKPOINT_REQUIRED");
 assert(Array.isArray(samples)&&samples.length>0,"TRAINING_SAMPLES_REQUIRED");
 assert(finite(alpha)&&alpha>0&&alpha<=10,"SMOOTHING_ALPHA_INVALID");
 const trainSpeakers=dh65Checkpoint.splitManifest?.speakers?.train;
 const trainIds=dh65Checkpoint.splitManifest?.sampleIds?.train;
 assert(Array.isArray(trainSpeakers)&&trainSpeakers.length&&Array.isArray(trainIds)&&trainIds.length,"DH65_TRAIN_SPLIT_MANIFEST_REQUIRED");
 const ids=new Set(trainIds),speakerSet=new Set(trainSpeakers),inventory=dh65Checkpoint.model.phoneInventory;
 const index=new Map(inventory.map((p,i)=>[p,i]));
 const counts=Array.from({length:inventory.length+1},()=>Array(inventory.length).fill(0));
 let sequenceCount=0,tokenCount=0;
 for(const s of samples){
  if(!ids.has(s.sampleId))continue;
  assert(speakerSet.has(s.speakerId),"TRAINING_SAMPLE_SPEAKER_SPLIT_MISMATCH");
  assert(s.annotationGate==="APPROVED_HUMAN_ANNOTATION"&&s.rightsGate==="PASSED_DECLARATIONS_ONLY","TRAINING_SAMPLE_GATE_FAILED");
  assert(Array.isArray(s.targetPhones)&&s.targetPhones.length,"TARGET_PHONE_SEQUENCE_INVALID");
  let prev=inventory.length;
  for(const p of s.targetPhones){assert(index.has(p),"PHONE_OUTSIDE_DH65_INVENTORY");const next=index.get(p);counts[prev][next]++;prev=next;tokenCount++}
  sequenceCount++;
 }
 assert(sequenceCount>0&&tokenCount>0,"NO_DH65_TRAIN_SPLIT_SAMPLES_FOUND");
 const logTransitions=counts.map(row=>{const total=row.reduce((a,b)=>a+b,0)+alpha*inventory.length;return row.map(n=>Math.log((n+alpha)/total))});
 return Object.freeze({
  schemaVersion:"1.0.0",architecture:"AIVAULT_DH67_PHONE_BIGRAM_LM_V1",
  phoneInventory:inventory.slice(),bosId:inventory.length,alpha,
  logTransitions,training:{sequenceCount,tokenCount,trainSampleIds:[...ids].filter(id=>samples.some(s=>s.sampleId===id)),trainSpeakers:trainSpeakers.slice()},
  provenance:{sourceAudioHashes:[...new Set(samples.filter(s=>ids.has(s.sampleId)).map(s=>s.sourceAudioSha256).filter(Boolean))],rightsGate:"PASSED_DECLARATIONS_ONLY"},
  limitations:["A phone bigram is a lightweight sequence prior, not a language model that understands words or meaning.","Training uses only the DH-65 checkpoint's training speaker/sample split.","The declaration gate does not independently verify ownership or consent."]
 });
}
function lmTransition(lm,prev,next){if(!lm)return 0;return lm.logTransitions[prev][next]}
function decodeOne(frames,inventory,lm,{beamWidth,tokenTopK,lmWeight,blankId}){
 let beams=new Map([[keyOf([]),{prefix:[],pb:0,pnb:-Infinity,lmScore:0}]]);
 for(let t=0;t<frames.length;t++){
  const row=frames[t];assert(Array.isArray(row)&&row.length===inventory.length+1&&row.every(p=>finite(p)&&p>=0&&p<=1),"CTC_POSTERIOR_ROW_INVALID:"+t);
  const sum=row.reduce((a,b)=>a+b,0);assert(sum>0,"CTC_POSTERIOR_ROW_ZERO:"+t);
  const probs=row.map(p=>p/sum),tokens=probs.map((p,i)=>({p,i})).filter(x=>x.i!==blankId).sort((a,b)=>b.p-a.p).slice(0,tokenTopK).map(x=>x.i);
  const next=new Map();
  const merge=(prefix,lmScore,pb,pnb)=>{
   const key=keyOf(prefix);let target=next.get(key);if(!target){target={prefix,pb:-Infinity,pnb:-Infinity,lmScore};next.set(key,target)}
   target.pb=logAdd(target.pb,pb);target.pnb=logAdd(target.pnb,pnb);
  };
  for(const beam of beams.values()){
   const total=logAdd(beam.pb,beam.pnb);
   merge(beam.prefix,beam.lmScore,total+logProb(probs[blankId]),-Infinity);
   const last=beam.prefix.length?beam.prefix[beam.prefix.length-1]:-1;
   for(const token of tokens){
    const lp=logProb(probs[token]);
    if(token===last){
     // A repeated frame label without an intervening blank collapses to the same phone.
     merge(beam.prefix,beam.lmScore,-Infinity,beam.pnb+lp);
     // A repeated phone after blank is a new CTC output token.
     const base=beam.pb;
     if(base!==-Infinity){
      const prev=last<0?lm.bosId:last,score=beam.lmScore+lmTransition(lm,prev,token);
      merge([...beam.prefix,token],score,-Infinity,base+lp);
     }
    }else{
     const prev=last<0?lm.bosId:last,score=beam.lmScore+lmTransition(lm,prev,token);
     merge([...beam.prefix,token],score,-Infinity,total+lp);
    }
   }
  }
  beams=new Map([...next.entries()].sort((a,b)=>{
   const x=logAdd(a[1].pb,a[1].pnb)+lmWeight*a[1].lmScore,y=logAdd(b[1].pb,b[1].pnb)+lmWeight*b[1].lmScore;
   return y-x;
  }).slice(0,beamWidth));
 }
 return [...beams.values()].map(b=>({phones:b.prefix.map(i=>inventory[i]),phoneIds:b.prefix,acousticLogProbability:logAdd(b.pb,b.pnb),languageLogProbability:b.lmScore,combinedScore:logAdd(b.pb,b.pnb)+lmWeight*b.lmScore}));
}
export function decodeDh67CtcBeamSearch({frameProbabilities,phoneInventory,languageModel=null,options={}}={}){
 assert(Array.isArray(phoneInventory)&&phoneInventory.length>=2&&phoneInventory.every(x=>typeof x==="string")&&new Set(phoneInventory).size===phoneInventory.length,"PHONE_INVENTORY_INVALID");
 assert(Array.isArray(frameProbabilities)&&frameProbabilities.length>0&&frameProbabilities.length<=6000,"CTC_FRAME_SEQUENCE_INVALID");
 if(languageModel){assert(languageModel.architecture==="AIVAULT_DH67_PHONE_BIGRAM_LM_V1","DH67_LANGUAGE_MODEL_INVALID");assert(JSON.stringify(languageModel.phoneInventory)===JSON.stringify(phoneInventory),"DH67_PHONE_INVENTORY_MISMATCH");assert(languageModel.logTransitions.length===phoneInventory.length+1&&languageModel.logTransitions.every(r=>r.length===phoneInventory.length&&r.every(finite)),"DH67_BIGRAM_MATRIX_INVALID")}
 const beamWidth=options.beamWidth??8,tokenTopK=options.tokenTopK??Math.min(phoneInventory.length,24),lmWeight=options.lmWeight??0.25,blankId=options.blankId??0;
 assert(Number.isInteger(beamWidth)&&beamWidth>=1&&beamWidth<=64,"BEAM_WIDTH_INVALID");
 assert(Number.isInteger(tokenTopK)&&tokenTopK>=1&&tokenTopK<=phoneInventory.length,"TOKEN_TOP_K_INVALID");
 assert(finite(lmWeight)&&lmWeight>=0&&lmWeight<=3,"LM_WEIGHT_INVALID");
 assert(blankId===0,"CTC_BLANK_ID_MUST_BE_ZERO");
 assert(frameProbabilities.length*beamWidth*tokenTopK<=2_000_000,"BEAM_SEARCH_COMPUTE_BUDGET_EXCEEDED");
 const candidates=decodeOne(frameProbabilities,phoneInventory,languageModel,{beamWidth,tokenTopK,lmWeight,blankId});
 return Object.freeze({schemaVersion:"1.0.0",method:"DH67_CTC_PREFIX_BEAM_SEARCH",candidates,selected:candidates[0]??null,beamWidth,tokenTopK,lmWeight,languageModelUsed:Boolean(languageModel),status:"CANDIDATE_REQUIRES_HUMAN_REVIEW",limitations:["Beam search is still a phone-sequence decoder, not lyric-text transcription.","The optional bigram model is a simple phone transition prior, not a semantic or word-level language model.","Greedy/beam outputs need human review until evaluated on held-out singers and real songs."]});
}
export function decodeDh67FromDh66Result(dh66Result,languageModel=null,options={}){
 assert(dh66Result?.method==="DH66_DH65_CTC_CPU_SINGING_PHONE_RECOGNITION","DH66_RESULT_REQUIRED");
 return decodeDh67CtcBeamSearch({frameProbabilities:dh66Result.frameProbabilities,phoneInventory:dh66Result.phoneInventory,languageModel,options});
}
