/**
 * DH-44 — AIVAULT Native Phonetic Training Core.
 * CPU-only structured perceptron trained exclusively from approved AIVAULT corpus samples.
 * No external weights, pretrained model, G2P package, or network dependency.
 */
import { validateCorpusManifest } from "./dh39-corpus-schema.mjs";
import { parsePinyinSyllable } from "./dh37-native-phoneme-core.mjs";

export const DH44_MODEL_SCHEMA = "aivault.dh44.native-phonetic-model.v1";
const HAN = /^\p{Script=Han}$/u;
const PINYIN_BASE = /^[a-züv]+$/i;
const PAUSE = /^[，。！？、；：,.!?;:…—（）()「」『』《》〈〉【】]$/u;

function charsOf(text) { return Array.from(String(text).normalize("NFC")); }
function baseFeatures(chars, i) {
  const c=chars[i], l1=chars[i-1]??"<BOS>", r1=chars[i+1]??"<EOS>";
  const l2=chars[i-2]??"<BOS2>", r2=chars[i+2]??"<EOS2>";
  return ["bias","c="+c,"l1="+l1,"r1="+r1,"l2="+l2,"r2="+r2,
    "lc="+l1+c,"cr="+c+r1,"lcr="+l1+c+r1];
}
function featureSet(chars,i,prev) {
  return [...baseFeatures(chars,i),"prev="+prev,"prev+c="+prev+"|"+chars[i]];
}
function add(weights,key,delta) {
  const n=(weights[key]??0)+delta;
  if(Math.abs(n)<1e-12) delete weights[key]; else weights[key]=n;
}
function score(weights,features,label) {
  let value=0;
  for(const f of features) value+=weights[f+"\u0001"+label]??0;
  return value;
}
function decode(chars,candidateRows,weights) {
  const dp=[],back=[];
  for(let i=0;i<chars.length;i++){
    dp[i]=Object.create(null); back[i]=Object.create(null);
    for(const label of [...candidateRows[i]].sort()){
      const emit=score(weights,baseFeatures(chars,i),label);
      if(i===0){
        dp[i][label]=emit+score(weights,["prev=<BOS>","prev+c=<BOS>|"+chars[i]],label);
        back[i][label]=null; continue;
      }
      let best=-Infinity,prior=null;
      for(const p of Object.keys(dp[i-1]).sort()){
        const transition=score(weights,["prev="+p,"prev+c="+p+"|"+chars[i]],label);
        const candidate=dp[i-1][p]+emit+transition;
        if(candidate>best||(candidate===best&&p<(prior??"\uffff"))){best=candidate;prior=p}
      }
      dp[i][label]=best;back[i][label]=prior;
    }
  }
  const last=Object.keys(dp.at(-1)).sort();
  let current=last[0],best=-Infinity;
  for(const label of last) if(dp.at(-1)[label]>best){best=dp.at(-1)[label];current=label}
  const path=new Array(chars.length);
  for(let i=chars.length-1;i>=0;i--){path[i]=current;current=back[i][current]}
  return path;
}

/**
 * Convert the DH-39 manifest into trainable per-character syllable labels.
 * Only approved samples with explicit training rights and consent are admitted.
 * unit.pinyin stores the Pinyin syllable base; unit.tone stores tone 1–5. unit.phone remains a separate phone annotation.
 */
export function compileDH44Corpus(manifest) {
  const checked=validateCorpusManifest(manifest);
  if(!checked.ok){
    const error=new Error("DH-39 corpus validation failed; training refused");
    error.validation=checked; throw error;
  }
  const examples=[],rejected=[];
  for(const sample of manifest.samples){
    if(sample.annotation.status!=="approved"){rejected.push({sampleId:sample.sampleId,reason:"NOT_APPROVED"});continue}
    if(sample.rights.consentConfirmed!==true||!String(sample.rights.usageScope).toLowerCase().includes("training")){
      rejected.push({sampleId:sample.sampleId,reason:"TRAINING_RIGHTS_OR_CONSENT_MISSING"});continue
    }
    const chars=charsOf(sample.transcript.text);
    const units=sample.annotation.units;
    if(chars.length!==units.length) throw new Error("Sample "+sample.sampleId+": training requires exactly one reviewed unit per Han character");
    const pronunciations=[];
    for(let i=0;i<chars.length;i++){
      if(!HAN.test(chars[i])) throw new Error("Sample "+sample.sampleId+": training text must contain Han characters only");
      const unit=units[i];
      if(unit.text.normalize("NFC")!==chars[i]) throw new Error("Sample "+sample.sampleId+": annotation text does not match transcript at unit "+i);
      const base=String(unit.pinyin??"").trim().toLowerCase().replace(/u:/g,"ü");
      if(!PINYIN_BASE.test(base)) throw new Error("Sample "+sample.sampleId+": pinyin must be a Pinyin syllable base at unit "+i);
      const syllable=base+String(unit.tone);
      if(!parsePinyinSyllable(syllable).ok) throw new Error("Sample "+sample.sampleId+": invalid Pinyin syllable "+syllable);
      pronunciations.push(syllable);
    }
    examples.push({text:sample.transcript.text,pronunciations,sourceSampleId:sample.sampleId,sourceAudioSha256:sample.audio.sha256,sourceSpeakerId:sample.recording.speakerId});
  }
  if(!examples.length) throw new Error("No approved, rights-cleared training samples are available");
  return {examples,rejectedSamples:rejected};
}

