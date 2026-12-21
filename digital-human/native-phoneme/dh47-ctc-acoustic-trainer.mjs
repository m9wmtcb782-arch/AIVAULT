/**
 * DH-47 CPU CTC-trained linear acoustic model.
 * A trainable affine frame projection optimized end-to-end with DH-46 CTC gradients.
 * This is not a deep neural network or singing-validated recognizer.
 */
import {validateCorpusManifest} from "./dh39-corpus-schema.mjs";
import {ctcLossAndGradient} from "./dh46-ctc-cpu-core.mjs";

export const DH47_MODEL_SCHEMA="aivault.dh47.ctc-linear-acoustic-model.v1";
const finiteVector=(v,n)=>Array.isArray(v)&&v.length===n&&v.every(Number.isFinite);
function softmax(row){
 const m=Math.max(...row),ex=row.map(x=>Math.exp(x-m)),z=ex.reduce((a,b)=>a+b,0);
 return ex.map(x=>x/z);
}
function logitRows(model,frames){
 return frames.map(frame=>{
  if(!finiteVector(frame.features,model.dimension))throw new TypeError("DH-47 feature dimension mismatch");
  const x=frame.features.map((v,j)=>(v-model.mean[j])/model.scale[j]);
  return model.labels.map((_,k)=>model.bias[k]+model.weights[k].reduce((s,w,j)=>s+w*x[j],0));
 });
}
function validateFeatureSet(sample,fs){
 if(!fs||fs.sampleId!==sample.sampleId||fs.audioSha256!==sample.audio.sha256||
    fs.featureSchema!=="dh42-mel-rms-centroid-flux-f0-v1"||!Array.isArray(fs.frames)||!fs.frames.length)
  throw new Error("DH-47 feature provenance or schema mismatch: "+sample.sampleId);
 let last=-1,dimension=null;
 for(const frame of fs.frames){
  if(!Number.isFinite(frame.timeMs)||frame.timeMs<0||frame.timeMs<last||frame.timeMs>sample.audio.durationMs)
   throw new TypeError("Invalid or unordered DH-47 feature timestamp");
  last=frame.timeMs;
  if(!Array.isArray(frame.features)||!frame.features.length||!frame.features.every(Number.isFinite))
   throw new TypeError("Invalid DH-47 feature vector");
  dimension??=frame.features.length;
  if(frame.features.length!==dimension)throw new TypeError("Inconsistent DH-47 feature dimensions");
 }
 return dimension;
}
function validateOptions(options){
 const epochs=options.epochs??100,learningRate=options.learningRate??0.08,l2=options.l2??0.0001,gradientClip=options.gradientClip??5;
 if(!Number.isInteger(epochs)||epochs<1||epochs>2000)throw new RangeError("epochs must be 1..2000");
 if(!Number.isFinite(learningRate)||learningRate<=0||learningRate>1)throw new RangeError("learningRate must be in (0,1]");
 if(!Number.isFinite(l2)||l2<0||l2>1)throw new RangeError("l2 must be in [0,1]");
 if(!Number.isFinite(gradientClip)||gradientClip<=0||gradientClip>1000)throw new RangeError("gradientClip must be in (0,1000]");
 return {epochs,learningRate,l2,gradientClip};
}
function greedyDecode(frameLogits,blankIndex=0){
 const path=frameLogits.map(row=>row.indexOf(Math.max(...row)));
 const phones=[];let previous=blankIndex;
 for(const index of path){if(index!==blankIndex&&index!==previous)phones.push(index);previous=index;}
 return phones;
}

