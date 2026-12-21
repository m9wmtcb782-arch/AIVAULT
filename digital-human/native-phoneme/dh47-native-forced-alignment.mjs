/**
 * DH-47 — AIVAULT Native Viterbi forced phoneme alignment.
 * Aligns a DH-44 text-derived phone sequence against DH-46 frame-level scores.
 * No external alignment model or service.
 */
import { inferDH44, DH44_MODEL_SCHEMA } from "./dh44-native-pronunciation-model.mjs";
import { inferDH46 } from "./dh46-native-acoustic-neural-core.mjs";

const finite=Number.isFinite;
const MAX_FRAMES=50000,MAX_TARGET_PHONES=10000;

export function deriveDH47TargetSequence(dh44Model,text){
  if(!dh44Model||dh44Model.schema!==DH44_MODEL_SCHEMA)throw new TypeError("DH44_MODEL_REQUIRED");
  const result=inferDH44(dh44Model,text);
  const target=[];
  for(let tokenIndex=0;tokenIndex<result.tokens.length;tokenIndex++){
    const token=result.tokens[tokenIndex];
    if(token.status!=="resolved"||!Array.isArray(token.phonemes)||!token.phonemes.length){
      throw new Error("DH47_TEXT_HAS_UNRESOLVED_CHARACTER_AT_"+tokenIndex);
    }
    token.phonemes.forEach((phone,phoneOffset)=>target.push({
      phone,char:token.char,pinyin:token.pinyin,tone:token.tone,
      tokenIndex,phoneOffset
    }));
  }
  if(!target.length)throw new Error("DH47_EMPTY_TARGET_SEQUENCE");
  return target;
}

/**
 * Align target phones to a sequence of frame class probabilities.
 * Every target phone receives at least one frame; target order cannot be skipped.
 */
