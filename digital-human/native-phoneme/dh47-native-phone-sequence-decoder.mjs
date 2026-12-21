/**
 * DH-47 — AIVAULT-native phone sequence decoder.
 * Viterbi decoding over DH-46 frame candidate scores and a rights-gated
 * transition model learned from reviewed DH-39 phone sequences.
 * Not CTC, forced alignment, ASR, or singing recognition.
 */
import { validateCorpusManifest } from "./dh39-corpus-schema.mjs";

export const DH47_TRANSITION_SCHEMA="aivault.dh47.phone-transition-model.v1";
const finite=Number.isFinite;
const logSafe=x=>Math.log(Math.max(Number.MIN_VALUE,x));

export function trainDH47TransitionsFromManifest(manifest,{smoothing=0.5}={}){
  const checked=validateCorpusManifest(manifest);
  if(!checked.ok){const e=new Error("DH-39 manifest validation failed; DH-47 training refused");e.validation=checked;throw e}
  if(!finite(smoothing)||smoothing<=0||smoothing>10)throw new RangeError("SMOOTHING_MUST_BE_0_TO_10");
  const sequences=[];
  for(const sample of manifest.samples){
    if(sample.annotation.status!=="approved"||sample.rights.consentConfirmed!==true||
       !String(sample.rights.usageScope).toLowerCase().includes("training"))continue;
    const phones=sample.annotation.units.map(u=>u.phone.trim());
    if(phones.length)sequences.push(phones);
  }
  if(!sequences.length)throw new Error("NO_APPROVED_RIGHTS_CLEARED_PHONE_SEQUENCES");
  const labels=[...new Set(sequences.flat())].sort();
  const start=Object.fromEntries(labels.map(x=>[x,smoothing]));
  const transitions=Object.fromEntries(labels.map(a=>[a,Object.fromEntries(labels.map(b=>[b,smoothing]))]));
  for(const seq of sequences){
    start[seq[0]]++;
    for(let i=1;i<seq.length;i++)transitions[seq[i-1]][seq[i]]++;
  }
  const startTotal=Object.values(start).reduce((a,b)=>a+b,0);
  const startProbability=Object.fromEntries(labels.map(x=>[x,start[x]/startTotal]));
  const transitionProbability={};
  for(const a of labels){
    const total=Object.values(transitions[a]).reduce((x,y)=>x+y,0);
    transitionProbability[a]=Object.fromEntries(labels.map(b=>[b,transitions[a][b]/total]));
  }
  return {schema:DH47_TRANSITION_SCHEMA,engine:"AIVAULT_NATIVE_VITERBI",version:"0.1.0",
    labels,startProbability,transitionProbability,
    training:{sequenceCount:sequences.length,phoneTokenCount:sequences.reduce((n,s)=>n+s.length,0),
      sourceSampleCount:manifest.samples.filter(s=>s.annotation.status==="approved"&&s.rights.consentConfirmed===true&&String(s.rights.usageScope).toLowerCase().includes("training")).length},
    limitations:["Transition model is corpus-dependent and may over-smooth rare phone sequences.",
      "No CTC blank/repeat semantics, transcript constraint, duration model, or acoustic retraining.",
      "Training and decoding quality on real speech/singing is NOT VERIFIED."]};
}

function validateEmissions(frames,labels){
  if(!Array.isArray(frames)||!frames.length)throw new TypeError("NON_EMPTY_FRAME_ARRAY_REQUIRED");
  const allowed=new Set(labels);
  let previous=-Infinity;
  return frames.map((frame,index)=>{
    if(!frame||!finite(frame.centerMs)||frame.centerMs<0||frame.centerMs<=previous)throw new TypeError("FRAME_TIMES_MUST_STRICTLY_INCREASE");
    previous=frame.centerMs;
    if(!Array.isArray(frame.candidates)||!frame.candidates.length)throw new TypeError("FRAME_CANDIDATES_REQUIRED");
    const scores=new Map();
    for(const item of frame.candidates){
      if(!item||typeof item.phone!=="string"||!allowed.has(item.phone)||!finite(item.score)||item.score<=0||item.score>1)
        throw new TypeError("INVALID_OR_UNKNOWN_PHONE_CANDIDATE");
      scores.set(item.phone,Math.max(scores.get(item.phone)??0,item.score));
    }
    return {centerMs:frame.centerMs,scores,index};
  });
}
export function decodeDH47PhoneSequence(model,frames){
  if(!model||model.schema!==DH47_TRANSITION_SCHEMA||!Array.isArray(model.labels)||!model.labels.length)
    throw new TypeError("INVALID_DH47_TRANSITION_MODEL");
  const input=validateEmissions(frames,model.labels),labels=model.labels;
  let previous=labels.map(label=>({label,score:logSafe(model.startProbability[label]??0)+logSafe(input[0].scores.get(label)??Number.MIN_VALUE)}));
  const back=[];
  for(let t=1;t<input.length;t++){
    const current=[];
    for(const label of labels){
      let best=null;
      for(let p=0;p<labels.length;p++){
        const prior=previous[p],transition=model.transitionProbability[prior.label]?.[label]??0;
        const score=prior.score+logSafe(transition)+logSafe(input[t].scores.get(label)??Number.MIN_VALUE);
        if(!best||score>best.score||(score===best.score&&prior.label<best.previousLabel))
          best={score,previousLabel:prior.label,previousIndex:p};
      }
      current.push({label,score:best.score,previousIndex:best.previousIndex});
    }
    back.push(current.map(x=>x.previousIndex));previous=current;
  }
  let bestIndex=0;
  for(let i=1;i<previous.length;i++)if(previous[i].score>previous[bestIndex].score||
    (previous[i].score===previous[bestIndex].score&&previous[i].label<previous[bestIndex].label))bestIndex=i;
  const path=Array(input.length);path[path.length-1]=previous[bestIndex].label;
  for(let t=input.length-1;t>0;t--)bestIndex=back[t-1][bestIndex],path[t-1]=labels[bestIndex];
  const deltas=input.slice(1).map((x,i)=>x.centerMs-input[i].centerMs).sort((a,b)=>a-b);
  const hop=deltas.length?deltas[Math.floor(deltas.length/2)]:10;
  const segments=[];
  for(let i=0;i<path.length;i++){
    if(i===0||path[i]!==path[i-1])segments.push({phone:path[i],startMs:input[i].centerMs,endMs:null,startFrame:i,endFrame:null});
    if(i===path.length-1||path[i]!==path[i+1]){
      const last=segments[segments.length-1];last.endMs=i===path.length-1?input[i].centerMs+hop:input[i+1].centerMs;last.endFrame=i;
    }
  }
  return {schema:"aivault.dh47.decoded-phone-sequence.v1",phones:path,segments,
    frameCount:frames.length,decoder:"viterbi-bigram",timing:"frame-center boundaries; final end extrapolated by median frame hop",
    limitations:["Frame scores are treated as emissions and are not calibrated probabilities.",
      "Boundaries are frame-resolution estimates, not forced alignment.",
      "No transcript, lexical, syllable, tone, or singing constraints are applied."]};
}