/** Train from approved, consented DH-39 sequences; annotation intervals provide ordered phone targets. */
export function trainDH47CtcLinearModel(manifest,featureSets,options={}){
 const checked=validateCorpusManifest(manifest);
 if(!checked.ok){const e=new Error("DH-39 validation failed; DH-47 training refused");e.validation=checked;throw e;}
 if(!Array.isArray(featureSets))throw new TypeError("featureSets must be an array");
 const featureMap=new Map(featureSets.map(x=>[x?.sampleId,x]));
 if(featureMap.size!==featureSets.length)throw new Error("Duplicate DH-47 feature sampleId");
 const approved=manifest.samples.filter(s=>s.annotation.status==="approved"&&s.rights.consentConfirmed===true&&/training/i.test(s.rights.usageScope));
 if(!approved.length)throw new Error("No approved, consented DH-47 training samples");
 const sequences=approved.map(sample=>{
  if(!sample.annotation.units.length)throw new Error("Approved sample has no phone sequence: "+sample.sampleId);
  const fs=featureMap.get(sample.sampleId);
  const dimension=validateFeatureSet(sample,fs);
  const phones=sample.annotation.units.map(u=>u.phone.trim());
  if(phones.some(x=>!x))throw new Error("Empty target phone label");
  const frames=fs.frames.map(f=>({timeMs:f.timeMs,features:f.features}));
  const minimum=phones.length+phones.slice(1).filter((x,i)=>x===phones[i]).length;
  if(frames.length<minimum)throw new RangeError("Insufficient feature frames for CTC target: "+sample.sampleId);
  return {sample,fs,frames,phones,dimension};
 });
 const dimension=sequences[0].dimension;
 if(sequences.some(s=>s.dimension!==dimension))throw new Error("Training sequences have inconsistent feature dimensions");
 const labels=[...new Set(sequences.flatMap(s=>s.phones))].sort();
 const blankIndex=0,classes=["<blank>",...labels],classIndex=new Map(classes.map((x,i)=>[x,i]));
 const mean=Array(dimension).fill(0),variance=Array(dimension).fill(0),all=sequences.flatMap(s=>s.frames);
 for(const f of all)for(let j=0;j<dimension;j++)mean[j]+=f.features[j]/all.length;
 for(const f of all)for(let j=0;j<dimension;j++)variance[j]+=(f.features[j]-mean[j])**2/all.length;
 const scale=variance.map(v=>Math.sqrt(v)||1);
 const {epochs,learningRate,l2,gradientClip}=validateOptions(options);
 const weights=classes.map((_,k)=>Array.from({length:dimension},(_,j)=>Math.sin((k+1)*(j+1)*1.618)*0.005));
 const bias=classes.map(()=>0),lossHistory=[];
 for(let epoch=0;epoch<epochs;epoch++){
  let epochLoss=0;
  for(const sequence of sequences){
   const normalized=sequence.frames.map(f=>({timeMs:f.timeMs,features:f.features.map((v,j)=>(v-mean[j])/scale[j])}));
   const logits=logitRows({dimension,mean:Array(dimension).fill(0),scale:Array(dimension).fill(1),labels:classes,weights,bias},normalized);
   const target=sequence.phones.map(p=>classIndex.get(p));
   const result=ctcLossAndGradient(logits,target,{blankIndex});
   epochLoss+=result.loss;
   const gradW=classes.map(()=>Array(dimension).fill(0)),gradB=classes.map(()=>0);
   for(let t=0;t<normalized.length;t++)for(let k=0;k<classes.length;k++){
    const g=result.gradients[t][k];
    gradB[k]+=g;
    for(let j=0;j<dimension;j++)gradW[k][j]+=g*normalized[t].features[j];
   }
   for(let k=0;k<classes.length;k++){
    const norm=Math.sqrt(gradB[k]**2+gradW[k].reduce((s,g)=>s+g*g,0));
    const factor=norm>gradientClip?gradientClip/norm:1;
    bias[k]-=learningRate*gradB[k]*factor;
    for(let j=0;j<dimension;j++)weights[k][j]-=learningRate*(gradW[k][j]*factor+l2*weights[k][j]);
   }
  }
  lossHistory.push(epochLoss/sequences.length);
 }
 const greedyDiagnostics=sequences.map(sequence=>{
  const normalized=sequence.frames.map(f=>({timeMs:f.timeMs,features:f.features.map((v,j)=>(v-mean[j])/scale[j])}));
  const logits=logitRows({dimension,mean:Array(dimension).fill(0),scale:Array(dimension).fill(1),labels:classes,weights,bias},normalized);
  const path=logits.map(row=>row.indexOf(Math.max(...row)));
  const predictedPhones=greedyDecode(logits,blankIndex).map(i=>classes[i]);
  const blankFrames=path.filter(i=>i===blankIndex).length;
  return {sampleId:sequence.sample.sampleId,targetPhones:sequence.phones,predictedPhones,
   frameCount:path.length,blankFrames,blankFrameRatio:blankFrames/path.length,
   exactSequenceMatch:predictedPhones.length===sequence.phones.length&&predictedPhones.every((p,i)=>p===sequence.phones[i])};
 });
 return {schema:DH47_MODEL_SCHEMA,engine:"AIVAULT_DH47_CTC_LINEAR_CPU",version:"0.1.0",
  architecture:"standardized-frame-affine-projection-ctc-v1",dimension,labels:classes,blankIndex,
  mean,scale,weights,bias,training:{epochs,sampleIds:sequences.map(s=>s.sample.sampleId).sort(),
   sourceAudioSha256:sequences.map(s=>s.sample.audio.sha256).sort(),frames:all.length,
   sequences:sequences.length,modes:[...new Set(sequences.map(s=>s.sample.recording.mode))].sort(),
   lossHistory,finalLoss:lossHistory.at(-1),greedyDiagnostics}};
}

/** Greedy CTC inference over supplied DH-42 feature frames. */
export function inferDH47CtcLinearModel(model,featureSet){
 if(!model||model.schema!==DH47_MODEL_SCHEMA||!Array.isArray(model.labels)||model.labels[model.blankIndex]!=="<blank>"||
    !Array.isArray(model.weights)||model.weights.length!==model.labels.length||!finiteVector(model.mean,model.dimension)||
    !finiteVector(model.scale,model.dimension)||!model.scale.every(x=>x>0)||model.weights.some(w=>!finiteVector(w,model.dimension))||
    !finiteVector(model.bias,model.labels.length))throw new TypeError("Invalid DH-47 model");
 if(!featureSet||!Array.isArray(featureSet.frames)||!featureSet.frames.length)throw new TypeError("DH-42 feature frames required");
 const logits=logitRows(model,featureSet.frames),path=greedyDecode(logits,model.blankIndex);
 const phones=path.map(i=>model.labels[i]);
 return {engine:model.engine,decoder:"ctc-greedy",phones,frameCount:logits.length,
  framePredictions:logits.map((row,i)=>({timeMs:featureSet.frames[i].timeMs,phone:model.labels[row.indexOf(Math.max(...row))],
   scores:softmax(row)}))};
}
