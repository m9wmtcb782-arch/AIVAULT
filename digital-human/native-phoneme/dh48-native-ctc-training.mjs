/**
 * DH-48B — CTC fine-tuning for the AIVAULT-native DH-46 CPU acoustic MLP.
 * Training is sequence-level: DH-39 approved phone sequences + hash-matched DH-42 frames.
 * CPU-only; no external weights, runtime, API, or paid service.
 */
import { validateCorpusManifest } from "./dh39-corpus-schema.mjs";
import { computeDH48CTCLoss } from "./dh48-native-ctc-core.mjs";
import { DH46_MODEL_SCHEMA } from "./dh46-native-acoustic-model.mjs";

export const DH48B_MODEL_SCHEMA = "aivault.dh48b.native-ctc-acoustic-model.v1";
const MEL_BINS=40, BASE_DIM=45, INPUT_DIM=135, HIDDEN=32;
const finite=Number.isFinite;
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));

function acousticFrame(frame){
  if(!frame||!Array.isArray(frame.mel)||frame.mel.length!==MEL_BINS)throw new TypeError("DH42_FRAME_REQUIRES_40_MEL_BINS");
  const values=[...frame.mel,Math.log1p(Math.max(0,Number(frame.rms)||0)),
    Math.log1p(Math.max(0,Number(frame.spectralCentroidHz)||0))/10,
    Math.max(0,Number(frame.spectralFlux)||0),
    frame.f0Hz==null?0:Math.log1p(Math.max(0,frame.f0Hz))/10,
    clamp(Number(frame.f0Confidence)||0,0,1)];
  if(values.some(x=>!finite(x)))throw new TypeError("NON_FINITE_ACOUSTIC_FEATURE");
  return values;
}
function contextFrames(frames){
  const base=frames.map(acousticFrame),zero=Array(BASE_DIM).fill(0);
  return base.map((v,i)=>[...(base[i-1]??zero),...v,...(base[i+1]??zero)]);
}
function compile(manifest,records,phoneLabels){
  const checked=validateCorpusManifest(manifest);
  if(!checked.ok){const e=new Error("DH-39 manifest validation failed; DH-48B training refused");e.validation=checked;throw e}
  if(!Array.isArray(records))throw new TypeError("DH42_FEATURE_RECORDS_ARRAY_REQUIRED");
  const byId=new Map();
  for(const r of records){
    if(!r||typeof r.sampleId!=="string"||!/^[a-f0-9]{64}$/i.test(r.audioSha256??"")||!Array.isArray(r.frames))throw new TypeError("INVALID_DH42_FEATURE_RECORD");
    if(byId.has(r.sampleId))throw new Error("DUPLICATE_FEATURE_SAMPLE_ID");
    byId.set(r.sampleId,r);
  }
  const examples=[],sourceSampleIds=[],sourceAudioSha256=[];
  for(const sample of manifest.samples){
    if(sample.annotation.status!=="approved"||sample.rights.consentConfirmed!==true||
      !String(sample.rights.usageScope).toLowerCase().includes("training"))continue;
    const record=byId.get(sample.sampleId);
    if(!record)throw new Error("MISSING_DH42_FEATURE_RECORD:"+sample.sampleId);
    if(record.audioSha256.toLowerCase()!==sample.audio.sha256.toLowerCase())throw new Error("DH42_AUDIO_HASH_MISMATCH:"+sample.sampleId);
    if(!record.frames.length)throw new Error("EMPTY_DH42_FEATURE_FRAMES:"+sample.sampleId);
    let previous=-Infinity;
    for(const f of record.frames){if(!finite(f.centerMs)||f.centerMs<0||f.centerMs>sample.audio.durationMs||f.centerMs<=previous)throw new Error("DH42_FRAME_TIMES_MUST_STRICTLY_INCREASE");previous=f.centerMs}
    const target=sample.annotation.units.map(u=>String(u.phone??"").trim()).filter(Boolean);
    if(!target.length)throw new Error("EMPTY_CTC_PHONE_TARGET:"+sample.sampleId);
    for(const p of target)if(!phoneLabels.includes(p))throw new Error("CTC_TARGET_PHONE_NOT_IN_DH46_VOCABULARY:"+p);
    const minFrames=target.length+target.slice(1).filter((p,i)=>p===target[i]).length;
    if(record.frames.length<minFrames)throw new Error("INSUFFICIENT_DH42_FRAMES_FOR_CTC_TARGET:"+sample.sampleId);
    examples.push({sampleId:sample.sampleId,x:contextFrames(record.frames),target});
    sourceSampleIds.push(sample.sampleId);sourceAudioSha256.push(sample.audio.sha256.toLowerCase());
  }
  if(!examples.length)throw new Error("NO_APPROVED_RIGHTS_CLEARED_CTC_SEQUENCES");
  return {examples,sourceSampleIds,sourceAudioSha256};
}
function cloneInitialModel(acoustic){
  if(!acoustic||acoustic.schema!==DH46_MODEL_SCHEMA||!Array.isArray(acoustic.labels)||acoustic.labels.length<2||
    !Array.isArray(acoustic.normalization?.mean)||!Array.isArray(acoustic.normalization?.std)||
    acoustic.normalization.mean.length!==INPUT_DIM||acoustic.normalization.std.length!==INPUT_DIM||
    !Array.isArray(acoustic.w1)||acoustic.w1.length!==HIDDEN*INPUT_DIM||
    !Array.isArray(acoustic.b1)||acoustic.b1.length!==HIDDEN||
    !Array.isArray(acoustic.w2)||acoustic.w2.length!==acoustic.labels.length*HIDDEN||
    !Array.isArray(acoustic.b2)||acoustic.b2.length!==acoustic.labels.length)
    throw new TypeError("INVALID_DH46_ACOUSTIC_MODEL");
  const labels=["<blank>",...acoustic.labels],w2=Array(HIDDEN*labels.length).fill(0),b2=[0,...acoustic.b2];
  for(let old=0;old<acoustic.labels.length;old++)for(let j=0;j<HIDDEN;j++)w2[(old+1)*HIDDEN+j]=acoustic.w2[old*HIDDEN+j];
  return {schema:DH48B_MODEL_SCHEMA,engine:"AIVAULT_NATIVE_CPU_CTC_MLP",version:"0.1.0",
    labels,blankIndex:0,normalization:{mean:[...acoustic.normalization.mean],std:[...acoustic.normalization.std]},
    w1:[...acoustic.w1],b1:[...acoustic.b1],w2,b2,
    architecture:{type:"context-window-mlp-ctc",inputDimension:INPUT_DIM,hiddenDimension:HIDDEN,
      outputClasses:labels.length,activation:"tanh",objective:"ctc-negative-log-likelihood"}};
}
function forward(x,model){
  const norm=x.map((v,i)=>(v-model.normalization.mean[i])/model.normalization.std[i]);
  const h=new Float64Array(HIDDEN);
  for(let j=0;j<HIDDEN;j++){let z=model.b1[j];for(let i=0;i<INPUT_DIM;i++)z+=model.w1[j*INPUT_DIM+i]*norm[i];h[j]=Math.tanh(z)}
  const logits=model.labels.map((_,k)=>{let z=model.b2[k];for(let j=0;j<HIDDEN;j++)z+=model.w2[k*HIDDEN+j]*h[j];return z});
  return {norm,h,logits};
}
function updateSequence(model,example,learningRate,clipNorm){
  const passes=example.x.map(x=>forward(x,model));
  const target=example.target.map(phone=>model.labels.indexOf(phone));
  const loss=computeDH48CTCLoss(passes.map(p=>p.logits),target,{blankIndex:0});
  const dw1=new Float64Array(model.w1.length),db1=new Float64Array(HIDDEN);
  const dw2=new Float64Array(model.w2.length),db2=new Float64Array(model.labels.length);
  for(let t=0;t<passes.length;t++){
    const pass=passes[t],delta=loss.gradients[t],dh=new Float64Array(HIDDEN);
    for(let k=0;k<model.labels.length;k++){
      db2[k]+=delta[k];
      for(let j=0;j<HIDDEN;j++){dw2[k*HIDDEN+j]+=delta[k]*pass.h[j];dh[j]+=delta[k]*model.w2[k*HIDDEN+j]}
    }
    for(let j=0;j<HIDDEN;j++){
      const dz=dh[j]*(1-pass.h[j]*pass.h[j]);db1[j]+=dz;
      for(let i=0;i<INPUT_DIM;i++)dw1[j*INPUT_DIM+i]+=dz*pass.norm[i];
    }
  }
  let norm2=0;
  for(const arr of [dw1,db1,dw2,db2])for(const v of arr)norm2+=v*v;
  const scale=Math.min(1,clipNorm/(Math.sqrt(norm2)||1)),factor=learningRate/Math.max(1,passes.length);
  for(let i=0;i<model.w1.length;i++)model.w1[i]-=factor*scale*dw1[i];
  for(let i=0;i<HIDDEN;i++)model.b1[i]-=factor*scale*db1[i];
  for(let i=0;i<model.w2.length;i++)model.w2[i]-=factor*scale*dw2[i];
  for(let i=0;i<model.b2.length;i++)model.b2[i]-=factor*scale*db2[i];
  return loss.loss;
}
export function trainDH48CTCFromManifest(manifest,featureRecords,dh46Model,options={}){
  const epochs=options.epochs??10,learningRate=options.learningRate??0.002,clipNorm=options.clipNorm??5;
  if(!Number.isInteger(epochs)||epochs<1||epochs>200)throw new RangeError("EPOCHS_MUST_BE_1_TO_200");
  if(!finite(learningRate)||learningRate<=0||learningRate>0.05)throw new RangeError("LEARNING_RATE_INVALID");
  if(!finite(clipNorm)||clipNorm<=0||clipNorm>100)throw new RangeError("GRADIENT_CLIP_INVALID");
  const model=cloneInitialModel(dh46Model),compiled=compile(manifest,featureRecords,dh46Model.labels);
  const epochLosses=[];
  for(let epoch=0;epoch<epochs;epoch++){
    let total=0;
    for(const example of compiled.examples)total+=updateSequence(model,example,learningRate,clipNorm);
    epochLosses.push(total/compiled.examples.length);
  }
  model.training={algorithm:"ctc-forward-backward-plus-mlp-backprop",epochs,learningRate,clipNorm,
    sequenceCount:compiled.examples.length,sourceSampleIds:compiled.sourceSampleIds,
    sourceAudioSha256:compiled.sourceAudioSha256,epochLosses,
    sourceAcousticModelSchema:DH46_MODEL_SCHEMA};
  model.limitations=["CPU reference trainer; not optimized for large corpora.",
    "Requires DH-39 approved phone sequences and hash-matched DH-42 feature frames.",
    "CTC training quality on real Mandarin speech and singing is NOT VERIFIED.",
    "No speaker-independent accuracy claim; evaluation splits must be utterance/speaker-disjoint."];
  return model;
}
export function inferDH48CTCFrame(model,features,previousFeatures=null,nextFeatures=null){
  if(!model||model.schema!==DH48B_MODEL_SCHEMA)throw new TypeError("INVALID_DH48B_MODEL");
  const x=[...(previousFeatures??Array(BASE_DIM).fill(0)),...features,...(nextFeatures??Array(BASE_DIM).fill(0))];
  if(x.length!==INPUT_DIM||x.some(v=>!finite(v)))throw new TypeError("INVALID_CONTEXT_FEATURE_VECTOR");
  const p=forward(x,model),max=Math.max(...p.logits),exps=p.logits.map(v=>Math.exp(v-max)),sum=exps.reduce((a,b)=>a+b,0);
  return {schema:"aivault.dh48b.ctc-frame-emissions.v1",candidates:model.labels.map((phone,i)=>({phone,score:exps[i]/sum})),blankIndex:0};
}