export function alignDH47Scores(frames,classes,targetSequence,{hopMs,frameMs=hopMs,sourceAudioSha256=null,modelVersion=null}={}){
  if(!Array.isArray(frames)||!frames.length||frames.length>MAX_FRAMES)throw new RangeError("DH47_FRAME_COUNT_INVALID");
  if(!Array.isArray(classes)||!classes.length)throw new TypeError("DH46_CLASS_LIST_REQUIRED");
  if(!Array.isArray(targetSequence)||!targetSequence.length||targetSequence.length>MAX_TARGET_PHONES)throw new RangeError("DH47_TARGET_SEQUENCE_INVALID");
  if(!finite(hopMs)||hopMs<=0)throw new RangeError("DH47_HOP_MS_INVALID");
  if(!finite(frameMs)||frameMs<=0)throw new RangeError("DH47_FRAME_MS_INVALID");
  const phones=targetSequence.map(x=>typeof x==="string"?x:x?.phone);
  if(phones.some(x=>typeof x!=="string"||!x.trim()))throw new TypeError("DH47_TARGET_PHONE_INVALID");
  const classIndex=new Map(classes.map((x,i)=>[x,i]));
  const targetIndices=phones.map(phone=>{
    if(!classIndex.has(phone))throw new Error("DH47_PHONE_NOT_IN_ACOUSTIC_MODEL:"+phone);
    return classIndex.get(phone);
  });
  if(frames.length<phones.length)throw new RangeError("DH47_NOT_ENOUGH_FRAMES_FOR_TARGET");
  let previousCenter=-Infinity;
  const normalizedScores=frames.map((frame,index)=>{
    if(!finite(frame.centerMs)||frame.centerMs<=previousCenter)throw new TypeError("DH47_FRAME_TIMES_INVALID");
    previousCenter=frame.centerMs;
    const values=frame.classProbabilities;
    if(!Array.isArray(values)||values.length!==classes.length||values.some(v=>!finite(v)||v<0||v>1)){
      throw new TypeError("DH47_FRAME_CLASS_SCORES_INVALID_"+index);
    }
    const sum=values.reduce((a,b)=>a+b,0);
    if(!(sum>0))throw new TypeError("DH47_FRAME_CLASS_SCORES_EMPTY_"+index);
    return values.map(v=>v/sum);
  });
  const targetCount=phones.length,negativeInfinity=Number.NEGATIVE_INFINITY;
  let previous=new Float64Array(targetCount);previous.fill(negativeInfinity);
  const back=new Uint8Array(frames.length*targetCount);
  for(let t=0;t<frames.length;t++){
    const current=new Float64Array(targetCount);current.fill(negativeInfinity);
    const upper=Math.min(t,targetCount-1);
    for(let targetIndex=0;targetIndex<=upper;targetIndex++){
      const probability=Math.max(normalizedScores[t][targetIndices[targetIndex]],1e-12);
      const emission=Math.log(probability);
      if(t===0){
        if(targetIndex===0)current[targetIndex]=emission;
        continue;
      }
      const stay=previous[targetIndex];
      const advance=targetIndex>0?previous[targetIndex-1]:negativeInfinity;
      if(stay===negativeInfinity&&advance===negativeInfinity)continue;
      if(advance>stay){
        current[targetIndex]=advance+emission;
        back[t*targetCount+targetIndex]=1;
      }else{
        current[targetIndex]=stay+emission;
        back[t*targetCount+targetIndex]=0;
      }
    }
    previous=current;
  }
  const totalLogLikelihood=previous[targetCount-1];
  if(!finite(totalLogLikelihood))throw new Error("DH47_NO_MONOTONIC_ALIGNMENT_PATH");
  const assignment=new Int32Array(frames.length);
  let cursor=targetCount-1;
  for(let t=frames.length-1;t>=0;t--){
    assignment[t]=cursor;
    if(t>0&&back[t*targetCount+cursor]===1)cursor--;
  }
  if(cursor!==0)throw new Error("DH47_BACKTRACE_INCOMPLETE");
  const ranges=Array.from({length:targetCount},()=>({first:-1,last:-1,logSum:0,count:0}));
  for(let t=0;t<assignment.length;t++){
    const index=assignment[t],range=ranges[index];
    if(range.first<0)range.first=t;
    range.last=t;range.count++;
    range.logSum+=Math.log(Math.max(normalizedScores[t][targetIndices[index]],1e-12));
  }
  const segments=ranges.map((range,index)=>{
    if(range.first<0||range.count<1)throw new Error("DH47_EMPTY_PHONE_ALIGNMENT_"+index);
    const first=range.first,last=range.last;
    const startMs=first===0?Math.max(0,frames[first].centerMs-frameMs/2):(frames[first-1].centerMs+frames[first].centerMs)/2;
    const endMs=last===frames.length-1?frames[last].centerMs+frameMs/2:(frames[last].centerMs+frames[last+1].centerMs)/2;
    return {
      targetIndex:index,phone:phones[index],
      ...(typeof targetSequence[index]==="object"?{
        char:targetSequence[index].char??null,pinyin:targetSequence[index].pinyin??null,
        tone:targetSequence[index].tone??null,tokenIndex:targetSequence[index].tokenIndex??null
      }:{}),
      startMs:Number(startMs.toFixed(3)),endMs:Number(endMs.toFixed(3)),
      frameCount:range.count,meanScore:Number(Math.exp(range.logSum/range.count).toFixed(6))
    };
  });
  return {
    schema:"aivault.dh47.forced-alignment.v1",
    method:"MONOTONIC_VITERBI_FRAME_PHONE_ALIGNMENT",
    modelVersion,sourceAudioSha256,
    targetPhoneCount:phones.length,frameCount:frames.length,
    totalLogLikelihood:Number(totalLogLikelihood.toFixed(6)),
    meanFrameScore:Number(Math.exp(totalLogLikelihood/frames.length).toFixed(6)),
    confidenceNote:"Scores are uncalibrated acoustic-model softmax values, not probabilities of alignment correctness.",
    segments
  };
}

/** End-to-end wrapper: DH-44 text pronunciation → DH-46 acoustic scores → DH-47 alignment. */
export function alignDH47FromText(acousticModel,acoustic,dh44Model,text){
  if(typeof acoustic?.sourceAudioSha256!=="string"||!/^[a-f0-9]{64}$/i.test(acoustic.sourceAudioSha256)){
    throw new TypeError("DH47_SOURCE_AUDIO_HASH_REQUIRED");
  }
  const target=deriveDH47TargetSequence(dh44Model,text);
  const inferred=inferDH46(acousticModel,acoustic,{includeScores:true});
  return alignDH47Scores(inferred.frames,acousticModel.classes,target,{
    hopMs:acoustic.hopMs,frameMs:acoustic.frameMs,sourceAudioSha256:acoustic.sourceAudioSha256??null,
    modelVersion:acousticModel.version
  });
}
