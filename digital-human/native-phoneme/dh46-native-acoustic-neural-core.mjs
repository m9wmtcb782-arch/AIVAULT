/**
 * DH-46 — AIVAULT Native CPU Acoustic Neural Core.
 * A small supervised MLP trained only from DH-39-approved AIVAULT recordings
 * and DH-42 acoustic frames. No pretrained weights, package, network, or GPU.
 */
import { validateCorpusSample } from "./dh39-corpus-schema.mjs";

export const DH46_MODEL_SCHEMA="aivault.dh46.native-acoustic-model.v1";
const MAX_EXAMPLES=100000,MAX_INPUT=2048,MAX_HIDDEN=256,MAX_CLASSES=128,MAX_TRAINING_MACS=100_000_000;
const finite=Number.isFinite;
function xorshift(seed){
  let state=(seed>>>0)||0x6d2b79f5;
  return ()=>{state^=state<<13;state^=state>>>17;state^=state<<5;return (state>>>0)/4294967296};
}
function frameVector(frame,sampleRate,melBins){
  if(!frame||!Array.isArray(frame.mel)||frame.mel.length!==melBins)throw new TypeError("DH42_MEL_FRAME_INVALID");
  const values=frame.mel.map(Number);
  if(values.some(v=>!finite(v)))throw new TypeError("DH42_MEL_VALUE_INVALID");
  const rms=Number(frame.rms??0),centroid=Number(frame.spectralCentroidHz??0);
  const flux=Number(frame.spectralFlux??0),f0=Number(frame.f0Hz??0);
  const f0Confidence=Number(frame.f0Confidence??0),voiced=frame.voiced===true?1:0;
  if([rms,centroid,flux,f0,f0Confidence].some(v=>!finite(v)))throw new TypeError("DH42_SCALAR_FEATURE_INVALID");
  return [...values,Math.log1p(Math.max(0,rms)),centroid/(sampleRate/2),
    Math.log1p(Math.max(0,flux)),f0/1000,Math.max(0,Math.min(1,f0Confidence)),voiced];
}
function contextVector(frames,index,sampleRate,melBins,radius){
  const out=[];
  for(let offset=-radius;offset<=radius;offset++){
    const at=Math.max(0,Math.min(frames.length-1,index+offset));
    out.push(...frameVector(frames[at],sampleRate,melBins));
  }
  return out;
}
function standardize(examples,size){
  const mean=new Float64Array(size),variance=new Float64Array(size);
  for(const row of examples)for(let i=0;i<size;i++)mean[i]+=row.features[i]/examples.length;
  for(const row of examples)for(let i=0;i<size;i++){const d=row.features[i]-mean[i];variance[i]+=d*d/examples.length}
  const std=Float64Array.from(variance,v=>Math.max(Math.sqrt(v),1e-4));
  return {mean:Array.from(mean),std:Array.from(std)};
}
function normalize(input,mean,std){
  return Float64Array.from(input,(v,i)=>Math.max(-8,Math.min(8,(v-mean[i])/std[i])));
}
function softmax(logits){
  const max=Math.max(...logits),exps=logits.map(v=>Math.exp(v-max));
  const sum=exps.reduce((a,b)=>a+b,0);
  return exps.map(v=>v/sum);
}
function forward(input,model){
  const {inputSize,hiddenSize,classCount,weights}=model;
  const hidden=new Float64Array(hiddenSize);
  for(let h=0;h<hiddenSize;h++){
    let z=weights.b1[h];
    const offset=h*inputSize;
    for(let i=0;i<inputSize;i++)z+=weights.w1[offset+i]*input[i];
    hidden[h]=Math.tanh(z);
  }
  const logits=new Array(classCount);
  for(let c=0;c<classCount;c++){
    let z=weights.b2[c],offset=c*hiddenSize;
    for(let h=0;h<hiddenSize;h++)z+=weights.w2[offset+h]*hidden[h];
    logits[c]=z;
  }
  return {hidden,probabilities:softmax(logits)};
}

