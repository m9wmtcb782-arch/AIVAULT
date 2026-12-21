const finite=Number.isFinite, SHA256=/^[a-f0-9]{64}$/i;
function assert(ok,code,Type=TypeError){if(!ok)throw new Type(code)}
function logAdd(a,b){if(a===-Infinity)return b;if(b===-Infinity)return a;const m=Math.max(a,b);return m+Math.log(Math.exp(a-m)+Math.exp(b-m))}
function logSum(xs){return xs.reduce(logAdd,-Infinity)}
function softmax(xs){const m=Math.max(...xs),e=xs.map(x=>Math.exp(x-m)),s=e.reduce((a,b)=>a+b,0);return e.map(x=>x/s)}
function hash32(s){let h=2166136261;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)}return h>>>0}
function rng(seed){let x=seed>>>0||1;return()=>{x^=x<<13;x^=x>>>17;x^=x<<5;return(x>>>0)/4294967296}}
function shuffle(a,r){const o=a.slice();for(let i=o.length-1;i>0;i--){const j=Math.floor(r()*(i+1));[o[i],o[j]]=[o[j],o[i]]}return o}
function validate(samples){
 assert(Array.isArray(samples)&&samples.length>=3,"AT_LEAST_THREE_SEQUENCE_SAMPLES_REQUIRED");
 const ids=new Set(),owners=new Map(),speakers=new Set();let dim=null,key=null,featureKey=null,featureSpec=null,inventory=[],totalFrames=0;
 for(const s of samples){
  assert(s?.schemaVersion==="1.0.0","SEQUENCE_SAMPLE_SCHEMA_INVALID");
  assert(s.modelTraining===false&&s.audioUploaded===false,"UNEXPECTED_COMPILER_FLAGS");
  assert(s.rightsGate==="PASSED_DECLARATIONS_ONLY"&&s.annotationGate==="APPROVED_HUMAN_ANNOTATION","TRAINING_GATES_NOT_PASSED");
  assert(typeof s.sampleId==="string"&&s.sampleId.trim()&&!ids.has(s.sampleId),"SAMPLE_ID_INVALID_OR_DUPLICATE");ids.add(s.sampleId);
  assert(typeof s.speakerId==="string"&&s.speakerId.trim(),"SPEAKER_ID_REQUIRED");speakers.add(s.speakerId);
  assert(SHA256.test(s.sourceAudioSha256||""),"SOURCE_AUDIO_HASH_REQUIRED");
  const h=s.sourceAudioSha256.toLowerCase(),owner=owners.get(h);assert(owner===undefined||owner===s.speakerId,"SOURCE_AUDIO_CROSSES_SPEAKERS");owners.set(h,s.speakerId);
  assert(s.featureSpec?.type==="LOG_MEL"&&Number.isInteger(s.featureSpec.dimension)&&s.featureSpec.dimension>=8&&s.featureSpec.dimension<=2048,"FEATURE_SPEC_INVALID");
  if(dim===null)dim=s.featureSpec.dimension;assert(dim===s.featureSpec.dimension,"FEATURE_DIMENSION_MISMATCH");const fk=JSON.stringify(s.featureSpec);if(featureKey===null){featureKey=fk;featureSpec={...s.featureSpec}}assert(featureKey===fk,"FEATURE_CONTRACT_MISMATCH");
  assert(Array.isArray(s.phoneInventory)&&s.phoneInventory.length>=2&&s.phoneInventory.every(x=>typeof x==="string"&&x.trim())&&new Set(s.phoneInventory).size===s.phoneInventory.length,"PHONE_INVENTORY_INVALID");
  const k=JSON.stringify(s.phoneInventory);if(key===null){key=k;inventory=s.phoneInventory.slice()}assert(key===k,"PHONE_INVENTORY_MISMATCH");
  assert(Array.isArray(s.targetPhones)&&s.targetPhones.length>0&&s.targetPhones.length<=240&&s.targetPhones.every(p=>inventory.includes(p)),"TARGET_PHONE_SEQUENCE_INVALID");
  assert(Array.isArray(s.frames)&&s.frames.length>0&&s.frames.length<=6000,"FEATURE_FRAME_SEQUENCE_INVALID");totalFrames+=s.frames.length;assert(totalFrames<=30000&&totalFrames*dim<=20000000,"TRAINING_CORPUS_MEMORY_BUDGET_EXCEEDED");
  for(const f of s.frames)assert(Array.isArray(f.features)&&f.features.length===dim&&f.features.every(finite),"FEATURE_FRAME_INVALID");
  const repeats=s.targetPhones.reduce((n,p,i,a)=>n+(i>0&&p===a[i-1]?1:0),0);
  assert(s.frames.length>=s.targetPhones.length+repeats,"CTC_SEQUENCE_TOO_SHORT_FOR_TARGET");
 }
 assert(speakers.size>=3,"AT_LEAST_THREE_DISTINCT_SPEAKERS_REQUIRED");
 return{samples,speakers:[...speakers],dimension:dim,inventory,ids:[...ids],featureSpec};
}
function split(data,{seed=6501,trainRatio=.7,validationRatio=.15}={}){
 assert(finite(trainRatio)&&finite(validationRatio)&&trainRatio>0&&validationRatio>0&&trainRatio+validationRatio<1,"SPLIT_RATIOS_INVALID",RangeError);
 const all=data.speakers.slice().sort((a,b)=>hash32(seed+":"+a)-hash32(seed+":"+b)||a.localeCompare(b));
 const n=Math.min(all.length-2,Math.max(1,Math.floor(all.length*trainRatio))),v=Math.min(all.length-n-1,Math.max(1,Math.floor(all.length*validationRatio)));
 const speakers={train:all.slice(0,n),validation:all.slice(n,n+v),test:all.slice(n+v)};
 assert(speakers.train.length&&speakers.validation.length&&speakers.test.length,"SPEAKER_SPLIT_INVALID");
 return{speakers,samples:Object.fromEntries(Object.entries(speakers).map(([k,ss])=>[k,data.samples.filter(s=>ss.includes(s.speakerId))])),seed,leakageChecked:true};
}
function stats(samples,D){const mean=Array(D).fill(0),scale=Array(D).fill(0);let n=0;for(const s of samples)for(const f of s.frames){n++;for(let j=0;j<D;j++)mean[j]+=f.features[j]}for(let j=0;j<D;j++)mean[j]/=n;for(const s of samples)for(const f of s.frames)for(let j=0;j<D;j++)scale[j]+=(f.features[j]-mean[j])**2;for(let j=0;j<D;j++)scale[j]=Math.sqrt(scale[j]/n)||1;return{mean,scale}}
function norm(x,s){return x.map((v,i)=>Math.max(-8,Math.min(8,(v-s.mean[i])/s.scale[i])))}
function matrix(R,C,r,fan){const lim=Math.sqrt(6/(fan+R));return Array.from({length:R},()=>Array.from({length:C},()=> (r()*2-1)*lim))}
function forward(x,m){const hidden=m.w1.map((w,i)=>Math.max(0,w.reduce((a,v,j)=>a+v*x[j],m.b1[i])));const probabilities=softmax(m.wOut.map((w,i)=>w.reduce((a,v,j)=>a+v*hidden[j],m.bOut[i])));return{hidden,probabilities}}
function ctc(prob,target){
 const T=prob.length,C=prob[0].length,blank=0,ext=Array(target.length*2+1).fill(blank);for(let i=0;i<target.length;i++)ext[2*i+1]=target[i];const S=ext.length;
 assert(T>=target.length+target.reduce((n,x,i,a)=>n+(i>0&&x===a[i-1]?1:0),0),"CTC_SEQUENCE_TOO_SHORT_FOR_TARGET");
 const lp=prob.map(row=>{assert(row.length===C&&row.every(x=>finite(x)&&x>=0&&x<=1),"CTC_PROBABILITY_ROW_INVALID");const z=row.reduce((a,b)=>a+b,0);assert(z>0,"CTC_PROBABILITY_ROW_ZERO");return row.map(x=>Math.log(Math.max(x/z,1e-30)))});
 const a=Array.from({length:T},()=>Array(S).fill(-Infinity));a[0][0]=lp[0][blank];if(S>1)a[0][1]=lp[0][ext[1]];
 for(let t=1;t<T;t++)for(let s=0;s<S;s++){const q=[a[t-1][s]];if(s)q.push(a[t-1][s-1]);if(s>1&&ext[s]!==blank&&ext[s]!==ext[s-2])q.push(a[t-1][s-2]);a[t][s]=logSum(q)+lp[t][ext[s]]}
 const z=S===1?a[T-1][0]:logAdd(a[T-1][S-1],a[T-1][S-2]);assert(finite(z),"CTC_TARGET_HAS_ZERO_PATH_PROBABILITY");
 const b=Array.from({length:T},()=>Array(S).fill(-Infinity));b[T-1][S-1]=0;if(S>1)b[T-1][S-2]=0;
 for(let t=T-2;t>=0;t--)for(let s=0;s<S;s++){const q=[b[t+1][s]+lp[t+1][ext[s]]];if(s+1<S)q.push(b[t+1][s+1]+lp[t+1][ext[s+1]]);if(s+2<S&&ext[s+2]!==blank&&ext[s+2]!==ext[s])q.push(b[t+1][s+2]+lp[t+1][ext[s+2]]);b[t][s]=logSum(q)}
 const post=Array.from({length:T},()=>Array(C).fill(0));for(let t=0;t<T;t++){for(let s=0;s<S;s++)post[t][ext[s]]+=Math.exp(a[t][s]+b[t][s]-z);const sum=post[t].reduce((x,y)=>x+y,0);assert(finite(sum)&&sum>0,"CTC_POSTERIOR_INVALID");for(let c=0;c<C;c++)post[t][c]/=sum}
 return{loss:-z,posterior:post};
}
function grad(cache,result,m,lr,l2){
 const H=m.hiddenSize,D=m.inputDim,C=m.classCount,g1=Array.from({length:H},()=>Array(D).fill(0)),b1=Array(H).fill(0),go=Array.from({length:C},()=>Array(H).fill(0)),bo=Array(C).fill(0);
 for(let t=0;t<cache.length;t++){const{x,hidden,probabilities}=cache[t],dl=probabilities.map((v,c)=>v-result.posterior[t][c]),dh=Array(H).fill(0);
  for(let c=0;c<C;c++)for(let h=0;h<H;h++){dh[h]+=dl[c]*m.wOut[c][h];go[c][h]+=dl[c]*hidden[h]}for(let c=0;c<C;c++)bo[c]+=dl[c];
  for(let h=0;h<H;h++)if(hidden[h]>0){b1[h]+=dh[h];for(let d=0;d<D;d++)g1[h][d]+=dh[h]*x[d]}
 }
 for(let h=0;h<H;h++){m.b1[h]-=lr*b1[h]/cache.length;for(let d=0;d<D;d++)m.w1[h][d]-=lr*(g1[h][d]/cache.length+l2*m.w1[h][d])}
 for(let c=0;c<C;c++){m.bOut[c]-=lr*bo[c]/cache.length;for(let h=0;h<H;h++)m.wOut[c][h]-=lr*(go[c][h]/cache.length+l2*m.wOut[c][h])}
}
function ids(phones,inventory){const map=new Map(inventory.map((p,i)=>[p,i+1]));return phones.map(p=>{assert(map.has(p),"TARGET_PHONE_OUTSIDE_INVENTORY");return map.get(p)})}
function evaluate(samples,m){let loss=0;for(const s of samples){const cache=s.frames.map(f=>forward(norm(f.features,m.normalization),m));loss+=ctc(cache.map(x=>x.probabilities),ids(s.targetPhones,m.phoneInventory)).loss}return{sequences:samples.length,meanCtcLoss:loss/samples.length}}
export function trainDh65CtcModel(samples,options={}){
 const data=validate(samples),parts=split(data,options.split);for(const k of ["train","validation","test"])assert(parts.samples[k].length>0,"ALL_SPEAKER_SPLITS_MUST_BE_NONEMPTY");
 const normalization=stats(parts.samples.train,data.dimension),H=options.hiddenSize??32,epochs=options.epochs??20,lr=options.learningRate??.01,l2=options.l2??.0001;
 assert(Number.isInteger(H)&&H>=4&&H<=128,"HIDDEN_SIZE_INVALID",RangeError);assert(Number.isInteger(epochs)&&epochs>=1&&epochs<=300,"EPOCHS_INVALID",RangeError);assert(finite(lr)&&lr>0&&lr<=.5,"LEARNING_RATE_INVALID",RangeError);assert(finite(l2)&&l2>=0&&l2<=1,"L2_INVALID",RangeError);const trainFrames=parts.samples.train.reduce((n,s)=>n+s.frames.length,0),ctcCells=parts.samples.train.reduce((n,s)=>n+s.frames.length*(s.targetPhones.length*2+1),0);assert(epochs*(trainFrames*H*(data.dimension+data.inventory.length+1)*3+ctcCells*4)<=150000000,"TRAINING_COMPUTE_BUDGET_EXCEEDED");
 const random=rng(options.seed??6501),m={architecture:"AIVAULT_DH65_CTC_FRAME_MLP_V1",inputDim:data.dimension,hiddenSize:H,classCount:data.inventory.length+1,blankId:0,phoneInventory:data.inventory.slice(),featureSpec:data.featureSpec,normalization,w1:matrix(H,data.dimension,random,data.dimension),b1:Array(H).fill(0),wOut:matrix(data.inventory.length+1,H,random,H),bOut:Array(data.inventory.length+1).fill(0)},history=[];
 for(let e=0;e<epochs;e++){const order=shuffle(parts.samples.train,random);let loss=0;for(const s of order){const cache=s.frames.map(f=>{const x=norm(f.features,normalization);return{x,...forward(x,m)}}),result=ctc(cache.map(x=>x.probabilities),ids(s.targetPhones,data.inventory));grad(cache,result,m,lr,l2);loss+=result.loss}history.push({epoch:e+1,trainMeanCtcLoss:loss/order.length,validation:evaluate(parts.samples.validation,m)})}
 const metrics={train:evaluate(parts.samples.train,m),validation:evaluate(parts.samples.validation,m),test:evaluate(parts.samples.test,m)};
 return{model:m,metrics,history,splitManifest:{seed:parts.seed,speakers:parts.speakers,sampleIds:Object.fromEntries(Object.entries(parts.samples).map(([k,v])=>[k,v.map(s=>s.sampleId)])),leakageChecked:true},provenance:{sourceAudioHashes:[...new Set(samples.map(s=>s.sourceAudioSha256.toLowerCase()))],rightsGate:"PASSED_DECLARATIONS_ONLY",realCorpusVerified:false},modelTraining:true,modelInference:true,deployment:false,limitations:["CTC training uses recording-level phone sequences and does not require frame-level phone boundaries.","Human-reviewed phone sequences and approved data remain required.","Synthetic/tiny corpus metrics do not establish recognition accuracy; evaluate on held-out singers.","This frame MLP is not yet robust to melisma, vibrato, accompaniment, or backing vocals.","The model predicts phone symbols, not lyric text; a validated G2P/lexicon layer is separate."]};
}
export function decodeDh65Greedy(frames,inventory){assert(Array.isArray(inventory)&&inventory.length>=2,"PHONE_INVENTORY_INVALID");assert(Array.isArray(frames)&&frames.length,"POSTERIOR_FRAMES_REQUIRED");const out=[];let prev=0;for(const row of frames){assert(Array.isArray(row)&&row.length===inventory.length+1&&row.every(x=>finite(x)&&x>=0&&x<=1),"POSTERIOR_ROW_INVALID");let best=0;for(let i=1;i<row.length;i++)if(row[i]>row[best])best=i;if(best&&best!==prev)out.push(inventory[best-1]);prev=best}return out}
export function inferDh65CtcFrames(frames,model){assert(model?.architecture==="AIVAULT_DH65_CTC_FRAME_MLP_V1","DH65_MODEL_REQUIRED");assert(Array.isArray(frames)&&frames.length,"FEATURE_FRAMES_REQUIRED");return frames.map(f=>{assert(Array.isArray(f)&&f.length===model.inputDim&&f.every(finite),"FEATURE_FRAME_INVALID");return forward(norm(f,model.normalization),model).probabilities})}
export async function createDh65Checkpoint(result){assert(result?.model?.architecture==="AIVAULT_DH65_CTC_FRAME_MLP_V1","TRAINED_DH65_MODEL_REQUIRED");assert(globalThis.crypto?.subtle,"WEB_CRYPTO_SHA256_UNAVAILABLE");const payload={schemaVersion:"1.0.0",model:result.model,metrics:result.metrics,splitManifest:result.splitManifest,provenance:result.provenance,limitations:result.limitations,createdBy:"AIVAULT_DH65_CTC_CPU_TRAINER"};const d=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(payload)));const checkpointSha256=[...new Uint8Array(d)].map(x=>x.toString(16).padStart(2,"0")).join("");return{...payload,checkpointSha256,integrity:"SHA256_OF_CANONICAL_PAYLOAD"}}
export async function verifyDh65Checkpoint(cp){assert(cp?.schemaVersion==="1.0.0"&&cp.integrity==="SHA256_OF_CANONICAL_PAYLOAD"&&SHA256.test(cp.checkpointSha256||""),"CHECKPOINT_ENVELOPE_INVALID");assert(globalThis.crypto?.subtle,"WEB_CRYPTO_SHA256_UNAVAILABLE");const{checkpointSha256,integrity,...payload}=cp;const d=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(payload)));const actual=[...new Uint8Array(d)].map(x=>x.toString(16).padStart(2,"0")).join("");return{valid:actual===checkpointSha256.toLowerCase(),actualSha256:actual}}