/** Train a contextual pronunciation model from compiled, reviewed AIVAULT examples. */
function trainDH44Examples(examples,options={}) {
  if(!Array.isArray(examples)||!examples.length) throw new TypeError("examples must be non-empty");
  const epochs=options.epochs??24;
  if(!Number.isInteger(epochs)||epochs<1||epochs>500) throw new RangeError("epochs must be 1..500");
  const rows=examples.map((example,index)=>{
    if(typeof example.text!=="string"||!Array.isArray(example.pronunciations)) throw new TypeError("example "+index+" requires text and pronunciations");
    const chars=charsOf(example.text),labels=example.pronunciations;
    if(!chars.length||chars.length!==labels.length) throw new RangeError("example "+index+" must have one label per character");
    for(let i=0;i<chars.length;i++){
      if(!HAN.test(chars[i])||!parsePinyinSyllable(labels[i]).ok) throw new TypeError("example "+index+" has invalid Han/Pinyin label at "+i);
    }
    return {chars,gold:labels.slice(),sourceSampleId:example.sourceSampleId??null,sourceAudioSha256:example.sourceAudioSha256??null,sourceSpeakerId:example.sourceSpeakerId??null};
  });
  const candidates=Object.create(null),weights=Object.create(null);
  for(const row of rows) row.chars.forEach((char,i)=>(candidates[char]??=new Set()).add(row.gold[i]));
  for(const char of Object.keys(candidates)) candidates[char]=[...candidates[char]].sort();
  let updates=0;
  for(let epoch=0;epoch<epochs;epoch++){
    for(const row of rows){
      const predicted=decode(row.chars,row.chars.map(char=>candidates[char]),weights);
      if(predicted.every((label,i)=>label===row.gold[i])) continue;
      updates++;
      for(let i=0;i<row.chars.length;i++){
        for(const f of featureSet(row.chars,i,i?row.gold[i-1]:"<BOS>")) add(weights,f+"\u0001"+row.gold[i],1);
        for(const f of featureSet(row.chars,i,i?predicted[i-1]:"<BOS>")) add(weights,f+"\u0001"+predicted[i],-1);
      }
    }
  }
  return {
    schema:DH44_MODEL_SCHEMA,engine:"AIVAULT_DH44_NATIVE_PHONETIC",
    version:"0.1.0",architecture:"character-context-structured-perceptron-v1",
    training:{examples:rows.length,epochs,updates,source:"approved-aivault-dh39-corpus",
      sourceSampleIds:rows.map(x=>x.sourceSampleId).filter(Boolean),
      sourceAudioSha256:[...new Set(rows.map(x=>x.sourceAudioSha256).filter(Boolean))].sort(),
      sourceSpeakerIds:[...new Set(rows.map(x=>x.sourceSpeakerId).filter(Boolean))].sort(),
    },
    candidates,weights
  };
}

/**
 * Public training entry point. Raw examples cannot bypass DH-39 approval,
 * consent, and explicit model-training-scope checks.
 */
export function trainDH44FromManifest(manifest,options={}) {
  const compiled=compileDH44Corpus(manifest);
  const model=trainDH44Examples(compiled.examples,options);
  return {model,rejectedSamples:compiled.rejectedSamples};
}

/** Predict Pinyin and DH-37 internal initial/final/tone units; unknown Han stays unresolved. */
export function inferDH44(model,text) {
  if(!model||model.schema!==DH44_MODEL_SCHEMA||!model.candidates||!model.weights) throw new TypeError("invalid DH-44 model");
  if(typeof text!=="string"||!text.length) throw new TypeError("text must be non-empty");
  const chars=charsOf(text),tokens=new Array(chars.length);
  let start=0;
  while(start<chars.length){
    const char=chars[start],available=model.candidates[char];
    if(/^\s$/u.test(char)){tokens[start]={char,pinyin:"sp",phonemes:["sp"],tone:null,status:"resolved",source:"format-rule"};start++;continue}
    if(PAUSE.test(char)){tokens[start]={char,pinyin:"sil",phonemes:["sil"],tone:null,status:"resolved",source:"format-rule"};start++;continue}
    if(!available?.length){tokens[start]={char,pinyin:null,phonemes:null,status:"unresolved"};start++;continue}
    let end=start;
    while(end<chars.length&&model.candidates[chars[end]]?.length) end++;
    const segment=chars.slice(start,end),path=decode(segment,segment.map(c=>model.candidates[c]),model.weights);
    path.forEach((pinyin,offset)=>{
      const parsed=parsePinyinSyllable(pinyin);
      tokens[start+offset]={char:segment[offset],pinyin,phonemes:parsed.phonemes,tone:parsed.tone,status:"resolved",source:"dh44-model"};
    });
    start=end;
  }
  return {engine:"AIVAULT_DH44_NATIVE_PHONETIC",modelVersion:model.version,text,tokens,complete:tokens.every(x=>x.status==="resolved")};
}