/** Convert approved corpus entries plus DH-42 frames into labelled frame windows. */
export function compileDH46FrameDataset(samples,{contextRadius=2}={}){
  if(!Array.isArray(samples)||!samples.length)throw new TypeError("DH39_SAMPLES_REQUIRED");
  if(!Number.isInteger(contextRadius)||contextRadius<0||contextRadius>8)throw new RangeError("CONTEXT_RADIUS_INVALID");
  const examples=[],rejected=[],seen=new Set(),seenAudioHashes=new Set();
  let melBins=null,sampleIds=[],acousticConfig=null;
  for(const sample of samples){
    const checked=validateCorpusSample(sample);
    if(!checked.ok){const error=new Error("DH-39 sample validation failed: "+sample?.sampleId);error.validation=checked;throw error}
    if(sample.annotation.status!=="approved"){rejected.push({sampleId:sample.sampleId,reason:"NOT_APPROVED"});continue}
    if(sample.rights.consentConfirmed!==true||!String(sample.rights.usageScope).toLowerCase().includes("training")){
      rejected.push({sampleId:sample.sampleId,reason:"TRAINING_RIGHTS_OR_CONSENT_MISSING"});continue
    }
    if(seen.has(sample.sampleId))throw new Error("DUPLICATE_TRAINING_SAMPLE_ID");
    seen.add(sample.sampleId);
    if(seenAudioHashes.has(sample.audio.sha256))throw new Error("DUPLICATE_SOURCE_AUDIO_HASH");
    seenAudioHashes.add(sample.audio.sha256);sampleIds.push(sample.sampleId);
    const acoustic=sample.acoustic;
    if(!acoustic||!Array.isArray(acoustic.frames)||!acoustic.frames.length||
       !Number.isInteger(acoustic.sampleRate)||acoustic.sampleRate<8000||acoustic.sampleRate>192000){
      throw new TypeError("DH42_ACOUSTIC_FEATURES_REQUIRED_FOR_"+sample.sampleId);
    }
    if(acoustic.method!=="CPU_STFT_MEL_AUTOCORRELATION")throw new TypeError("DH42_METHOD_UNSUPPORTED");
    if(typeof acoustic.sourceAudioSha256!=="string"||
       acoustic.sourceAudioSha256.toLowerCase()!==sample.audio.sha256.toLowerCase()){
      throw new Error("DH42_SOURCE_AUDIO_HASH_MISMATCH_FOR_"+sample.sampleId);
    }
    if(acoustic.sampleRate!==sample.audio.sampleRateHz)throw new Error("DH42_SAMPLE_RATE_MISMATCH_FOR_"+sample.sampleId);
    if(!finite(acoustic.durationMs)||Math.abs(acoustic.durationMs-sample.audio.durationMs)>2){
      throw new Error("DH42_DURATION_MISMATCH_FOR_"+sample.sampleId);
    }
    const currentBins=acoustic.frames[0]?.mel?.length;
    if(!Number.isInteger(currentBins)||currentBins<8||currentBins>128)throw new TypeError("DH42_MEL_DIMENSION_INVALID");
    const config={sampleRate:acoustic.sampleRate,frameMs:acoustic.frameMs,hopMs:acoustic.hopMs,nfft:acoustic.nfft,melBins:currentBins};
    if(Object.values(config).some(v=>!finite(v)))throw new TypeError("DH42_CONFIG_INVALID");
    if(melBins===null){melBins=currentBins;acousticConfig=config}
    if(melBins!==currentBins||JSON.stringify(acousticConfig)!==JSON.stringify(config))throw new RangeError("DH42_ACOUSTIC_CONFIG_MISMATCH");
    const frames=acoustic.frames;
    let unitIndex=0;
    for(let i=0;i<frames.length;i++){
      const frame=frames[i];
      if(!finite(frame.centerMs)||frame.centerMs<0||frame.centerMs>sample.audio.durationMs)throw new TypeError("DH42_FRAME_TIME_INVALID");
      if(i&&frame.centerMs<=frames[i-1].centerMs)throw new RangeError("DH42_FRAME_TIMES_NOT_INCREASING");
      while(unitIndex<sample.annotation.units.length&&sample.annotation.units[unitIndex].endMs<=frame.centerMs)unitIndex++;
      const unit=sample.annotation.units[unitIndex];
      if(!unit||frame.centerMs<unit.startMs||frame.centerMs>=unit.endMs)continue;
      if(typeof unit.phone!=="string"||!unit.phone.trim())throw new TypeError("PHONE_LABEL_REQUIRED_FOR_ACOUSTIC_TRAINING");
      const features=contextVector(frames,i,acoustic.sampleRate,melBins,contextRadius);
      examples.push({features,label:unit.phone.trim(),sourceSampleId:sample.sampleId,sourceAudioSha256:sample.audio.sha256,frameIndex:i,centerMs:frame.centerMs});
      if(examples.length>MAX_EXAMPLES)throw new RangeError("DH46_TRAINING_EXAMPLE_LIMIT_EXCEEDED");
    }
  }
  if(!examples.length)throw new Error("NO_LABELLED_ACOUSTIC_FRAMES");
  const featureSize=examples[0].features.length;
  if(featureSize>MAX_INPUT||examples.some(x=>x.features.length!==featureSize))throw new RangeError("DH46_FEATURE_SIZE_INVALID");
  return {examples,featureSize,melBins,contextRadius,sampleIds,acousticConfig,rejectedSamples:rejected};
}