/**
 * Public diagnostic wrapper for validating the CTC forward-backward implementation.
 * targetPhones uses the model's phone symbols; blank remains internal class 0.
 */
export function evaluateDh65CtcSequence({ frameProbabilities, targetPhones, phoneInventory } = {}) {
  assert(Array.isArray(phoneInventory) && phoneInventory.length >= 2 &&
    phoneInventory.every(phone => typeof phone === "string" && phone.trim()) &&
    new Set(phoneInventory).size === phoneInventory.length, "PHONE_INVENTORY_INVALID");
  assert(Array.isArray(targetPhones) && targetPhones.length > 0 &&
    targetPhones.every(phone => phoneInventory.includes(phone)), "TARGET_PHONE_SEQUENCE_INVALID");
  assert(Array.isArray(frameProbabilities) && frameProbabilities.length > 0,
    "POSTERIOR_FRAMES_REQUIRED");
  assert(frameProbabilities.every(row => Array.isArray(row) &&
    row.length === phoneInventory.length + 1 &&
    row.every(value => finite(value) && value >= 0 && value <= 1) &&
    row.reduce((sum, value) => sum + value, 0) > 0),
  "POSTERIOR_ROW_INVALID");
  const normalizedRows = frameProbabilities.map(row => {
    const sum = row.reduce((total, value) => total + value, 0);
    return row.map(value => value / sum);
  });
  const targetIds = ids(targetPhones, phoneInventory);
  const result = ctc(normalizedRows, targetIds);
  return {
    loss: result.loss,
    posterior: result.posterior,
    targetPhoneIds: targetIds,
    blankId: 0,
    gradientLogits: normalizedRows.map((row, t) =>
      row.map((probability, c) => probability - result.posterior[t][c])),
    status: "CTC_MATH_DIAGNOSTIC_ONLY"
  };
}
