/**
 * DH-49 CPU CTC acoustic MLP.
 * One tanh hidden layer, affine phone projection, CTC sequence loss and Adam updates.
 * No pretrained weights; no claim of speech/singing quality.
 */
import {validateCorpusManifest} from "./dh39-corpus-schema.mjs";
import {ctcLossAndGradient} from "./dh46-ctc-cpu-core.mjs";
export const DH49_MODEL_SCHEMA="aivault.dh49.ctc-mlp-acoustic-model.v1";
const finite=(a,n)=>Array.isArray(a)&&a.length===n&&a.every(Number.isFinite);
const sha=/^[a-f0-9]{64}$/i;
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
function softmax(row){const m=Math.max(...row),e=row.map(v=>Math.exp(v-m)),z=e.reduce((a,b)=>a+b,0);return e.map(v=>v/z);}
function greedy(logits,blank){const out=[];let prev=blank;for(const row of logits){const i=row.indexOf(Math.max(...row));if(i!==blank&&i!==prev)out.push(i);prev=i;}return out;}
function inspectSet(sample,fs){
 if(!fs||fs.sampleId!==sample.sampleId||fs.audioSha256!==sample.audio.sha256||fs.featureSchema!=="dh42-mel-rms-centroid-flux-f0-v1"||!Array.isArray(fs.frames)||!fs.frames.length)throw new Error("DH-49 feature provenance/schema mismatch");
 let d=null,last=-1;
 for(const f of fs.frames){if(!Number.isFinite(f.timeMs)||f.timeMs<last||f.timeMs<0||f.timeMs>sample.audio.durationMs)throw new TypeError("Invalid DH-49 frame timestamp");last=f.timeMs;
  if(!Array.isArray(f.features)||!f.features.length||!f.features.every(Number.isFinite))throw new TypeError("Invalid DH-49 frame features");
  d??=f.features.length;if(f.features.length!==d)throw new TypeError("Inconsistent DH-49 feature dimension");}
 return d;
}
function optionsOf(o){const x={epochs:o.epochs??120,hiddenSize:o.hiddenSize??32,learningRate:o.learningRate??0.003,beta1:o.beta1??0.9,beta2:o.beta2??0.999,epsilon:o.epsilon??1e-8,l2:o.l2??1e-5,gradientClip:o.gradientClip??5,batchSize:o.batchSize??4,shuffleSeed:o.shuffleSeed??17,lrDecay:o.lrDecay??0.995,minLearningRate:o.minLearningRate??0.0001};
 if(!Number.isInteger(x.epochs)||x.epochs<1||x.epochs>3000)throw new RangeError("epochs must be 1..3000");
 if(!Number.isInteger(x.hiddenSize)||x.hiddenSize<2||x.hiddenSize>256)throw new RangeError("hiddenSize must be 2..256");
 if(!Number.isFinite(x.learningRate)||x.learningRate<=0||x.learningRate>0.1)throw new RangeError("learningRate must be in (0,0.1]");
 if(!(x.beta1>=0&&x.beta1<1&&x.beta2>=0&&x.beta2<1&&x.epsilon>0&&x.l2>=0&&x.gradientClip>0))throw new RangeError("Invalid DH-49 optimizer options");
 if(!Number.isInteger(x.batchSize)||x.batchSize<1||x.batchSize>256)throw new RangeError("batchSize must be 1..256");
 if(!Number.isInteger(x.shuffleSeed)||!Number.isFinite(x.lrDecay)||x.lrDecay<=0||x.lrDecay>1||!Number.isFinite(x.minLearningRate)||x.minLearningRate<=0||x.minLearningRate>x.learningRate)throw new RangeError("Invalid DH-49 schedule/shuffle options");
 return x;
}
function forward(model,features){
 if(!finite(features,model.inputSize))throw new TypeError("DH-49 input feature dimension mismatch");
 const x=features.map((v,i)=>(v-model.mean[i])/model.scale[i]);
 const hidden=model.w1.map((row,j)=>Math.tanh(dot(row,x)+model.b1[j]));
 const logits=model.w2.map((row,k)=>dot(row,hidden)+model.b2[k]);
 return {x,hidden,logits};
}
function initMatrix(rows,cols,seedScale,offset){return Array.from({length:rows},(_,i)=>Array.from({length:cols},(_,j)=>Math.sin((i+1)*(j+1)*1.324717957+offset)*seedScale));}
function adamState(model){return {step:0,m:{w1:model.w1.map(r=>r.map(()=>0)),b1:model.b1.map(()=>0),w2:model.w2.map(r=>r.map(()=>0)),b2:model.b2.map(()=>0)},v:{w1:model.w1.map(r=>r.map(()=>0)),b1:model.b1.map(()=>0),w2:model.w2.map(r=>r.map(()=>0)),b2:model.b2.map(()=>0)}};}
function updateAdam(model,grad,state,opt){
 const entries=["w1","b1","w2","b2"];let norm2=0;
 for(const key of entries){const flat=grad[key].flat();for(const v of flat)norm2+=v*v;}
 const norm=Math.sqrt(norm2),clip=norm>opt.gradientClip?opt.gradientClip/norm:1;
 state.step++;const t=state.step,b1c=1-Math.pow(opt.beta1,t),b2c=1-Math.pow(opt.beta2,t);
 for(const key of entries){
  const p=model[key],g=grad[key],m=state.m[key],v=state.v[key];
  for(let i=0;i<p.length;i++){
   const width=Array.isArray(p[i])?p[i].length:1;
   for(let j=0;j<width;j++){
    const old=Array.isArray(p[i])?p[i][j]:p[i],raw=Array.isArray(g[i])?g[i][j]:g[i];
    const gg=raw*clip+(key==="w1"||key==="w2"?opt.l2*old:0);
    const mm=opt.beta1*(Array.isArray(m[i])?m[i][j]:m[i])+(1-opt.beta1)*gg;
    const vv=opt.beta2*(Array.isArray(v[i])?v[i][j]:v[i])+(1-opt.beta2)*gg*gg;
    if(Array.isArray(m[i])){m[i][j]=mm;v[i][j]=vv;p[i][j]=old-opt.learningRate*(mm/b1c)/(Math.sqrt(vv/b2c)+opt.epsilon);}
    else{m[i]=mm;v[i]=vv;p[i]=old-opt.learningRate*(mm/b1c)/(Math.sqrt(vv/b2c)+opt.epsilon);}
   }
  }
 }
}
function sequenceGradients(model,frames,target){
 const cache=frames.map(f=>forward(model,f.features));
 const result=ctcLossAndGradient(cache.map(x=>x.logits),target,{blankIndex:0});
 const grad={w1:model.w1.map(r=>r.map(()=>0)),b1:model.b1.map(()=>0),w2:model.w2.map(r=>r.map(()=>0)),b2:model.b2.map(()=>0)};
 for(let t=0;t<cache.length;t++){
  const {x,hidden}=cache[t],g=result.gradients[t],dh=Array(model.hiddenSize).fill(0);
  for(let k=0;k<model.labels.length;k++){grad.b2[k]+=g[k];for(let h=0;h<model.hiddenSize;h++){grad.w2[k][h]+=g[k]*hidden[h];dh[h]+=model.w2[k][h]*g[k];}}
  for(let h=0;h<model.hiddenSize;h++){const dz=dh[h]*(1-hidden[h]*hidden[h]);grad.b1[h]+=dz;for(let j=0;j<model.inputSize;j++)grad.w1[h][j]+=dz*x[j];}
 }
 return {loss:result.loss,grad};
}

