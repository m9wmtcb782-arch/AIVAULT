/**
 * DH-46 — AIVAULT-native acoustic phone classifier.
 * A small CPU MLP trained from DH-42 log-Mel/acoustic frames and DH-39 reviewed phone intervals.
 * This is a frame classifier, not ASR, CTC, forced alignment, or a singing recognizer.
 */
import { validateCorpusManifest } from "./dh39-corpus-schema.mjs";

export const DH46_MODEL_SCHEMA="aivault.dh46.native-acoustic-model.v1";
const MEL_BINS=40, SCALARS=5, BASE_DIM=MEL_BINS+SCALARS, INPUT_DIM=BASE_DIM*3, HIDDEN=32;
const finite=Number.isFinite;
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));

function frameVector(frame){
  if(!frame||!Array.isArray(frame.mel)||frame.mel.length!==MEL_BINS)throw new TypeError("DH42_FRAME_REQUIRES_40_MEL_BINS");
  const vals=[...frame.mel,Math.log1p(Math.max(0,Number(frame.rms)||0)),
    Math.log1p(Math.max(0,Number(frame.spectralCentroidHz)||0))/10,
    Math.max(0,Number(frame.spectralFlux)||0),
    frame.f0Hz==null?0:Math.log1p(Math.max(0,frame.f0Hz))/10,
    clamp(Number(frame.f0Confidence)||0,0,1)];
  if(vals.some(x=>!finite(x)))throw new TypeError("NON_FINITE_ACOUSTIC_FEATURE");
  return vals;
}
function contextVector(vectors,i){
  const zero=Array(BASE_DIM).fill(0),left=vectors[i-1]??zero,right=vectors[i+1]??zero;
  return [...left,...vectors[i],...right];
}
function randWeights(rows,cols,scale){
  const out=new Float64Array(rows*cols);
  // Deterministic low-amplitude initialization; no global RNG or nondeterminism.
  for(let i=0;i<out.length;i++){const x=Math.sin((i+1)*12.9898+rows*78.233)*43758.5453;out[i]=((x-Math.floor(x))*2-1)*scale}
  return out;
}
function normalize(rows){
  const mean=new Float64Array(INPUT_DIM),std=new Float64Array(INPUT_DIM);
  for(const row of rows)for(let j=0;j<INPUT_DIM;j++)mean[j]+=row.x[j]/rows.length;
  for(const row of rows)for(let j=0;j<INPUT_DIM;j++)std[j]+=(row.x[j]-mean[j])**2/rows.length;
  for(let j=0;j<INPUT_DIM;j++)std[j]=Math.sqrt(std[j])||1;
  return {mean:Array.from(mean),std:Array.from(std)};
}
function softmax(logits){
  const max=Math.max(...logits),exps=logits.map(x=>Math.exp(clamp(x-max,-60,0))),sum=exps.reduce((a,b)=>a+b,0);
  return exps.map(x=>x/sum);
}
function forward(x,model){
  const {mean,std}=model.normalization; const {w1,b1,w2,b2}=model;
  const norm=x.map((v,i)=>(v-mean[i])/std[i]),h=new Float64Array(HIDDEN);
  for(let j=0;j<HIDDEN;j++){let z=b1[j];for(let i=0;i<INPUT_DIM;i++)z+=w1[j*INPUT_DIM+i]*norm[i];h[j]=Math.tanh(z)}
  const logits=model.labels.map((_,k)=>{let z=b2[k];for(let j=0;j<HIDDEN;j++)z+=w2[k*HIDDEN+j]*h[j];return z});
  return {norm,h,prob:softmax(logits)};
}
function compile(manifest,featureRecords){
  const checked=validateCorpusManifest(manifest);
  if(!checked.ok){const e=new Error("DH-39 manifest validation failed; DH-46 training refused");e.validation=checked;throw e}
  if(!Array.isArray(featureRecords))throw new TypeError("FEATURE_RECORDS_ARRAY_REQUIRED");
  const byId=new Map();
  for(const r of featureRecords){
    if(!r||typeof r.sampleId!=="string"||!/^[a-f0-9]{64}$/i.test(r.audioSha256??"")||!Array.isArray(r.frames))throw new TypeError("INVALID_DH42_FEATURE_RECORD");
    if(byId.has(r.sampleId))throw new Error("DUPLICATE_FEATURE_SAMPLE_ID");
    byId.set(r.sampleId,r);
  }
  const rows=[],sourceSampleIds=[],sourceAudioSha256=[];
  for(const sample of manifest.samples){
    if(sample.annotation.status!=="approved")continue;
    if(sample.rights.consentConfirmed!==true||!String(sample.rights.usageScope).toLowerCase().includes("training"))continue;
    const record=byId.get(sample.sampleId);
    if(!record)throw new Error("MISSING_DH42_FEATURE_RECORD:"+sample.sampleId);
    if(record.audioSha256.toLowerCase()!==sample.audio.sha256.toLowerCase())throw new Error("DH42_AUDIO_HASH_MISMATCH:"+sample.sampleId);
    if(!record.frames.length)throw new Error("EMPTY_DH42_FEATURE_FRAMES:"+sample.sampleId);
    const frames=record.frames.map(f=>({centerMs:Number(f.centerMs),x:frameVector(f)}));
    if(frames.some(f=>!finite(f.centerMs)||f.centerMs<0||f.centerMs>sample.audio.durationMs))throw new Error("DH42_FRAME_TIME_OUT_OF_RANGE");
    const sorted=frames.slice().sort((a,b)=>a.centerMs-b.centerMs);
    for(let i=1;i<sorted.length;i++)if(sorted[i].centerMs<=sorted[i-1].centerMs)throw new Error("DH42_FRAME_TIMES_NOT_STRICTLY_INCREASING");
    const units=sample.annotation.units.filter(u=>typeof u.phone==="string"&&u.phone.trim());
    let labelled=0;
    for(let i=0;i<sorted.length;i++){
      const t=sorted[i].centerMs;
      const matches=units.filter(u=>t>=u.startMs&&t<u.endMs);
      if(matches.length>1)throw new Error("OVERLAPPING_PHONE_LABELS:"+sample.sampleId);
      if(matches.length===1){rows.push({x:contextVector(sorted.map(f=>f.x),i),label:matches[0].phone.trim()});labelled++}
    }
    if(!labelled)throw new Error("NO_LABELLED_DH42_FRAMES:"+sample.sampleId);
    sourceSampleIds.push(sample.sampleId);sourceAudioSha256.push(sample.audio.sha256.toLowerCase());
  }
  if(!rows.length)throw new Error("NO_APPROVED_RIGHTS_CLEARED_ACOUSTIC_TRAINING_FRAMES");
  return {rows,sourceSampleIds,sourceAudioSha256};
}

