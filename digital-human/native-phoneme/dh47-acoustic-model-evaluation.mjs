/**
 * DH-47 — Rights-gated held-out evaluation for the DH-46 acoustic phone model.
 * Evaluation is sample/audio-disjoint and reports frame-level phone metrics.
 */
import { validateCorpusSample } from "./dh39-corpus-schema.mjs";
import { inferDH46, DH46_MODEL_SCHEMA } from "./dh46-native-acoustic-neural-core.mjs";

const finite=Number.isFinite;

export function evaluateDH47AcousticModel(model,samples,{minConfidence=0}={}){
 if(!model||model.schema!==DH46_MODEL_SCHEMA)throw new TypeError("DH46_MODEL_REQUIRED");
 if(!Array.isArray(samples)||!samples.length)throw new TypeError("DH39_HELDOUT_SAMPLES_REQUIRED");
 if(!finite(minConfidence)||minConfidence<0||minConfidence>1)throw new RangeError("MIN_CONFIDENCE_INVALID");
 const trainedIds=new Set(model.training?.sourceSampleIds??[]);
 const trainedHashes=new Set(model.training?.sourceAudioSha256??[]);
 const seenIds=new Set(),seenHashes=new Set();
 const confusion=Object.create(null),perPhone=Object.create(null);
 let totalFrames=0,correctFrames=0,rejectedFrames=0,exactSamples=0,sampleCount=0;
 const sampleReports=[];
 for(const sample of samples){
  const checked=validateCorpusSample(sample);
  if(!checked.ok){const error=new Error("DH-39 held-out sample validation failed: "+sample?.sampleId);error.validation=checked;throw error}
  if(sample.annotation.status!=="approved")throw new Error("DH47_SAMPLE_NOT_APPROVED_"+sample.sampleId);
  if(sample.rights.consentConfirmed!==true||!String(sample.rights.usageScope).toLowerCase().includes("evaluation")){
   throw new Error("DH47_EVALUATION_RIGHTS_OR_CONSENT_MISSING_"+sample.sampleId);
  }
  if(trainedIds.has(sample.sampleId))throw new Error("DH47_SAMPLE_LEAKAGE_"+sample.sampleId);
  if(seenIds.has(sample.sampleId))throw new Error("DH47_DUPLICATE_SAMPLE_ID_"+sample.sampleId);
  seenIds.add(sample.sampleId);
  if(trainedHashes.has(sample.audio.sha256))throw new Error("DH47_AUDIO_LEAKAGE_"+sample.sampleId);
  if(seenHashes.has(sample.audio.sha256))throw new Error("DH47_DUPLICATE_AUDIO_HASH_"+sample.sampleId);
  seenHashes.add(sample.audio.sha256);
  const acoustic=sample.acoustic;
  if(!acoustic||acoustic.sourceAudioSha256?.toLowerCase()!==sample.audio.sha256.toLowerCase()){
   throw new Error("DH47_SOURCE_AUDIO_HASH_MISMATCH_"+sample.sampleId);
  }
  if(acoustic.sampleRate!==sample.audio.sampleRateHz||
     !finite(acoustic.durationMs)||Math.abs(acoustic.durationMs-sample.audio.durationMs)>2){
   throw new Error("DH47_ACOUSTIC_METADATA_MISMATCH_"+sample.sampleId);
  }
  const predicted=inferDH46(model,acoustic).frames;
  const units=sample.annotation.units;
  let unitIndex=0,sampleFrames=0,sampleCorrect=0;
  for(let i=0;i<acoustic.frames.length;i++){
   const frame=acoustic.frames[i];
   if(!finite(frame.centerMs)||frame.centerMs<0||frame.centerMs>sample.audio.durationMs||
      (i&&frame.centerMs<=acoustic.frames[i-1].centerMs)){
    throw new Error("DH47_FRAME_TIMELINE_INVALID_"+sample.sampleId);
   }
   while(unitIndex<units.length&&units[unitIndex].endMs<=frame.centerMs)unitIndex++;
   const unit=units[unitIndex];
   if(!unit||frame.centerMs<unit.startMs||frame.centerMs>=unit.endMs)continue;
   const output=predicted[i];
   const rejected=output.confidence<minConfidence;
   const guess=rejected?"<REJECTED>":output.label;
   const actual=unit.phone.trim();
   totalFrames++;sampleFrames++;
   if(rejected)rejectedFrames++;
   if(guess===actual){correctFrames++;sampleCorrect++}
   (confusion[actual]??=Object.create(null))[guess]=(confusion[actual]?.[guess]??0)+1;
   const stat=perPhone[actual]??={total:0,correct:0,rejected:0};
   stat.total++;if(guess===actual)stat.correct++;if(rejected)stat.rejected++;
  }
  if(!sampleFrames)throw new Error("DH47_NO_LABELLED_FRAMES_"+sample.sampleId);
  if(sampleCorrect===sampleFrames)exactSamples++;
  sampleCount++;
  sampleReports.push({sampleId:sample.sampleId,labelledFrames:sampleFrames,correctFrames:sampleCorrect,
   frameAccuracy:sampleCorrect/sampleFrames});
 }
 if(!totalFrames)throw new Error("DH47_NO_EVALUABLE_FRAMES");
 const perPhoneResult={};
 for(const [phone,stat] of Object.entries(perPhone).sort(([a],[b])=>a.localeCompare(b))){
  perPhoneResult[phone]={...stat,accuracy:stat.correct/stat.total};
 }
 const confusionResult={};
 for(const [phone,counts] of Object.entries(confusion).sort(([a],[b])=>a.localeCompare(b))){
  confusionResult[phone]=Object.fromEntries(Object.entries(counts).sort(([a],[b])=>a.localeCompare(b)));
 }
 return {
  schema:"aivault.dh47.acoustic-evaluation.v1",modelSchema:model.schema,
  samples:sampleCount,totalFrames,correctFrames,rejectedFrames,
  frameAccuracy:correctFrames/totalFrames,
  coverage:(totalFrames-rejectedFrames)/totalFrames,
  acceptedFrameAccuracy:(totalFrames-rejectedFrames)?correctFrames/(totalFrames-rejectedFrames):0,
  exactSampleAccuracy:exactSamples/sampleCount,exactSamples,
  minConfidence,confidenceNote:"DH46 softmax scores are uncalibrated; minConfidence is a raw-score rejection threshold.",
  leakageCheck:"PASSED_SAMPLE_AND_AUDIO_HASH_DISJOINTNESS",
  speakerIndependent:null,
  speakerIndependenceStatus:"NOT_VERIFIED_MODEL_DOES_NOT_RETAIN_SPEAKER_IDENTIFIERS",
  perPhone:perPhoneResult,confusion:confusionResult,sampleReports
 };
}