/** Train a one-hidden-layer tanh MLP using deterministic CPU SGD. */
function trainDH46Internal(dataset,options={}){
  if(!dataset||!Array.isArray(dataset.examples)||!dataset.examples.length)throw new TypeError("DH46_DATASET_REQUIRED");
  const epochs=options.epochs??30,hiddenSize=options.hiddenSize??64,learningRate=options.learningRate??0.01;
  if(!Number.isInteger(epochs)||epochs<1||epochs>500)throw new RangeError("EPOCHS_INVALID");
  if(!Number.isInteger(hiddenSize)||hiddenSize<4||hiddenSize>MAX_HIDDEN)throw new RangeError("HIDDEN_SIZE_INVALID");
  if(!finite(learningRate)||learningRate<=0||learningRate>0.2)throw new RangeError("LEARNING_RATE_INVALID");
  const inputSize=dataset.featureSize;
  if(!Number.isInteger(inputSize)||inputSize<1||inputSize>MAX_INPUT)throw new RangeError("INPUT_SIZE_INVALID");
  const seed=options.seed??20261221;
  if(!Number.isInteger(seed)||seed<0||seed>0xffffffff)throw new RangeError("SEED_INVALID");
  if(!Number.isInteger(dataset.melBins)||!Number.isInteger(dataset.contextRadius)||
     inputSize!==(dataset.melBins+6)*(2*dataset.contextRadius+1))throw new RangeError("FEATURE_CONFIGURATION_MISMATCH");
  if(dataset.examples.length>MAX_EXAMPLES)throw new RangeError("TRAINING_EXAMPLE_LIMIT_EXCEEDED");
  const classes=[...new Set(dataset.examples.map(x=>x.label))].sort();
  if(classes.length<2||classes.length>MAX_CLASSES)throw new RangeError("ACOUSTIC_CLASS_COUNT_MUST_BE_2_TO_128");
  const estimatedMultiplyAdds=dataset.examples.length*epochs*(inputSize*hiddenSize+hiddenSize*classes.length);
  if(!Number.isSafeInteger(estimatedMultiplyAdds)||estimatedMultiplyAdds>MAX_TRAINING_MACS){
    throw new RangeError("TRAINING_COMPUTE_BUDGET_EXCEEDED");
  }
  const classIndex=new Map(classes.map((x,i)=>[x,i]));
  for(const [i,row] of dataset.examples.entries()){
    if(!Array.isArray(row.features)||row.features.length!==inputSize||row.features.some(v=>!finite(v)))throw new TypeError("FEATURE_ROW_INVALID_"+i);
    if(!classIndex.has(row.label)||typeof row.sourceSampleId!=="string"||!row.sourceSampleId)throw new TypeError("LABEL_OR_PROVENANCE_INVALID_"+i);
  }
  const scaler=standardize(dataset.examples,inputSize);
  const normalized=dataset.examples.map(row=>({x:normalize(row.features,scaler.mean,scaler.std),y:classIndex.get(row.label)}));
  const random=xorshift(seed),w1=new Float64Array(hiddenSize*inputSize),b1=new Float64Array(hiddenSize);
  const w2=new Float64Array(classes.length*hiddenSize),b2=new Float64Array(classes.length);
  const limit1=Math.sqrt(6/(inputSize+hiddenSize)),limit2=Math.sqrt(6/(hiddenSize+classes.length));
  for(let i=0;i<w1.length;i++)w1[i]=(random()*2-1)*limit1;
  for(let i=0;i<w2.length;i++)w2[i]=(random()*2-1)*limit2;
  const model={schema:DH46_MODEL_SCHEMA,engine:"AIVAULT_DH46_NATIVE_CPU_ACOUSTIC",
    version:"0.1.0",architecture:"tanh-mlp-softmax-sgd-v1",
    inputSize,hiddenSize,classCount:classes.length,classes,
    melBins:dataset.melBins,contextRadius:dataset.contextRadius,acousticConfig:dataset.acousticConfig,
    normalization:{mean:scaler.mean,std:scaler.std},
    weights:{w1:Array.from(w1),b1:Array.from(b1),w2:Array.from(w2),b2:Array.from(b2)},
    training:{examples:normalized.length,epochs,learningRate,seed,estimatedMultiplyAdds,
      sourceSampleIds:[...new Set(dataset.examples.map(x=>x.sourceSampleId))].sort(),
      sourceAudioSha256:[...new Set(dataset.examples.map(x=>x.sourceAudioSha256).filter(Boolean))].sort(),
      source:"approved-aivault-dh39-with-dh42-features"}};
  const order=Array.from({length:normalized.length},(_,i)=>i),lossHistory=[];
  for(let epoch=0;epoch<epochs;epoch++){
    for(let i=order.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[order[i],order[j]]=[order[j],order[i]]}
    let totalLoss=0;
    for(const index of order){
      const row=normalized[index],{hidden,probabilities}=forward(row.x,model);
      const p=Math.max(probabilities[row.y],1e-12);totalLoss-=Math.log(p);
      const gradLogit=probabilities.slice();gradLogit[row.y]-=1;
      const gradHidden=new Float64Array(hiddenSize);
      for(let c=0;c<classes.length;c++){
        const g=gradLogit[c],offset=c*hiddenSize;
        for(let h=0;h<hiddenSize;h++){gradHidden[h]+=g*model.weights.w2[offset+h];model.weights.w2[offset+h]-=learningRate*g*hidden[h]}
        model.weights.b2[c]-=learningRate*g;
      }
      for(let h=0;h<hiddenSize;h++){
        const g=gradHidden[h]*(1-hidden[h]*hidden[h]),offset=h*inputSize;
        for(let k=0;k<inputSize;k++)model.weights.w1[offset+k]-=learningRate*g*row.x[k];
        model.weights.b1[h]-=learningRate*g;
      }
    }
    lossHistory.push(Number((totalLoss/normalized.length).toFixed(6)));
  }
  model.training.lossHistory=lossHistory;
  return model;
}