export function trainDH46FromManifest(manifest,featureRecords,options={}){
  const epochs=options.epochs??30,learningRate=options.learningRate??0.015;
  if(!Number.isInteger(epochs)||epochs<1||epochs>300)throw new RangeError("EPOCHS_MUST_BE_1_TO_300");
  if(!finite(learningRate)||learningRate<=0||learningRate>0.2)throw new RangeError("LEARNING_RATE_INVALID");
  const compiled=compile(manifest,featureRecords),labels=[...new Set(compiled.rows.map(r=>r.label))].sort();
  if(labels.length<2)throw new Error("DH46_REQUIRES_AT_LEAST_TWO_PHONE_CLASSES");
  const labelIndex=new Map(labels.map((x,i)=>[x,i])),stats=normalize(compiled.rows);
  const model={schema:DH46_MODEL_SCHEMA,engine:"AIVAULT_NATIVE_CPU_MLP",version:"0.1.0",
    architecture:{type:"context-window-mlp",inputDimension:INPUT_DIM,hiddenDimension:HIDDEN,outputClasses:labels.length,activation:"tanh",loss:"softmax-cross-entropy"},
    labels,normalization:stats,w1:Array.from(randWeights(HIDDEN,INPUT_DIM,Math.sqrt(2/INPUT_DIM))),
    b1:Array(HIDDEN).fill(0),w2:Array.from(randWeights(labels.length,HIDDEN,Math.sqrt(2/HIDDEN))),
    b2:Array(labels.length).fill(0),
    training:{frames:compiled.rows.length,epochs,learningRate,source:"approved-aivault-dh39-plus-dh42",
      sourceSampleIds:compiled.sourceSampleIds,sourceAudioSha256:compiled.sourceAudioSha256},
    limitations:["Frame-level phone classifier only; no transcript decoding or CTC.","Requires externally supplied DH-42 frames and reviewed DH-39 phone intervals.","Probabilities are not calibrated.","Speech/singing domain generalization is NOT VERIFIED."]};
  for(let epoch=0;epoch<epochs;epoch++){
    for(const row of compiled.rows){
      const pass=forward(row.x,model),target=labelIndex.get(row.label),delta=pass.prob.slice();
      delta[target]-=1;
      const oldW2=model.w2.slice(),dh=new Float64Array(HIDDEN);
      for(let k=0;k<labels.length;k++)for(let j=0;j<HIDDEN;j++)dh[j]+=delta[k]*oldW2[k*HIDDEN+j];
      for(let k=0;k<labels.length;k++){for(let j=0;j<HIDDEN;j++)model.w2[k*HIDDEN+j]-=learningRate*delta[k]*pass.h[j];model.b2[k]-=learningRate*delta[k]}
      for(let j=0;j<HIDDEN;j++){const dz=dh[j]*(1-pass.h[j]**2);for(let i=0;i<INPUT_DIM;i++)model.w1[j*INPUT_DIM+i]-=learningRate*dz*pass.norm[i];model.b1[j]-=learningRate*dz}
    }
  }
  return model;
}
export function inferDH46Frame(model,frame,previousFrame=null,nextFrame=null){
  if(!model||model.schema!==DH46_MODEL_SCHEMA||!Array.isArray(model.labels)||!Array.isArray(model.w1))throw new TypeError("INVALID_DH46_MODEL");
  const current=frameVector(frame),left=previousFrame?frameVector(previousFrame):Array(BASE_DIM).fill(0),right=nextFrame?frameVector(nextFrame):Array(BASE_DIM).fill(0);
  const x=[...left,...current,...right],pass=forward(x,model);
  const ranked=model.labels.map((label,i)=>({phone:label,score:Number(pass.prob[i].toFixed(6))})).sort((a,b)=>b.score-a.score||a.phone.localeCompare(b.phone));
  return {schema:"aivault.dh46.frame-prediction.v1",phone:ranked[0].phone,score:ranked[0].score,candidates:ranked};
}
