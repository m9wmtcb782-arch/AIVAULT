const fail = message => { throw new TypeError(message); };
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const isPow2=n=>Number.isInteger(n)&&n>=2&&(n&(n-1))===0;
const hzToMel=hz=>2595*Math.log10(1+hz/700);
const melToHz=mel=>700*(10**(mel/2595)-1);

function validatePcm(input, options){
 const pcm=input?.pcm;
 if(!(pcm instanceof Float32Array)&&!(pcm instanceof Float64Array))fail('pcm 必須是 Float32Array 或 Float64Array');
 if(!Number.isInteger(input.sampleRate)||input.sampleRate<8000||input.sampleRate>48000)fail('sampleRate 必須介於 8000 至 48000 Hz');
 if(pcm.length<1||pcm.length>4_800_000)fail('PCM 樣本數超出 DH-22 輸出上限');
 for(let i=0;i<pcm.length;i++)if(!Number.isFinite(pcm[i])||pcm[i]<-1.0001||pcm[i]>1.0001)fail('PCM 樣本必須是有限且正規化浮點數');
 const frameSize=options.frameSize??400,hopSize=options.hopSize??160,fftSize=options.fftSize??512,nMels=options.nMels??40;
 if(!Number.isInteger(frameSize)||frameSize<128||frameSize>2048)fail('frameSize 必須介於 128 至 2048');
 if(!Number.isInteger(hopSize)||hopSize<40||hopSize>frameSize)fail('hopSize 必須介於 40 與 frameSize');
 if(!isPow2(fftSize)||fftSize<frameSize||fftSize>4096)fail('fftSize 必須是大於等於 frameSize 且不超過 4096 的 2 次方');
 if(!Number.isInteger(nMels)||nMels<20||nMels>80)fail('nMels 必須介於 20 至 80');
 const count=Math.max(1,Math.ceil(Math.max(0,pcm.length-frameSize)/hopSize)+1);
 if(count>30000)fail('特徵 frame 數量超出 30000 上限');
 if(count*nMels*(fftSize/2+1)>40_000_000)fail('log-mel 運算量超出 CPU 工作上限');
 return {pcm,sampleRate:input.sampleRate,frameSize,hopSize,fftSize,nMels,frameCount:count};
}
function fftPower(real,imag){
 const n=real.length;
 for(let i=1,j=0;i<n;i++){
  let bit=n>>1;for(;j&bit;bit>>=1)j^=bit;j^=bit;
  if(i<j){[real[i],real[j]]=[real[j],real[i]];[imag[i],imag[j]]=[imag[j],imag[i]];}
 }
 for(let len=2;len<=n;len<<=1){
  const angle=-2*Math.PI/len,wr0=Math.cos(angle),wi0=Math.sin(angle);
  for(let start=0;start<n;start+=len){
   let wr=1,wi=0,half=len>>1;
   for(let j=0;j<half;j++){
    const even=start+j,odd=even+half;
    const tr=wr*real[odd]-wi*imag[odd],ti=wr*imag[odd]+wi*real[odd];
    real[odd]=real[even]-tr;imag[odd]=imag[even]-ti;
    real[even]+=tr;imag[even]+=ti;
    const next=wr*wr0-wi*wi0;wi=wr*wi0+wi*wr0;wr=next;
   }
  }
 }
}
function makeMelBank(sampleRate,fftSize,nMels){
 const bins=fftSize/2+1,low=hzToMel(20),high=hzToMel(Math.min(sampleRate/2,8000));
 const points=Array.from({length:nMels+2},(_,i)=>melToHz(low+(high-low)*i/(nMels+1)));
 return Array.from({length:nMels},(_,m)=>{
  const row=new Float32Array(bins),left=points[m],center=points[m+1],right=points[m+2];
  for(let k=0;k<bins;k++){
   const hz=k*sampleRate/fftSize;
   row[k]=hz>=left&&hz<=center?(hz-left)/(center-left):hz>center&&hz<=right?(right-hz)/(right-center):0;
  }
  return row;
 });
}

