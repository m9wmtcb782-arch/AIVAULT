/**
 * DH-66 CPU CTC singing-phone inference runtime.
 * Consumes DH-42 log-Mel frames, rebuilds the exact DH-49 context window,
 * verifies an AIVAULT-owned DH-65 checkpoint, and greedily decodes phones.
 */
import { verifyDh65Checkpoint, inferDh65CtcFrames, decodeDh65Greedy } from "./dh65-ctc-singing-recognizer.mjs";
const finite=Number.isFinite, SHA256=/^[a-f0-9]{64}$/i;
function assert(ok,code){if(!ok)throw new TypeError(code)}
function buildFrames(spectrum,contract){
 assert(spectrum?.method==="CPU_STFT_MEL_AUTOCORRELATION"&&Array.isArray(spectrum.frames)&&spectrum.frames.length>0,"DH42_SPECTRUM_RESULT_REQUIRED");
 assert(spectrum.frames.length<=6000,"DH66_FRAME_COUNT_LIMIT_EXCEEDED");
 assert(contract&&typeof contract==="object","FEATURE_CONTRACT_REQUIRED");
 const {baseMelBins,contextRadius,edgeMode,frameMs,hopMs,sampleRate}=contract;
 assert(Number.isInteger(baseMelBins)&&baseMelBins>=8&&baseMelBins<=128,"BASE_MEL_BINS_INVALID");
 assert(Number.isInteger(contextRadius)&&contextRadius>=1&&contextRadius<=10,"CONTEXT_RADIUS_INVALID");
 assert(["replicate","zero"].includes(edgeMode),"CONTEXT_EDGE_MODE_INVALID");
 assert(finite(frameMs)&&frameMs>0&&finite(hopMs)&&hopMs>0&&finite(sampleRate)&&sampleRate>0,"FEATURE_TIMING_INVALID");
 assert(spectrum.melBins===baseMelBins&&spectrum.frameMs===frameMs&&spectrum.hopMs===hopMs&&spectrum.sampleRate===sampleRate,"DH42_FEATURE_CONTRACT_MISMATCH");
 const dimension=baseMelBins*(2*contextRadius+1),frames=spectrum.frames.map((frame,i)=>{
  assert(Array.isArray(frame.mel)&&frame.mel.length===baseMelBins&&frame.mel.every(finite),"DH42_MEL_FRAME_INVALID:"+i);
  assert(finite(frame.centerMs)&&(i===0||frame.centerMs>spectrum.frames[i-1].centerMs),"DH42_FRAME_TIMES_INVALID");
  const features=[];
  for(let offset=-contextRadius;offset<=contextRadius;offset++){
   let j=i+offset;
   if(j<0||j>=spectrum.frames.length){
    if(edgeMode==="replicate"){j=Math.max(0,Math.min(spectrum.frames.length-1,j));features.push(...spectrum.frames[j].mel)}
    else features.push(...Array(baseMelBins).fill(0));
   }else features.push(...spectrum.frames[j].mel);
  }
  return{centerMs:frame.centerMs,features};
 });
 return{frames,dimension};
}
function validateModel(model,contract,dimension){
 assert(model?.architecture==="AIVAULT_DH65_CTC_FRAME_MLP_V1","DH65_MODEL_REQUIRED");
 assert(model.blankId===0&&Number.isInteger(model.inputDim)&&model.inputDim===dimension,"DH65_FEATURE_DIMENSION_MISMATCH");
 assert(model.featureSpec?.type==="LOG_MEL"&&model.featureSpec.dimension===dimension,"DH65_TRAINING_FEATURE_SPEC_MISMATCH");
 for(const key of ["melBins","contextRadius","edgeMode","frameMs","hopMs","sampleRate"]){
  if(model.featureSpec[key]!==undefined)assert(model.featureSpec[key]===contract[key],"DH65_TRAINING_FEATURE_CONTRACT_MISMATCH:"+key);
 }
 const H=model.hiddenSize,C=model.classCount,D=model.inputDim;
 assert(Number.isInteger(H)&&H>=4&&H<=128&&Number.isInteger(C)&&C===model.phoneInventory?.length+1,"DH65_MODEL_SHAPE_INVALID");
 const matrix=(a,r,c)=>Array.isArray(a)&&a.length===r&&a.every(row=>Array.isArray(row)&&row.length===c&&row.every(finite));
 const vector=(a,n)=>Array.isArray(a)&&a.length===n&&a.every(finite);
 assert(matrix(model.w1,H,D)&&vector(model.b1,H)&&matrix(model.wOut,C,H)&&vector(model.bOut,C),"DH65_MODEL_TENSOR_SHAPE_INVALID");
 assert(vector(model.normalization?.mean,D)&&vector(model.normalization?.scale,D)&&model.normalization.scale.every(x=>x>0),"DH65_NORMALIZATION_INVALID");
 assert(Array.isArray(model.phoneInventory)&&model.phoneInventory.length>=2&&model.phoneInventory.every(x=>typeof x==="string"&&x.trim())&&new Set(model.phoneInventory).size===model.phoneInventory.length,"DH65_PHONE_INVENTORY_INVALID");
}
function collapseWithTimes(rows,inventory,centers,durationMs,frameMs){
 const spans=[];let previous=0,current=null;
 const boundary=i=>i<=0?Math.max(0,centers[0]-frameMs/2):i>=centers.length?Math.min(durationMs,centers.at(-1)+frameMs/2):(centers[i-1]+centers[i])/2;
 for(let i=0;i<rows.length;i++){
  let best=0;for(let j=1;j<rows[i].length;j++)if(rows[i][j]>rows[i][best])best=j;
  if(best===0){if(current){current.endFrame=i;spans.push(current);current=null}}
  else if(best!==previous){
   if(current){current.endFrame=i;spans.push(current)}
   current={symbol:inventory[best-1],phoneId:best-1,startFrame:i,endFrame:i+1,confidence:rows[i][best]};
  }else if(current){current.endFrame=i+1;current.confidence=Math.max(current.confidence,rows[i][best])}
  previous=best;
 }
 if(current){current.endFrame=rows.length;spans.push(current)}
 return spans.map((s,index)=>({...s,index,startMs:boundary(s.startFrame),endMs:boundary(s.endFrame),durationMs:Math.max(0,boundary(s.endFrame)-boundary(s.startFrame)),requiresHumanReview:true}));
}
export async function runDh66CtcSingingRecognition({spectrum,checkpoint,featureContract,sourceAudioSha256}={}){
 assert(SHA256.test(sourceAudioSha256||""),"SOURCE_AUDIO_SHA256_REQUIRED");
 const integrity=await verifyDh65Checkpoint(checkpoint);assert(integrity.valid,"DH65_CHECKPOINT_SHA256_MISMATCH");
 const context=buildFrames(spectrum,featureContract),model=checkpoint.model;
 validateModel(model,featureContract,context.dimension);
 const macs=context.frames.length*model.hiddenSize*(model.inputDim+model.classCount);
 assert(macs<=80_000_000,"DH66_INFERENCE_COMPUTE_BUDGET_EXCEEDED");
 const frameProbabilities=inferDh65CtcFrames(context.frames.map(x=>x.features),model);
 const recognizedPhones=decodeDh65Greedy(frameProbabilities,model.phoneInventory);
 const segments=collapseWithTimes(frameProbabilities,model.phoneInventory,context.frames.map(x=>x.centerMs),spectrum.durationMs,featureContract.frameMs);
 return Object.freeze({
  schemaVersion:"1.0.0",method:"DH66_DH65_CTC_CPU_SINGING_PHONE_RECOGNITION",
  sourceAudioSha256:sourceAudioSha256.toLowerCase(),durationMs:spectrum.durationMs,
  checkpointSha256:integrity.actualSha256,modelArchitecture:model.architecture,
  phoneInventory:model.phoneInventory.slice(),recognizedPhones,segments,
  frameTimesMs:context.frames.map(x=>x.centerMs),frameProbabilities,
  summary:{frameCount:frameProbabilities.length,recognizedPhoneCount:recognizedPhones.length,segmentCount:segments.length},
  status:"CANDIDATE_REQUIRES_HUMAN_REVIEW",automaticLyricRecognition:false,
  modelInference:true,uploaded:false,
  limitations:[
   "This predicts phone symbols, not lyric text; a separately validated G2P and lexicon are required.",
   "Greedy CTC decoding is a baseline and may produce insertions, deletions, and repeats on real singing.",
   "No real singing corpus or held-out singer evaluation has verified this checkpoint.",
   "The model is not yet singing-specialized for melisma, vibrato, accompaniment, or backing vocals.",
   "All predicted phones and time boundaries require human review."
  ]
 });
}
