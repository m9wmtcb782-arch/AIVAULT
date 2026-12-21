/**
 * DH-66 AIVAULT-owned CPU CTC frame-MLP trainer.
 * Trains from human-reviewed phone sequences without frame-level phone times.
 * Uses DH-65 CTC gradients; no external weights or paid services.
 */
import { computeDh65CtcLossAndGradient } from "./dh65-ctc-core.mjs";
const finite = Number.isFinite;
function assert(ok, code, Type = TypeError) { if (!ok) throw new Type(code); }
function hash32(text) { let h=2166136261; for(let i=0;i<text.length;i++){h^=text.charCodeAt(i);h=Math.imul(h,16777619)} return h>>>0; }
function rng(seed) { let x=seed>>>0||1; return ()=>{x^=x<<13;x^=x>>>17;x^=x<<5;return (x>>>0)/4294967296}; }
function shuffle(a, random) { const out=a.slice(); for(let i=out.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[out[i],out[j]]=[out[j],out[i]]} return out; }
function softmax(logits) { const m=Math.max(...logits),e=logits.map(v=>Math.exp(v-m)),z=e.reduce((a,b)=>a+b,0);return e.map(v=>v/z); }
function validateCorpus(samples) {
  assert(Array.isArray(samples)&&samples.length>=3,"AT_LEAST_THREE_SEQUENCE_SAMPLES_REQUIRED");
  const ids=new Set(), speakers=new Set(), audioOwners=new Map();
  let dim=null, inventoryKey=null, featureKey=null;
  const rows=[];
  for(const sample of samples){
    assert(sample?.schemaVersion==="1.0.0"&&sample.method==="DH66_REVIEWED_SEQUENCE_SAMPLE","DH66_SAMPLE_SCHEMA_INVALID");
    assert(sample.rightsGate==="PASSED_DECLARATIONS_ONLY"&&sample.annotationGate==="APPROVED_HUMAN_SEQUENCE","DH66_TRAINING_GATES_REQUIRED");
    assert(typeof sample.sampleId==="string"&&sample.sampleId.trim()&&!ids.has(sample.sampleId),"DH66_SAMPLE_ID_INVALID");ids.add(sample.sampleId);
    assert(typeof sample.speakerId==="string"&&sample.speakerId.trim(),"DH66_SPEAKER_ID_REQUIRED");speakers.add(sample.speakerId);
    assert(/^[a-f0-9]{64}$/i.test(sample.sourceAudioSha256||""),"DH66_AUDIO_HASH_REQUIRED");
    const h=sample.sourceAudioSha256.toLowerCase(), owner=audioOwners.get(h);
    assert(owner===undefined||owner===sample.speakerId,"DH66_AUDIO_HASH_CROSSES_SPEAKERS");audioOwners.set(h,sample.speakerId);
    const f=sample.featureSpec;
    assert(f&&f.type==="DH49_CONTEXT_LOG_MEL"&&Number.isInteger(f.dimension)&&f.dimension>=8&&
      Number.isInteger(f.baseMelBins)&&f.baseMelBins>=8&&Number.isInteger(f.contextRadius)&&f.contextRadius>=1&&
      ["replicate","zero"].includes(f.edgeMode)&&finite(f.frameMs)&&finite(f.hopMs)&&finite(f.sampleRate),"DH66_FEATURE_SPEC_INVALID");
    const key=JSON.stringify(f);
    if(featureKey===null)featureKey=key;assert(featureKey===key,"DH66_FEATURE_CONTRACT_MISMATCH");
    if(dim===null)dim=f.dimension;assert(dim===f.dimension,"DH66_FEATURE_DIMENSION_MISMATCH");
    const inv=sample.phoneInventory;
    assert(Array.isArray(inv)&&inv.length>=2&&inv.length<=256&&inv.every(x=>typeof x==="string"&&x.trim())&&new Set(inv).size===inv.length,"DH66_PHONE_INVENTORY_INVALID");
    const ik=JSON.stringify(inv);if(inventoryKey===null)inventoryKey=ik;assert(inventoryKey===ik,"DH66_PHONE_INVENTORY_MISMATCH");
    assert(Array.isArray(sample.frames)&&sample.frames.length>0&&sample.frames.length<=6000,"DH66_FRAMES_INVALID");
    assert(Array.isArray(sample.phoneIds)&&sample.phoneIds.length>0&&sample.phoneIds.length<=240,"DH66_PHONE_SEQUENCE_INVALID");
    assert(sample.phoneIds.every(id=>Number.isInteger(id)&&id>=0&&id<inv.length),"DH66_PHONE_SEQUENCE_ID_INVALID");
    const minFrames=sample.phoneIds.length+sample.phoneIds.reduce((n,id,i)=>n+(i>0&&id===sample.phoneIds[i-1]?1:0),0);
    assert(sample.frames.length>=minFrames,"DH66_SEQUENCE_TOO_SHORT");
    for(const frame of sample.frames)assert(Array.isArray(frame.features)&&frame.features.length===dim&&frame.features.every(finite),"DH66_FEATURE_FRAME_INVALID");
    rows.push(sample);
  }
  assert(speakers.size>=3,"DH66_THREE_SPEAKER_SPLIT_REQUIRED");
  return {rows,speakers:[...speakers],featureDim:dim,phoneInventory:JSON.parse(inventoryKey),featureSpec:JSON.parse(featureKey)};
}
function splitBySpeaker(samples,{seed=6601,trainRatio=.7,validationRatio=.15}={}){
  const data=validateCorpus(samples);
  assert(finite(trainRatio)&&finite(validationRatio)&&trainRatio>0&&validationRatio>0&&trainRatio+validationRatio<1,"DH66_SPLIT_RATIOS_INVALID",RangeError);
  const speakers=data.speakers.slice().sort((a,b)=>hash32(seed+":"+a)-hash32(seed+":"+b)||a.localeCompare(b));
  const trainEnd=Math.min(speakers.length-2,Math.max(1,Math.floor(speakers.length*trainRatio)));
  const valCount=Math.min(speakers.length-trainEnd-1,Math.max(1,Math.floor(speakers.length*validationRatio)));
  const train=speakers.slice(0,trainEnd),validation=speakers.slice(trainEnd,trainEnd+valCount),test=speakers.slice(trainEnd+valCount);
  const assign=set=>data.rows.filter(s=>set.includes(s.speakerId));
  return {train:assign(train),validation:assign(validation),test:assign(test),speakers:{train,validation,test},seed};
}
function normalizeStats(samples,dim){
  const mean=new Array(dim).fill(0),scale=new Array(dim).fill(0);let n=0;
  for(const s of samples)for(const f of s.frames){n++;for(let j=0;j<dim;j++)mean[j]+=f.features[j]}
  for(let j=0;j<dim;j++)mean[j]/=n;
  for(const s of samples)for(const f of s.frames)for(let j=0;j<dim;j++)scale[j]+=(f.features[j]-mean[j])**2;
  for(let j=0;j<dim;j++)scale[j]=Math.sqrt(scale[j]/n)||1;
  return {mean,scale};
}
function normalize(x,stats){return x.map((v,i)=>Math.max(-8,Math.min(8,(v-stats.mean[i])/stats.scale[i])))}
function init(rows,cols,random,fanIn){const lim=Math.sqrt(6/(fanIn+rows));return Array.from({length:rows},()=>Array.from({length:cols},()=>((random()*2)-1)*lim))}
function forwardSequence(sample,model){
  const hidden=[],logits=[];
  for(const frame of sample.frames){
    const x=normalize(frame.features,model.normalization);
    const h=model.w1.map((w,i)=>Math.max(0,w.reduce((s,v,j)=>s+v*x[j],model.b1[i])));
    const z=model.wOut.map((w,i)=>w.reduce((s,v,j)=>s+v*h[j],model.bOut[i]));
    hidden.push({x,h});logits.push(z);
  }
  return {hidden,logits};
}
function runSequence(sample,model,update,learningRate){
  const {hidden,logits}=forwardSequence(sample,model);
  const ctc=computeDh65CtcLossAndGradient({logits,labels:sample.phoneIds,blankId:model.blankId});
  if(update){
    const dW=Array.from({length:model.classCount},()=>new Array(model.hiddenSize).fill(0)),dB=new Array(model.classCount).fill(0);
    const dHidden=Array.from({length:hidden.length},()=>new Array(model.hiddenSize).fill(0));
    const inv=1/hidden.length;
    for(let t=0;t<hidden.length;t++)for(let c=0;c<model.classCount;c++){
      const g=ctc.gradients[t][c]*inv;dB[c]+=g;
      for(let j=0;j<model.hiddenSize;j++){dW[c][j]+=g*hidden[t].h[j];dHidden[t][j]+=g*model.wOut[c][j]}
    }
    for(let c=0;c<model.classCount;c++){model.bOut[c]-=learningRate*dB[c];for(let j=0;j<model.hiddenSize;j++)model.wOut[c][j]-=learningRate*dW[c][j]}
    for(let t=0;t<hidden.length;t++)for(let j=0;j<model.hiddenSize;j++){
      if(hidden[t].h[j]<=0)continue;
      const g=dHidden[t][j];
      model.b1[j]-=learningRate*g;
      for(let k=0;k<model.inputDim;k++)model.w1[j][k]-=learningRate*g*hidden[t].x[k];
    }
  }
  return ctc.loss;
}
function evaluate(samples,model){
  let loss=0,frames=0,sequences=0;
  for(const sample of samples){loss+=runSequence(sample,model,false,0);frames+=sample.frames.length;sequences++}
  return {sequences,frames,meanCtcLoss:sequences?loss/sequences:null};
}
export function trainDh66CtcModel(compiledSamples,options={}){
  const split=splitBySpeaker(compiledSamples,options.split);
  assert(split.train.length&&split.validation.length&&split.test.length,"DH66_EMPTY_DATA_SPLIT");
  const hiddenSize=options.hiddenSize??48,epochs=options.epochs??20,learningRate=options.learningRate??.01;
  assert(Number.isInteger(hiddenSize)&&hiddenSize>=4&&hiddenSize<=256,"DH66_HIDDEN_SIZE_INVALID",RangeError);
  assert(Number.isInteger(epochs)&&epochs>=1&&epochs<=300,"DH66_EPOCHS_INVALID",RangeError);
  assert(finite(learningRate)&&learningRate>0&&learningRate<=.1,"DH66_LEARNING_RATE_INVALID",RangeError);
  const dim=split.train[0].featureSpec.dimension,inventory=split.train[0].phoneInventory,stats=normalizeStats(split.train,dim);
  const random=rng(options.seed??6601),classCount=inventory.length+1;
  const model={architecture:"AIVAULT_DH66_CTC_FRAME_MLP_V1",inputDim:dim,hiddenSize,classCount,phoneCount:inventory.length,
    blankId:inventory.length,phoneInventory:inventory.slice(),featureSpec:split.train[0].featureSpec,
    normalization:stats,w1:init(hiddenSize,dim,random,dim),b1:new Array(hiddenSize).fill(0),
    wOut:init(classCount,hiddenSize,random,hiddenSize),bOut:new Array(classCount).fill(0),trainedEpochs:0};
  const history=[];
  for(let epoch=0;epoch<epochs;epoch++){
    let trainLoss=0;for(const sample of shuffle(split.train,random))trainLoss+=runSequence(sample,model,true,learningRate);
    model.trainedEpochs=epoch+1;
    history.push({epoch:epoch+1,trainMeanCtcLoss:trainLoss/split.train.length,validation:evaluate(split.validation,model)});
  }
  return {
    model,metrics:{train:evaluate(split.train,model),validation:evaluate(split.validation,model),test:evaluate(split.test,model)},
    history,splitManifest:{seed:split.seed,speakers:split.speakers,leakageChecked:true},
    provenance:{sampleIds:compiledSamples.map(s=>s.sampleId),sourceAudioHashes:[...new Set(compiledSamples.map(s=>s.sourceAudioSha256.toLowerCase()))],
      rightsGate:"PASSED_DECLARATIONS_ONLY",realCorpusVerified:false},
    modelTraining:true,modelInference:true,deployment:false,
    limitations:["This is a small frame-wise MLP trained with CTC; it is not a recurrent or attention-based singing model.",
      "The caller must provide approved sequence labels and DH-49 context features; no frame-level phone times are required.",
      "Synthetic metrics do not establish real singing accuracy; held-out speaker evaluation on consented recordings is required.",
      "Rights and consent declarations are not independently legally verified.","No accompaniment separation, language model, tone head, or production decoder is included."]
  };
}
export async function createDh66CtcCheckpoint(trainingResult){
  assert(trainingResult?.model?.architecture==="AIVAULT_DH66_CTC_FRAME_MLP_V1","DH66_TRAINED_MODEL_REQUIRED");
  assert(globalThis.crypto?.subtle,"WEB_CRYPTO_SHA256_UNAVAILABLE");
  const payload={schemaVersion:"1.0.0",model:trainingResult.model,metrics:trainingResult.metrics,
    splitManifest:trainingResult.splitManifest,provenance:trainingResult.provenance,
    limitations:trainingResult.limitations,createdBy:"AIVAULT_DH66_CPU_CTC_TRAINER"};
  const bytes=new TextEncoder().encode(JSON.stringify(payload)),digest=await globalThis.crypto.subtle.digest("SHA-256",bytes);
  const checkpointSha256=[...new Uint8Array(digest)].map(v=>v.toString(16).padStart(2,"0")).join("");
  return {...payload,checkpointSha256,integrity:"SHA256_OF_CANONICAL_PAYLOAD"};
}