function zeroLike(grad){return Object.fromEntries(Object.entries(grad).map(([k,v])=>[k,Array.isArray(v[0])?v.map(r=>r.map(()=>0)):v.map(()=>0)]));}
function addGradients(total,next){for(const key of Object.keys(total))for(let i=0;i<total[key].length;i++){
 if(Array.isArray(total[key][i]))for(let j=0;j<total[key][i].length;j++)total[key][i][j]+=next[key][i][j];
 else total[key][i]+=next[key][i];
}return total;}
function divideGradients(grad,n){for(const key of Object.keys(grad))for(let i=0;i<grad[key].length;i++){
 if(Array.isArray(grad[key][i]))for(let j=0;j<grad[key][i].length;j++)grad[key][i][j]/=n;
 else grad[key][i]/=n;
}return grad;}
function seededShuffle(length,seed,epoch){
 let state=(seed+Math.imul(epoch+1,0x6D2B79F5))>>>0;
 const rand=()=>{state=(state+0x6D2B79F5)>>>0;let t=state;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296;};
 const order=Array.from({length},(_,i)=>i);
 for(let i=order.length-1;i>0;i--){const j=Math.floor(rand()*(i+1));[order[i],order[j]]=[order[j],order[i]];}
 return order;
}
function diagnostics(model,sequences){return sequences.map(s=>{
 const logits=s.frames.map(f=>forward(model,f.features).logits),path=logits.map(r=>r.indexOf(Math.max(...r))),pred=greedy(logits,0),blank=path.filter(i=>i===0).length;
 const predicted=pred.map(i=>model.labels[i]);
 return {sampleId:s.sampleId,targetPhones:s.phones,predictedPhones:predicted,frameCount:path.length,blankFrames:blank,blankFrameRatio:blank/path.length,
  exactSequenceMatch:predicted.length===s.phones.length&&predicted.every((p,i)=>p===s.phones[i])};
});}
export function trainDH49CtcMlp(manifest,featureSets,rawOptions={}){
 const checked=validateCorpusManifest(manifest);if(!checked.ok){const e=new Error("DH-39 validation failed; DH-49 training refused");e.validation=checked;throw e;}
 if(!Array.isArray(featureSets))throw new TypeError("featureSets must be an array");
 const map=new Map(featureSets.map(x=>[x?.sampleId,x]));if(map.size!==featureSets.length)throw new Error("Duplicate DH-49 feature sampleId");
 const samples=manifest.samples.filter(s=>s.annotation.status==="approved"&&s.rights.consentConfirmed===true&&/training/i.test(s.rights.usageScope));
 if(!samples.length)throw new Error("No approved, consented DH-49 training samples");
 const sequences=samples.map(s=>{const fs=map.get(s.sampleId),d=inspectSet(s,fs),phones=s.annotation.units.map(u=>u.phone.trim());
  if(!phones.length||phones.some(p=>!p))throw new Error("Missing DH-49 phone target");
  const min=phones.length+phones.slice(1).filter((p,i)=>p===phones[i]).length;if(fs.frames.length<min)throw new RangeError("Insufficient DH-49 frames for CTC");
  return {sampleId:s.sampleId,sha256:s.audio.sha256,frames:fs.frames,phones,dimension:d};});
 const inputSize=sequences[0].dimension;if(sequences.some(s=>s.dimension!==inputSize))throw new Error("Inconsistent DH-49 input dimensions");
 const labels=["<blank>",...[...new Set(sequences.flatMap(s=>s.phones))].sort()],index=new Map(labels.map((p,i)=>[p,i]));
 const all=sequences.flatMap(s=>s.frames),mean=Array(inputSize).fill(0),variance=Array(inputSize).fill(0);
 for(const f of all)for(let j=0;j<inputSize;j++)mean[j]+=f.features[j]/all.length;
 for(const f of all)for(let j=0;j<inputSize;j++)variance[j]+=(f.features[j]-mean[j])**2/all.length;
 const scale=variance.map(v=>Math.sqrt(v)||1),opt=optionsOf(rawOptions),hiddenSize=opt.hiddenSize;
 const model={schema:DH49_MODEL_SCHEMA,engine:"AIVAULT_DH49_CTC_MLP_CPU",version:"0.1.0",architecture:"standardized-tanh-mlp-minibatch-ctc-v1",
  inputSize,hiddenSize,labels,blankIndex:0,mean,scale,w1:initMatrix(hiddenSize,inputSize,Math.sqrt(1/inputSize),.1),b1:Array(hiddenSize).fill(0),
  w2:initMatrix(labels.length,hiddenSize,Math.sqrt(1/hiddenSize),.7),b2:Array(labels.length).fill(0)};
 const state=adamState(model),lossHistory=[],epochLearningRates=[],batchCounts=[];
 for(let epoch=0;epoch<opt.epochs;epoch++){
  const learningRate=Math.max(opt.minLearningRate,opt.learningRate*Math.pow(opt.lrDecay,epoch));
  const epochOpt={...opt,learningRate},order=seededShuffle(sequences.length,opt.shuffleSeed,epoch);
  let total=0,batches=0;
  for(let start=0;start<order.length;start+=opt.batchSize){
   const batch=order.slice(start,start+opt.batchSize);let accumulated=null,batchLoss=0;
   for(const idx of batch){const s=sequences[idx],target=s.phones.map(p=>index.get(p)),result=sequenceGradients(model,s.frames,target);
    batchLoss+=result.loss;accumulated??=zeroLike(result.grad);addGradients(accumulated,result.grad);}
   divideGradients(accumulated,batch.length);
   total+=batchLoss;updateAdam(model,accumulated,state,epochOpt);batches++;
  }
  lossHistory.push(total/sequences.length);epochLearningRates.push(learningRate);batchCounts.push(batches);
 }
 model.training={epochs:opt.epochs,optimizer:"adam",batchSize:opt.batchSize,shuffleSeed:opt.shuffleSeed,shuffle:"deterministic-per-epoch",
  learningRateSchedule:{initial:opt.learningRate,decay:opt.lrDecay,floor:opt.minLearningRate,epochLearningRates},batchCounts,
  sampleIds:sequences.map(s=>s.sampleId).sort(),sourceAudioSha256:sequences.map(s=>s.sha256).sort(),
  frames:all.length,sequences:sequences.length,lossHistory,initialLoss:lossHistory[0],finalLoss:lossHistory.at(-1),greedyDiagnostics:diagnostics(model,sequences)};
 return model;
}
export function inferDH49CtcMlp(model,featureSet){
 if(!model||model.schema!==DH49_MODEL_SCHEMA||!Number.isInteger(model.inputSize)||!Number.isInteger(model.hiddenSize)||
  !Array.isArray(model.labels)||model.labels[0]!=="<blank>"||!finite(model.mean,model.inputSize)||!finite(model.scale,model.inputSize)||!model.scale.every(x=>x>0)||
  !Array.isArray(model.w1)||model.w1.length!==model.hiddenSize||model.w1.some(r=>!finite(r,model.inputSize))||!finite(model.b1,model.hiddenSize)||
  !Array.isArray(model.w2)||model.w2.length!==model.labels.length||model.w2.some(r=>!finite(r,model.hiddenSize))||!finite(model.b2,model.labels.length))
  throw new TypeError("Invalid DH-49 model tensors");
 if(!featureSet||!Array.isArray(featureSet.frames)||!featureSet.frames.length)throw new TypeError("DH-42 feature frames required");
 const logits=featureSet.frames.map(f=>forward(model,f.features).logits),phones=greedy(logits,model.blankIndex).map(i=>model.labels[i]);
 return {engine:model.engine,decoder:"ctc-greedy",phones,frameCount:logits.length,
  framePredictions:logits.map((r,i)=>({timeMs:featureSet.frames[i].timeMs,phone:model.labels[r.indexOf(Math.max(...r))],scores:softmax(r)}))};
}
