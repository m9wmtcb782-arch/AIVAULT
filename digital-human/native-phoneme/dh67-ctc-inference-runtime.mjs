/**
 * DH-67 CPU inference runtime for AIVAULT-owned DH-66 CTC checkpoints.
 * Consumes DH-42 log-Mel frames, rebuilds the checkpoint's DH-49 context,
 * verifies checkpoint integrity, emits CTC logits, and decodes phone candidates.
 */
import { decodeDh65CtcGreedy } from "./dh65-ctc-core.mjs";
const finite=Number.isFinite, SHA256=/^[a-f0-9]{64}$/i;
function assert(ok,code,Type=TypeError){if(!ok)throw new Type(code)}
async function digest(bytes){
  assert(globalThis.crypto?.subtle,"WEB_CRYPTO_SHA256_UNAVAILABLE");
  const value=await globalThis.crypto.subtle.digest("SHA-256",bytes);
  return [...new Uint8Array(value)].map(v=>v.toString(16).padStart(2,"0")).join("");
}
export async function verifyDh67Checkpoint(checkpoint){
  assert(checkpoint?.schemaVersion==="1.0.0"&&checkpoint.integrity==="SHA256_OF_CANONICAL_PAYLOAD"&&SHA256.test(checkpoint.checkpointSha256||""),"DH67_CHECKPOINT_ENVELOPE_INVALID");
  const {checkpointSha256,integrity,...payload}=checkpoint;
  const actual=await digest(new TextEncoder().encode(JSON.stringify(payload)));
  return {valid:actual===checkpointSha256.toLowerCase(),expected:checkpointSha256.toLowerCase(),actual};
}
function validateModel(model){
  assert(model?.architecture==="AIVAULT_DH66_CTC_FRAME_MLP_V1","DH66_CTC_MODEL_REQUIRED");
  const {inputDim,hiddenSize,classCount,phoneCount}=model;
  assert(Number.isInteger(inputDim)&&inputDim>=8&&inputDim<=2048,"DH67_INPUT_DIM_INVALID");
  assert(Number.isInteger(hiddenSize)&&hiddenSize>=4&&hiddenSize<=256,"DH67_HIDDEN_SIZE_INVALID");
  assert(Number.isInteger(phoneCount)&&phoneCount>=2&&phoneCount<=256&&classCount===phoneCount+1,"DH67_CLASS_COUNT_INVALID");
  assert(model.blankId===phoneCount,"DH67_BLANK_INDEX_INVALID");
  assert(Array.isArray(model.phoneInventory)&&model.phoneInventory.length===phoneCount&&new Set(model.phoneInventory).size===phoneCount,"DH67_PHONE_INVENTORY_INVALID");
  const matrix=(x,r,c)=>Array.isArray(x)&&x.length===r&&x.every(row=>Array.isArray(row)&&row.length===c&&row.every(finite));
  const vector=(x,n)=>Array.isArray(x)&&x.length===n&&x.every(finite);
  assert(matrix(model.w1,hiddenSize,inputDim)&&vector(model.b1,hiddenSize),"DH67_HIDDEN_WEIGHTS_INVALID");
  assert(matrix(model.wOut,classCount,hiddenSize)&&vector(model.bOut,classCount),"DH67_OUTPUT_WEIGHTS_INVALID");
  assert(model.normalization&&vector(model.normalization.mean,inputDim)&&vector(model.normalization.scale,inputDim)&&model.normalization.scale.every(v=>v>0),"DH67_NORMALIZATION_INVALID");
  const f=model.featureSpec;
  assert(f?.type==="DH49_CONTEXT_LOG_MEL"&&f.dimension===inputDim&&
    f.dimension===f.baseMelBins*(2*f.contextRadius+1)&&
    ["replicate","zero"].includes(f.edgeMode),"DH67_FEATURE_CONTRACT_INVALID");
  return model;
}
function makeFeatures(spectrum,f){
  assert(spectrum?.method==="CPU_STFT_MEL_AUTOCORRELATION"&&Array.isArray(spectrum.frames)&&spectrum.frames.length>0,"DH42_SPECTRUM_REQUIRED");
  assert(spectrum.frames.length<=6000,"DH67_FRAME_LIMIT_EXCEEDED");
  assert(spectrum.melBins===f.baseMelBins&&spectrum.frameMs===f.frameMs&&spectrum.hopMs===f.hopMs&&spectrum.sampleRate===f.sampleRate,"DH67_DH42_FEATURE_MISMATCH");
  const radius=f.contextRadius,bins=f.baseMelBins;
  return spectrum.frames.map((frame,index)=>{
    assert(Array.isArray(frame.mel)&&frame.mel.length===bins&&frame.mel.every(finite)&&finite(frame.centerMs),"DH67_MEL_FRAME_INVALID");
    const features=[];
    for(let offset=-radius;offset<=radius;offset++){
      let k=index+offset;
      if(k<0||k>=spectrum.frames.length){
        if(f.edgeMode==="zero")features.push(...new Array(bins).fill(0));
        else{ k=Math.max(0,Math.min(spectrum.frames.length-1,k));features.push(...spectrum.frames[k].mel); }
      }else features.push(...spectrum.frames[k].mel);
    }
    assert(features.length===f.dimension,"DH67_CONTEXT_DIMENSION_INVALID");
    return {timeMs:frame.centerMs,features};
  });
}
function logitsFor(features,model){
  const x=features.map((v,i)=>Math.max(-8,Math.min(8,(v-model.normalization.mean[i])/model.normalization.scale[i])));
  const hidden=model.w1.map((w,i)=>Math.max(0,w.reduce((s,v,j)=>s+v*x[j],model.b1[i])));
  return model.wOut.map((w,i)=>w.reduce((s,v,j)=>s+v*hidden[j],model.bOut[i]));
}
export async function runDh67CtcInference({spectrum,checkpoint,sourceAudioSha256,maxFrames=6000}={}){
  assert(SHA256.test(sourceAudioSha256||""),"DH67_SOURCE_AUDIO_HASH_REQUIRED");
  const integrity=await verifyDh67Checkpoint(checkpoint);
  assert(integrity.valid,"DH67_CHECKPOINT_SHA256_MISMATCH");
  const model=validateModel(checkpoint.model);
  const frames=makeFeatures(spectrum,model.featureSpec);
  assert(frames.length<=maxFrames&&Number.isInteger(maxFrames)&&maxFrames>0,"DH67_FRAME_LIMIT_INVALID");
  const estimatedMacs=frames.length*model.hiddenSize*(model.inputDim+model.classCount);
  assert(estimatedMacs<=80000000,"DH67_INFERENCE_BUDGET_EXCEEDED",RangeError);
  const logits=frames.map(frame=>logitsFor(frame.features,model));
  const decoded=decodeDh65CtcGreedy({logits,phoneInventory:model.phoneInventory,blankId:model.blankId});
  return Object.freeze({
    schemaVersion:"1.0.0",method:"DH67_DH66_CTC_CPU_INFERENCE",
    sourceAudioSha256:sourceAudioSha256.toLowerCase(),durationMs:spectrum.durationMs,hopMs:spectrum.hopMs,
    checkpointSha256:integrity.actual,modelArchitecture:model.architecture,
    featureContract:model.featureSpec,frameTimesMs:frames.map(f=>f.timeMs),
    logits,decoded,blankId:model.blankId,
    status:checkpoint.provenance?.realCorpusVerified===true?"MODEL_CORPUS_VERIFIED_BY_CALLER":"REAL_CORPUS_NOT_VERIFIED",
    requiresHumanReview:true,modelInference:true,uploaded:false,
    limitations:[
      "This performs inference only when a DH-66 checkpoint is supplied; it does not train weights.",
      "Greedy CTC output is an unreviewed phone sequence candidate, not verified lyric transcription or word-level timing.",
      "The current frame MLP has no recurrence or attention and is not singing-specialized.",
      "Accompaniment, vibrato, melisma, sustained vowels, and source separation remain unresolved.",
      "Checkpoint digest verifies payload integrity, not data rights, model accuracy, or provenance."
    ]
  });
}
