import { ctcLossAndGradient } from "./dh77-ctc-loss-gradient.mjs";
import { analyzePhoneErrors } from "./dh78-phone-error-analysis.mjs";

const finite=Number.isFinite;
const BLANK="__CTC_BLANK__";
function assert(ok,code,Type=TypeError){if(!ok)throw new Type(code);}
function hash32(s){let h=2166136261;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619);}return h>>>0;}
function rng(seed){let x=seed>>>0||1;return()=>{x^=x<<13;x^=x>>>17;x^=x<<5;return(x>>>0)/4294967296;};}
function shuffle(a,r){const x=a.slice();for(let i=x.length-1;i>0;i--){const j=Math.floor(r()*(i+1));[x[i],x[j]]=[x[j],x[i]];}return x;}
function softmax(z){const m=Math.max(...z),e=z.map(v=>Math.exp(v-m)),s=e.reduce((a,b)=>a+b,0);return e.map(v=>v/s);}
function logSoftmax(z){const m=Math.max(...z),lse=m+Math.log(z.reduce((s,v)=>s+Math.exp(v-m),0));return z.map(v=>v-lse);}
function normalizeRows(rows,stats){return rows.map(x=>x.map((v,i)=>Math.max(-8,Math.min(8,(v-stats.mean[i])/stats.scale[i]))));}
function validate(samples){
 assert(Array.isArray(samples)&&samples.length>=3,"CTC_SAMPLES_REQUIRED");
 const ids=new Set(), speakers=new Set(), hashes=new Map();
 let dim=null, inventory=null, featureSpec=null;
 for(const s of samples){
  assert(s?.schemaVersion==="1.0.0","CTC_SAMPLE_SCHEMA_INVALID");
  assert(typeof s.sampleId==="string"&&s.sampleId.trim()&&!ids.has(s.sampleId),"CTC_SAMPLE_ID_INVALID");ids.add(s.sampleId);
  assert(typeof s.speakerId==="string"&&s.speakerId.trim(),"CTC_SPEAKER_REQUIRED");speakers.add(s.speakerId);
  assert(/^[a-f0-9]{64}$/i.test(s.sourceAudioSha256||""),"CTC_AUDIO_HASH_REQUIRED");
  const hash=s.sourceAudioSha256.toLowerCase(),owner=hashes.get(hash);
  assert(owner===undefined,
   owner&&owner.speakerId!==s.speakerId?"CTC_AUDIO_HASH_CROSSES_SPEAKERS":"CTC_DUPLICATE_AUDIO_CONTENT");
  hashes.set(hash,{speakerId:s.speakerId,sampleId:s.sampleId});
  assert(s.rightsGate==="PASSED_DECLARATIONS_ONLY"&&s.annotationGate==="APPROVED_HUMAN_SEQUENCE_ANNOTATION","CTC_HUMAN_SEQUENCE_ANNOTATION_REQUIRED");
  assert(s.audioUploaded===false&&s.trainingExecution==="LOCAL_IN_MEMORY","CTC_SAMPLE_FLAGS_INVALID");
  assert(s.featureSpec?.type==="DH49_DH42_DH45_CPU_46D"&&Number.isInteger(s.featureSpec.dimension)&&s.featureSpec.dimension>=8,"CTC_FEATURE_SPEC_INVALID");
  const fs=s.featureSpec;
  assert(fs.type==="DH49_DH42_DH45_CPU_46D"&&fs.dimension===46&&fs.melBins===40,"CTC_FEATURE_PIPELINE_INVALID");
  assert(fs.sampleRate===16000&&fs.frameMs===25&&fs.hopMs===10&&fs.nfft===512,"CTC_FEATURE_TIMING_INVALID");
  assert(fs.minF0Hz===65&&fs.maxF0Hz===800&&fs.minMelHz===40&&fs.maxMelHz===8000,"CTC_FEATURE_RANGE_INVALID");
  assert(fs.vectorVersion==="DH49_FEATURE_VECTOR_V1"&&fs.algorithm==="DH42_HANN_STFT_TRIANGULAR_MEL_LOG1P","CTC_FEATURE_ALGORITHM_INVALID");
  const normalizedSpec={type:fs.type,dimension:fs.dimension,melBins:fs.melBins,sampleRate:fs.sampleRate,frameMs:fs.frameMs,hopMs:fs.hopMs,nfft:fs.nfft,minF0Hz:fs.minF0Hz,maxF0Hz:fs.maxF0Hz,minMelHz:fs.minMelHz,maxMelHz:fs.maxMelHz,vectorVersion:fs.vectorVersion,algorithm:fs.algorithm};
  const specJson=JSON.stringify(normalizedSpec);
  if(featureSpec===null)featureSpec=specJson;
  assert(featureSpec===specJson,"CTC_FEATURE_SPEC_MISMATCH");
  if(dim===null)dim=s.featureSpec.dimension;
  assert(dim===s.featureSpec.dimension,"CTC_FEATURE_DIMENSION_MISMATCH");
  assert(Array.isArray(s.phoneInventory)&&s.phoneInventory.length>=2&&s.phoneInventory.every(x=>typeof x==="string"&&x.trim())&&new Set(s.phoneInventory).size===s.phoneInventory.length,"CTC_PHONE_INVENTORY_INVALID");
  const inv=JSON.stringify(s.phoneInventory);if(inventory===null)inventory=inv;assert(inventory===inv,"CTC_PHONE_INVENTORY_MISMATCH");
  assert(Array.isArray(s.frames)&&s.frames.length>0&&s.frames.length<=4000,"CTC_FRAMES_INVALID");
  for(const row of s.frames)assert(Array.isArray(row)&&row.length===dim&&row.every(finite),"CTC_FEATURE_ROW_INVALID");
  assert(Array.isArray(s.targetPhoneIds)&&s.targetPhoneIds.length>0&&s.targetPhoneIds.every(x=>Number.isInteger(x)&&x>=0&&x<s.phoneInventory.length),"CTC_SEQUENCE_TARGET_INVALID");
  assert(s.frames.length>=s.targetPhoneIds.length+s.targetPhoneIds.slice(1).filter((x,i)=>x===s.targetPhoneIds[i]).length,"CTC_SEQUENCE_TOO_SHORT");
 }
 assert(speakers.size>=3,"CTC_NEEDS_THREE_SPEAKERS");
 return {dimension:dim,inventory:JSON.parse(inventory),featureSpec:JSON.parse(featureSpec),speakers:[...speakers]};
}
function split(samples,seed){
 const groups=validate(samples),sp=groups.speakers.slice().sort((a,b)=>hash32(seed+":"+a)-hash32(seed+":"+b)||a.localeCompare(b));
 const a=Math.min(sp.length-2,Math.max(1,Math.floor(sp.length*.7)));
 const b=Math.min(sp.length-a-1,Math.max(1,Math.floor(sp.length*.15)));
 const names={train:sp.slice(0,a),validation:sp.slice(a,a+b),test:sp.slice(a+b)};
 assert(names.train.length&&names.validation.length&&names.test.length,"CTC_SPLIT_EMPTY");
 return {groups,names,sets:Object.fromEntries(Object.entries(names).map(([k,v])=>[k,samples.filter(s=>v.includes(s.speakerId))]))};
}
export function evaluateDh78CorpusReadiness(splitData, {
 minSpeakersPerPartition=2, minSamplesPerSpeaker=2
}={}) {
 assert(Number.isInteger(minSpeakersPerPartition)&&minSpeakersPerPartition>=1&&minSpeakersPerPartition<=1000,
  "CTC_READINESS_MIN_SPEAKERS_INVALID",RangeError);
 assert(Number.isInteger(minSamplesPerSpeaker)&&minSamplesPerSpeaker>=1&&minSamplesPerSpeaker<=10000,
  "CTC_READINESS_MIN_RECORDINGS_INVALID",RangeError);
 const failures=[],partitions={};
 const allSamples=Object.values(splitData.sets).flat();
 const allIds=allSamples.map(s=>s.sampleId);
 const expectedIds=splitData.sets.train.concat(splitData.sets.validation,splitData.sets.test).map(s=>s.sampleId);
 const assignmentComplete=allIds.length===expectedIds.length&&new Set(expectedIds).size===expectedIds.length;
 assert(assignmentComplete,"CTC_READINESS_SAMPLE_ASSIGNMENT_INVALID");
 const speakerSets={};
 for(const name of ["train","validation","test"]){
  const counts=new Map();
  for(const sample of splitData.sets[name])counts.set(sample.speakerId,(counts.get(sample.speakerId)||0)+1);
  const speakerCounts=[...counts.entries()].map(([speakerId,recordings])=>({speakerId,recordings})).sort((a,b)=>a.speakerId.localeCompare(b.speakerId));
  const underSampled=speakerCounts.filter(x=>x.recordings<minSamplesPerSpeaker);
  partitions[name]={speakerCount:speakerCounts.length,recordingCount:splitData.sets[name].length,speakerCounts,underSampledSpeakers:underSampled.map(x=>x.speakerId)};
  if(speakerCounts.length<minSpeakersPerPartition)failures.push({code:"INSUFFICIENT_SPEAKERS",partition:name,actual:speakerCounts.length,required:minSpeakersPerPartition});
  if(underSampled.length)failures.push({code:"INSUFFICIENT_RECORDINGS_PER_SPEAKER",partition:name,speakers:underSampled.map(x=>x.speakerId),required:minSamplesPerSpeaker});
  speakerSets[name]=new Set(speakerCounts.map(x=>x.speakerId));
 }
 const speakerDisjoint=["train","validation","test"].every((a,i,arr)=>arr.slice(i+1).every(b=>[...speakerSets[a]].every(s=>!speakerSets[b].has(s))));
 assert(speakerDisjoint,"CTC_READINESS_SPEAKER_LEAKAGE");
 return Object.freeze({
  status:failures.length?"BLOCKED":"READY_FOR_EXPERIMENTAL_TRAINING_ONLY",
  policy:{minSpeakersPerPartition,minSamplesPerSpeaker},
  partitions,speakerDisjoint,allSamplesAssignedExactlyOnce:true,failures,
  rightsEvidence:"PASSED_DECLARATIONS_ONLY_IS_NOT_INDEPENDENT_LEGAL_VERIFICATION",
  modelTraining:false,modelInference:false,deployment:false,
  warning:"Passing this minimum guardrail does not establish representativeness, legal rights, or singing accuracy."
 });
}
function stats(samples,dim){
 const mean=new Array(dim).fill(0),variance=new Array(dim).fill(0);let n=0;
 for(const s of samples)for(const x of s.frames){n++;for(let j=0;j<dim;j++)mean[j]+=x[j];}
 for(let j=0;j<dim;j++)mean[j]/=n;
 for(const s of samples)for(const x of s.frames)for(let j=0;j<dim;j++)variance[j]+=(x[j]-mean[j])**2;
 return {mean,scale:variance.map(v=>Math.sqrt(v/n)||1)};
}
function init(rows,cols,r,fan){const lim=Math.sqrt(6/(rows+fan));return Array.from({length:rows},()=>Array.from({length:cols},()=>(r()*2-1)*lim));}
function forward(x,m){
 const hidden=[],pre=[];
 for(const row of x){const z=m.w1.map((w,i)=>w.reduce((s,v,j)=>s+v*row[j],m.b1[i]));pre.push(z);hidden.push(z.map(v=>Math.max(0,v)));}
 const logits=hidden.map(h=>m.wOut.map((w,i)=>w.reduce((s,v,j)=>s+v*h[j],m.bOut[i])));
 return {hidden,pre,logits};
}
function backwardAndUpdate(pass,grad,m,lr,l2,inputFrames,clipNorm){
 const dW1=m.w1.map(row=>row.map(()=>0)),dB1=new Array(m.hiddenSize).fill(0);
 const dWOut=m.wOut.map(row=>row.map(()=>0)),dBOut=new Array(m.classCount).fill(0);
 for(let t=0;t<pass.hidden.length;t++){
  const dh=new Array(m.hiddenSize).fill(0);
  for(let c=0;c<m.classCount;c++){
   const g=grad[t][c];dBOut[c]+=g;
   for(let j=0;j<m.hiddenSize;j++){dWOut[c][j]+=g*pass.hidden[t][j];dh[j]+=g*m.wOut[c][j];}
  }
  for(let j=0;j<m.hiddenSize;j++)if(pass.pre[t][j]>0){
   dB1[j]+=dh[j];
   for(let k=0;k<m.inputDim;k++)dW1[j][k]+=dh[j]*inputFrames[t][k];
  }
 }
 let normSquared=0;
 for(const group of [dW1,dWOut])for(const row of group)for(const v of row)normSquared+=v*v;
 for(const group of [dB1,dBOut])for(const v of group)normSquared+=v*v;
 const gradientNorm=Math.sqrt(normSquared);
 const clipScale=gradientNorm>clipNorm?clipNorm/gradientNorm:1;
 for(let c=0;c<m.classCount;c++){m.bOut[c]-=lr*dBOut[c]*clipScale;for(let j=0;j<m.hiddenSize;j++)m.wOut[c][j]-=lr*(dWOut[c][j]*clipScale+l2*m.wOut[c][j]);}
 for(let j=0;j<m.hiddenSize;j++){m.b1[j]-=lr*dB1[j]*clipScale;for(let k=0;k<m.inputDim;k++)m.w1[j][k]-=lr*(dW1[j][k]*clipScale+l2*m.w1[j][k]);}
 return {gradientNorm,clipScale};
}
function decodeGreedy(logits,blank){let out=[],prev=-1;for(const row of logits){let best=0;for(let i=1;i<row.length;i++)if(row[i]>row[best])best=i;if(best!==blank&&best!==prev)out.push(best);prev=best;}return out;}
function editDistance(a,b){const d=Array.from({length:a.length+1},(_,i)=>[i,...new Array(b.length).fill(0)]);for(let j=0;j<=b.length;j++)d[0][j]=j;for(let i=1;i<=a.length;i++)for(let j=1;j<=b.length;j++)d[i][j]=Math.min(d[i-1][j]+1,d[i][j-1]+1,d[i-1][j-1]+(a[i-1]===b[j-1]?0:1));return d[a.length][b.length];}
function evaluate(samples,m,normalizer){
 const totals={loss:0,edits:0,refs:0,frames:0,correct:0,substitutions:0,deletions:0,insertions:0};
 const speakers=new Map(),perPhone=Object.fromEntries(m.phoneInventory.map(phone=>[phone,{referenceCount:0,correct:0,substitutions:0,deletions:0}]));
 const confusionMatrix={};
 for(const s of samples){
  const x=s.frames,p=forward(x,m),r=ctcLossAndGradient({logits:p.logits,target:s.targetPhoneIds,blankIndex:m.blankIndex,reduction:"sum"});
  const pred=decodeGreedy(p.logits,m.blankIndex),analysis=analyzePhoneErrors(s.targetPhoneIds,pred,m.phoneInventory);
  const edits=analysis.editDistance,refs=s.targetPhoneIds.length;
  totals.loss+=r.loss;totals.frames+=x.length;totals.edits+=edits;totals.refs+=refs;
  for(const key of ["correct","substitutions","deletions","insertions"])totals[key]+=analysis[key];
  for(const [phone,counts] of Object.entries(analysis.perPhone))for(const key of Object.keys(counts))perPhone[phone][key]+=counts[key];
  for(const [from,targets] of Object.entries(analysis.confusionMatrix)){confusionMatrix[from]??={};for(const [to,count] of Object.entries(targets))confusionMatrix[from][to]=(confusionMatrix[from][to]||0)+count;}
  let item=speakers.get(s.speakerId);
  if(!item){item={recordings:0,frames:0,loss:0,edits:0,referencePhones:0,correct:0,substitutions:0,deletions:0,insertions:0};speakers.set(s.speakerId,item);}
  item.recordings++;item.frames+=x.length;item.loss+=r.loss;item.edits+=edits;item.referencePhones+=refs;
  for(const key of ["correct","substitutions","deletions","insertions"])item[key]+=analysis[key];
 }
 const perSpeaker=Object.fromEntries([...speakers.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([speakerId,v])=>[
  speakerId,{recordings:v.recordings,frames:v.frames,meanCtcLoss:v.loss/Math.max(1,v.recordings),greedyPhoneErrorRate:v.edits/Math.max(1,v.referencePhones),phoneEdits:v.edits,referencePhones:v.referencePhones,correct:v.correct,substitutions:v.substitutions,deletions:v.deletions,insertions:v.insertions}
 ]));
 return {recordings:samples.length,frames:totals.frames,meanCtcLoss:totals.loss/Math.max(1,samples.length),
  greedyPhoneErrorRate:totals.edits/Math.max(1,totals.refs),phoneErrorCounts:{correct:totals.correct,substitutions:totals.substitutions,deletions:totals.deletions,insertions:totals.insertions},
  perPhone,confusionMatrix,perSpeaker};
}
export function trainDh78CtcModel(samples,options={}){
 const modelSeed=options.seed??6701, splitSeed=options.splitSeed??modelSeed;
 assert(Number.isInteger(modelSeed)&&Number.isInteger(splitSeed),"CTC_TRAINING_SEEDS_INVALID",RangeError);
 const splitData=split(samples,splitSeed),dim=splitData.groups.dimension,inventory=splitData.groups.inventory;
 const readiness=evaluateDh78CorpusReadiness(splitData,options.readinessPolicy??{});
 if(readiness.status!=="READY_FOR_EXPERIMENTAL_TRAINING_ONLY")return {
  status:"BLOCKED",readiness,modelTraining:false,modelInference:false,deployment:false,
  realCorpusVerified:false,limitations:["Corpus diversity minimum was not met; no model weights were initialized or trained."]
 };
 const normalizer=stats(splitData.sets.train,dim);
 const sets=Object.fromEntries(Object.entries(splitData.sets).map(([k,v])=>[k,v.map(s=>({...s,frames:normalizeRows(s.frames,normalizer)}))]));
 const hiddenSize=options.hiddenSize??48,epochs=options.epochs??20,lr=options.learningRate??0.005,l2=options.l2??0.0001,gradientClipNorm=options.gradientClipNorm??5,patience=options.earlyStoppingPatience??5,minDelta=options.validationMinDelta??0.0001;
 assert(Number.isInteger(hiddenSize)&&hiddenSize>=8&&hiddenSize<=128,"CTC_HIDDEN_SIZE_INVALID",RangeError);
 assert(Number.isInteger(epochs)&&epochs>=1&&epochs<=200,"CTC_EPOCHS_INVALID",RangeError);
 assert(finite(lr)&&lr>0&&lr<=0.1,"CTC_LEARNING_RATE_INVALID",RangeError);
 assert(finite(l2)&&l2>=0&&l2<=0.1,"CTC_L2_INVALID",RangeError);
 assert(finite(gradientClipNorm)&&gradientClipNorm>0&&gradientClipNorm<=100,"CTC_GRADIENT_CLIP_NORM_INVALID",RangeError);
 assert(Number.isInteger(patience)&&patience>=1&&patience<=50,"CTC_EARLY_STOPPING_PATIENCE_INVALID",RangeError);
 assert(finite(minDelta)&&minDelta>=0&&minDelta<=1,"CTC_VALIDATION_MIN_DELTA_INVALID",RangeError);
 const random=rng(modelSeed),m={featureSpec:splitData.groups.featureSpec,architecture:"AIVAULT_DH78_CTC_MLP_V1",inputDim:dim,hiddenSize,phoneInventory:inventory.slice(),classCount:inventory.length+1,blankIndex:inventory.length,blankLabel:BLANK,normalization:normalizer,w1:init(hiddenSize,dim,random,dim),b1:new Array(hiddenSize).fill(0),wOut:init(inventory.length+1,hiddenSize,random,hiddenSize),bOut:new Array(inventory.length+1).fill(0),trainedEpochs:0,trainingSeed:modelSeed};
 const history=[];let bestValidationLoss=Infinity,bestEpoch=0,bestWeights=null,staleEpochs=0,earlyStopped=false;
 const snapshot=()=>({w1:m.w1.map(r=>r.slice()),b1:m.b1.slice(),wOut:m.wOut.map(r=>r.slice()),bOut:m.bOut.slice()});
 for(let e=0;e<epochs;e++){
  const order=shuffle(sets.train,random);let epochLoss=0,maxGradientNorm=0,clippedUpdates=0;
  for(const s of order){
   const p=forward(s.frames,m),r=ctcLossAndGradient({logits:p.logits,target:s.targetPhoneIds,blankIndex:m.blankIndex,reduction:"mean"});
   const update=backwardAndUpdate(p,r.gradients,m,lr,l2,s.frames,gradientClipNorm);
   maxGradientNorm=Math.max(maxGradientNorm,update.gradientNorm);
   if(update.clipScale<1)clippedUpdates++;
   epochLoss+=r.loss;
  }
  m.trainedEpochs=e+1;
  const validation=evaluate(sets.validation,m,normalizer);
  const improved=validation.meanCtcLoss<bestValidationLoss-minDelta;
  if(improved){bestValidationLoss=validation.meanCtcLoss;bestEpoch=e+1;bestWeights=snapshot();staleEpochs=0;}
  else staleEpochs++;
  history.push({epoch:e+1,trainMeanCtcLoss:epochLoss/order.length,maxGradientNorm,clippedUpdates,validation,selectedAsBest:improved});
  if(staleEpochs>=patience){earlyStopped=true;break;}
 }
 assert(bestWeights!==null,"CTC_VALIDATION_CHECKPOINT_NOT_SELECTED");
 m.w1=bestWeights.w1;m.b1=bestWeights.b1;m.wOut=bestWeights.wOut;m.bOut=bestWeights.bOut;m.selectedEpoch=bestEpoch;
 const metrics={train:evaluate(sets.train,m,normalizer),validation:evaluate(sets.validation,m,normalizer),test:evaluate(sets.test,m,normalizer)};
 return {status:"EXPERIMENTAL_TRAINING_COMPLETED",readiness,model:m,metrics,history,selection:{metric:"VALIDATION_MEAN_CTC_LOSS",bestEpoch,bestValidationLoss,earlyStopped,patience,minDelta},splitManifest:{seed:splitSeed,speakers:splitData.names,leakageChecked:true,samples:Object.fromEntries(["train","validation","test"].map(name=>[name,splitData.sets[name].map(s=>({sampleId:s.sampleId,speakerId:s.speakerId,sourceAudioSha256:s.sourceAudioSha256.toLowerCase()}))]))},trainingConfig:{modelSeed,splitSeed,epochs,epochsCompleted:m.trainedEpochs,hiddenSize,learningRate:lr,l2,gradientClipNorm,lossReduction:"MEAN_PER_TARGET_PHONE",earlyStoppingPatience:patience,validationMinDelta:minDelta,readinessPolicy:readiness.policy},provenance:{sampleIds:samples.map(s=>s.sampleId),sourceAudioHashes:[...new Set(samples.map(s=>s.sourceAudioSha256.toLowerCase()))],sampleAudioHashes:samples.map(s=>({sampleId:s.sampleId,speakerId:s.speakerId,sourceAudioSha256:s.sourceAudioSha256.toLowerCase()})),rightsGate:"PASSED_DECLARATIONS_ONLY",realCorpusVerified:false},modelTraining:true,modelInference:true,deployment:false,limitations:["Requires manually reviewed phone-sequence annotations; this is not automatic lyric transcription.","Frame MLP is a baseline, not a singing-specialized architecture.","Synthetic data does not establish real singing accuracy.","Rights declarations require independent review.","Greedy sequence metrics are not forced alignment."]};
}
export function predictDh78CtcFrames(features,model){
 assert(model?.architecture==="AIVAULT_DH78_CTC_MLP_V1","DH78_MODEL_REQUIRED");
 assert(Array.isArray(features)&&features.length>0&&features.every(r=>Array.isArray(r)&&r.length===model.inputDim&&r.every(finite)),"DH78_FEATURES_INVALID");
 const x=normalizeRows(features,model.normalization),p=forward(x,model);
 return {frameLogits:p.logits,frameProbabilities:p.logits.map(softmax),labels:model.phoneInventory.slice(),blankIndex:model.blankIndex,trainingRunCompleted:model.trainedEpochs>0,evaluationVerified:false,checkpointIntegrityVerified:false,modelSha256:null};
}