/**
 * Public trainer. It always compiles from DH-39 samples before fitting;
 * callers cannot inject an arbitrary precompiled feature matrix.
 */
export function trainDH46FromSamples(samples,options={}){
  const {contextRadius=2,...trainingOptions}=options;
  const dataset=compileDH46FrameDataset(samples,{contextRadius});
  const model=trainDH46Internal(dataset,trainingOptions);
  return {model,datasetSummary:{examples:dataset.examples.length,sampleIds:dataset.sampleIds,
    melBins:dataset.melBins,contextRadius:dataset.contextRadius,acousticConfig:dataset.acousticConfig,
    rejectedSamples:dataset.rejectedSamples}};
}

/** Classify each DH-42 frame; confidence is a raw softmax score, not calibrated probability. */
function validateDH46Model(model){
  if(!model||model.schema!==DH46_MODEL_SCHEMA||!Array.isArray(model.classes)||model.classes.length!==model.classCount||
     !Number.isInteger(model.inputSize)||model.inputSize<1||model.inputSize>MAX_INPUT||
     !Number.isInteger(model.hiddenSize)||model.hiddenSize<4||model.hiddenSize>MAX_HIDDEN||
     !Number.isInteger(model.classCount)||model.classCount<2||model.classCount>MAX_CLASSES||
     !Number.isInteger(model.melBins)||model.melBins<8||model.melBins>128||
     !Number.isInteger(model.contextRadius)||model.contextRadius<0||model.contextRadius>8||
     !model.weights||!model.normalization)throw new TypeError("DH46_MODEL_INVALID");
  const w=model.weights;
  if(!Array.isArray(w.w1)||w.w1.length!==model.inputSize*model.hiddenSize||
     !Array.isArray(w.b1)||w.b1.length!==model.hiddenSize||
     !Array.isArray(w.w2)||w.w2.length!==model.hiddenSize*model.classCount||
     !Array.isArray(w.b2)||w.b2.length!==model.classCount||
     !Array.isArray(model.normalization.mean)||model.normalization.mean.length!==model.inputSize||
     !Array.isArray(model.normalization.std)||model.normalization.std.length!==model.inputSize)throw new TypeError("DH46_MODEL_SHAPE_INVALID");
  if([...w.w1,...w.b1,...w.w2,...w.b2,...model.normalization.mean,...model.normalization.std].some(v=>!finite(v)))throw new TypeError("DH46_MODEL_NONFINITE_WEIGHT");
  if(model.normalization.std.some(v=>v<=0)||model.classes.some(x=>typeof x!=="string"||!x)||new Set(model.classes).size!==model.classes.length)throw new TypeError("DH46_MODEL_METADATA_INVALID");
}
export function inferDH46(model,acoustic){
  validateDH46Model(model);
  if(!acoustic||!Array.isArray(acoustic.frames)||!acoustic.frames.length||!Number.isInteger(acoustic.sampleRate)||acoustic.sampleRate<8000||acoustic.sampleRate>192000)throw new TypeError("DH42_ACOUSTIC_FEATURES_REQUIRED");
  if(acoustic.method!=="CPU_STFT_MEL_AUTOCORRELATION"||acoustic.frames[0]?.mel?.length!==model.melBins)throw new RangeError("DH42_MEL_DIMENSION_MISMATCH");
  if(model.acousticConfig&&JSON.stringify({sampleRate:acoustic.sampleRate,frameMs:acoustic.frameMs,hopMs:acoustic.hopMs,nfft:acoustic.nfft,melBins:acoustic.frames[0].mel.length})!==JSON.stringify(model.acousticConfig))throw new RangeError("DH42_ACOUSTIC_CONFIG_MISMATCH");
  const results=[];
  for(let i=0;i<acoustic.frames.length;i++){
    const frame=acoustic.frames[i];
    const raw=contextVector(acoustic.frames,i,acoustic.sampleRate,model.melBins,model.contextRadius);
    if(raw.length!==model.inputSize)throw new RangeError("DH46_INPUT_SIZE_MISMATCH");
    const x=normalize(raw,model.normalization.mean,model.normalization.std);
    const {probabilities}=forward(x,model);
    let best=0;for(let c=1;c<probabilities.length;c++)if(probabilities[c]>probabilities[best])best=c;
    results.push({frameIndex:i,centerMs:frame.centerMs,label:model.classes[best],
      confidence:Number(probabilities[best].toFixed(6))});
  }
  return {schema:"aivault.dh46.acoustic-inference.v1",engine:model.engine,
    modelVersion:model.version,frames:results,modelInference:true,
    confidenceNote:"Softmax scores are uncalibrated and are not probabilities of correctness."};
}