/** CPU log-mel frontend. Produces features only; it is not a trained recognizer. */
export function extractLogMelFeatures(input,options={}){
 const {pcm,sampleRate,frameSize,hopSize,fftSize,nMels,frameCount}=validatePcm(input,options);
 const bank=makeMelBank(sampleRate,fftSize,nMels),features=new Float32Array(frameCount*nMels);
 const real=new Float64Array(fftSize),imag=new Float64Array(fftSize);
 const window=Float64Array.from({length:frameSize},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/(frameSize-1)));
 const frames=[];
 for(let f=0;f<frameCount;f++){
  const start=f*hopSize;real.fill(0);imag.fill(0);
  const available=Math.max(0,Math.min(frameSize,pcm.length-start));
  for(let i=0;i<available;i++)real[i]=pcm[start+i]*window[i];
  fftPower(real,imag);
  const power=new Float64Array(fftSize/2+1);
  for(let k=0;k<power.length;k++)power[k]=(real[k]*real[k]+imag[k]*imag[k])/fftSize;
  for(let m=0;m<nMels;m++){
   let energy=0,row=bank[m];
   for(let k=0;k<row.length;k++)energy+=power[k]*row[k];
   features[f*nMels+m]=Math.log(Math.max(1e-10,energy));
  }
  frames.push(Object.freeze({startSeconds:start/sampleRate,centerSeconds:(start+Math.min(frameSize,available)/2)/sampleRate,endSeconds:Math.min(pcm.length,start+frameSize)/sampleRate}));
 }
 return Object.freeze({version:'aivault-logmel-features-v1',features,shape:Object.freeze([frameCount,nMels]),frameCount,nMels,sampleRate,frameSize,hopSize,fftSize,frames:Object.freeze(frames),featureType:'LOG_MEL_POWER_NATURAL_LOG',provenance:Object.freeze({input:'DH22_DECODED_MONO_PCM',audioBytesStored:false}),limitations:Object.freeze(['FEATURE_EXTRACTION_ONLY_NO_PHONEME_RECOGNITION','NO_TRAINED_WEIGHTS_INCLUDED','NO_SPEAKER_OR_LANGUAGE_IDENTIFICATION'])});
}

function softmaxArgmax(logits,offset,count){
 let max=-Infinity,index=-1;
 for(let i=0;i<count;i++){const v=logits[offset+i];if(!Number.isFinite(v))fail('模型 logits 含非有限數值');if(v>max){max=v;index=i;}}
 let sum=0;for(let i=0;i<count;i++)sum+=Math.exp(logits[offset+i]-max);
 return {index,confidence:Math.exp(logits[offset+index]-max)/sum};
}

/**
 * Connects an externally supplied frame classifier. The model must return
 * one logit vector per feature frame, in the exact caller-supplied label order.
 * No model weights or third-party endpoint are bundled.
 */
export async function classifyLogMelFrames(featureResult,model,options={}){
 if(featureResult?.version!=='aivault-logmel-features-v1'||!(featureResult.features instanceof Float32Array))fail('輸入不是 DH-23 log-mel 特徵');
 const labels=options.labels;
 if(!Array.isArray(labels)||labels.length<2||labels.length>512||labels.some(x=>typeof x!=='string'||!x.trim()))fail('labels 必須提供 2 至 512 個非空標籤');
 if(typeof model?.infer!=='function')fail('model.infer(features, shape) 必須由已載入模型提供');
 const threshold=options.confidenceThreshold??0.45;
 if(!Number.isFinite(threshold)||threshold<0||threshold>1)fail('confidenceThreshold 必須介於 0 與 1');
 const logits=await model.infer(featureResult.features,featureResult.shape);
 if(!(logits instanceof Float32Array)||logits.length!==featureResult.frameCount*labels.length)fail('模型輸出必須是 frameCount × labels.length 的 Float32Array logits');
 const segments=[];
 let current=null;
 for(let f=0;f<featureResult.frameCount;f++){
  const prediction=softmaxArgmax(logits,f*labels.length,labels.length);
  const label=prediction.confidence>=threshold?labels[prediction.index]:(options.blankLabel??'sil');
  const frame=featureResult.frames[f];
  if(current&&current.label===label){
   current.end=frame.endSeconds;current.confidenceSum+=prediction.confidence;current.frames++;
  }else{
   if(current)segments.push(current);
   current={label,start:frame.startSeconds,end:frame.endSeconds,confidenceSum:prediction.confidence,frames:1};
  }
 }
 if(current)segments.push(current);
 const phonemes=segments.map(s=>Object.freeze({symbol:s.label,start:s.start,end:s.end,confidence:Number((s.confidenceSum/s.frames).toFixed(6)),frameCount:s.frames}));
 return Object.freeze({version:'aivault-phoneme-classification-v1',phonemes:Object.freeze(phonemes),frameCount:featureResult.frameCount,labelCount:labels.length,confidenceThreshold:threshold,recognitionStatus:'MODEL_INFERENCE_EXECUTED',modelProvidedByCaller:true,alignment:'FRAMEWISE_ARGMAX_MERGED_CONTIGUOUS_LABELS',limitations:Object.freeze(['MODEL_QUALITY_DEPENDS_ON_CALLER_SUPPLIED_WEIGHTS','FRAMEWISE_ALIGNMENT_NOT_FORCED_ALIGNMENT','LABEL_INVENTORY_AND_ORDER_MUST_MATCH_MODEL','NO_MODEL_WEIGHTS_OR_LANGUAGE_MODEL_BUNDLED'])});
}
