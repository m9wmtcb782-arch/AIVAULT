/**
 * DH-50 — Rights-gated evaluation of DH-47 forced-alignment timing.
 * DH-47 receives the target phone sequence as input; phone labels are NOT recognition output.
 * This evaluator therefore reports target-sequence consistency and interval timing, not phoneme accuracy.
 */
export const DH50_SCHEMA="aivault.dh50.alignment-evaluation.v1";
const finite=Number.isFinite,fail=code=>{throw new TypeError(code)};
const median=a=>{if(!a.length)return null;const s=[...a].sort((x,y)=>x-y),m=(s.length-1)/2;return s.length%2?s[Math.floor(m)]:(s[m]+s[m+1])/2};
const percentile=(a,p)=>{if(!a.length)return null;const s=[...a].sort((x,y)=>x-y),i=(s.length-1)*p,l=Math.floor(i),h=Math.ceil(i);return s[l]+(s[h]-s[l])*(i-l)};
const mean=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:null;
const validHash=x=>typeof x==="string"&&/^[a-f0-9]{64}$/i.test(x);
function validateSegments(segments,label,durationMs){
 if(!Array.isArray(segments)||!segments.length||segments.length>10000)fail("DH50_"+label+"_SEGMENTS_INVALID");
 let end=-Infinity;const indices=new Set();
 for(let i=0;i<segments.length;i++){
  const s=segments[i];
  if(!Number.isInteger(s.targetIndex)||s.targetIndex<0||indices.has(s.targetIndex))throw new TypeError("DH50_"+label+"_TARGET_INDEX_INVALID:"+i);
  indices.add(s.targetIndex);
  if(typeof s.phone!=="string"||!s.phone.trim()||!finite(s.startMs)||!finite(s.endMs)||s.startMs<0||s.endMs<=s.startMs||s.endMs>durationMs+1)
   throw new RangeError("DH50_"+label+"_SEGMENT_INVALID:"+i);
  if(s.startMs<end-1e-6)throw new RangeError("DH50_"+label+"_SEGMENTS_OVERLAP_OR_UNSORTED:"+i);
  end=s.endMs;
 }
 return indices;
}
function intervalMetrics(g,p){
 const intersection=Math.max(0,Math.min(g.endMs,p.endMs)-Math.max(g.startMs,p.startMs));
 const union=Math.max(g.endMs,p.endMs)-Math.min(g.startMs,p.startMs);
 const gd=g.endMs-g.startMs,pd=p.endMs-p.startMs;
 return {iou:union?intersection/union:0,goldCoverage:gd?intersection/gd:0,predictionPrecision:pd?intersection/pd:0,
  startErrorMs:Math.abs(p.startMs-g.startMs),endErrorMs:Math.abs(p.endMs-g.endMs),durationErrorMs:Math.abs(pd-gd)};
}
export function evaluateDH50Alignment(prediction,gold,options={}){
 if(prediction?.schema!=="aivault.dh47.forced-alignment.v1")fail("DH50_DH47_PREDICTION_REQUIRED");
 if(gold?.schema!=="aivault.dh50.gold-alignment.v1")fail("DH50_GOLD_SCHEMA_REQUIRED");
 if(gold.rights?.consentConfirmed!==true||gold.rights?.reviewerApproved!==true||
  !String(gold.rights?.usageScope??"").toLowerCase().includes("evaluation"))throw new Error("DH50_EVALUATION_RIGHTS_GATE_FAILED");
 if(!validHash(gold.sourceAudioSha256)||!validHash(prediction.sourceAudioSha256))fail("DH50_SOURCE_AUDIO_HASH_REQUIRED");
 if(gold.sourceAudioSha256.toLowerCase()!==prediction.sourceAudioSha256.toLowerCase())throw new Error("DH50_SOURCE_AUDIO_HASH_MISMATCH");
 if(typeof gold.sampleId!=="string"||!gold.sampleId.trim())fail("DH50_GOLD_SAMPLE_ID_REQUIRED");
 const training=options.trainingProvenance??{};
 if((training.sourceSampleIds??[]).includes(gold.sampleId))throw new Error("DH50_SAMPLE_LEAKAGE_DETECTED");
 if((training.sourceAudioSha256??[]).some(h=>String(h).toLowerCase()===gold.sourceAudioSha256.toLowerCase()))throw new Error("DH50_AUDIO_HASH_LEAKAGE_DETECTED");
 const durationMs=gold.durationMs;
 if(!finite(durationMs)||durationMs<=0||durationMs>600000)fail("DH50_DURATION_INVALID");
 const goldIndices=validateSegments(gold.segments,"GOLD",durationMs),predIndices=validateSegments(prediction.segments,"PREDICTION",durationMs);
 const goldByIndex=new Map(gold.segments.map(s=>[s.targetIndex,s])),predByIndex=new Map(prediction.segments.map(s=>[s.targetIndex,s]));
 const matchedIndices=[...goldIndices].filter(i=>predIndices.has(i)).sort((a,b)=>a-b);
 const missing=[...goldIndices].filter(i=>!predIndices.has(i)).sort((a,b)=>a-b),extra=[...predIndices].filter(i=>!goldIndices.has(i)).sort((a,b)=>a-b);
 const records=[],byPhone=Object.create(null),sequenceMismatches=[];
 for(const index of matchedIndices){
  const g=goldByIndex.get(index),p=predByIndex.get(index),same=g.phone.normalize("NFC").toLowerCase()===p.phone.normalize("NFC").toLowerCase();
  if(!same)sequenceMismatches.push({targetIndex:index,goldPhone:g.phone,predictedPhone:p.phone});
  const metrics=intervalMetrics(g,p),phone=g.phone,stat=byPhone[phone]??={count:0,iou:[],start:[],end:[],duration:[]};
  stat.count++;stat.iou.push(metrics.iou);stat.start.push(metrics.startErrorMs);stat.end.push(metrics.endErrorMs);stat.duration.push(metrics.durationErrorMs);
  const vowelVisemes=["aa","E","I","O","U"];
  const sustained=g.sustainedVowel===true||(vowelVisemes.includes(g.viseme)&&(g.endMs-g.startMs)>=(options.sustainThresholdMs??180));
  records.push({targetIndex:index,goldPhone:g.phone,predictedPhone:p.phone,targetPhoneSequenceMatch:same,...metrics,sustainedVowel:sustained});
 }
 const starts=records.map(r=>r.startErrorMs),ends=records.map(r=>r.endErrorMs),durations=records.map(r=>r.durationErrorMs),ious=records.map(r=>r.iou),coverage=records.map(r=>r.goldCoverage);
 const sustained=records.filter(r=>r.sustainedVowel),sustainedErrors=sustained.map(r=>r.durationErrorMs),perPhone={};
 for(const [phone,s] of Object.entries(byPhone).sort(([a],[b])=>a.localeCompare(b)))
  perPhone[phone]={count:s.count,meanIoU:mean(s.iou),medianStartErrorMs:median(s.start),medianEndErrorMs:median(s.end),medianDurationErrorMs:median(s.duration)};
 return Object.freeze({
  schema:DH50_SCHEMA,method:"TARGET_INDEX_MATCHED_GOLD_VS_DH47_INTERVAL_COMPARISON",
  status:"EVALUATED_DESCRIPTIVE_METRICS_NOT_QUALITY_CERTIFICATION",
  sampleAudioSha256:gold.sourceAudioSha256.toLowerCase(),goldSampleCount:gold.segments.length,predictedSegmentCount:prediction.segments.length,
  pairedSegments:records.length,missingTargetIndices:missing,extraTargetIndices:extra,
  targetPhoneSequenceAgreement:records.length?records.filter(r=>r.targetPhoneSequenceMatch).length/records.length:null,
  targetPhoneSequenceMismatches:sequenceMismatches,
  meanIntersectionOverUnion:mean(ious),meanGoldTimeCoverage:mean(coverage),
  boundaryErrorMs:{startMean:mean(starts),startMedian:median(starts),startP95:percentile(starts,.95),endMean:mean(ends),endMedian:median(ends),endP95:percentile(ends,.95)},
  durationErrorMs:{mean:mean(durations),median:median(durations),p95:percentile(durations,.95)},
  sustainedVowelEvaluation:{count:sustained.length,meanDurationErrorMs:mean(sustainedErrors),medianDurationErrorMs:median(sustainedErrors)},
  alignmentCompleteness:gold.segments.length?records.length/gold.segments.length:0,
  leakageCheck:"PASSED_SAMPLE_AND_AUDIO_HASH_DISJOINTNESS",rightsGate:"DH50_REVIEWED_CONSENTED_EVALUATION_SCOPE",
  perPhone,segmentDetails:records.map(Object.freeze),
  limitations:Object.freeze(["DH47_IS_FORCED_ALIGNMENT_NOT_PHONEME_RECOGNITION","TARGET_PHONE_SEQUENCE_AGREEMENT_IS_NOT_RECOGNITION_ACCURACY",
   "INDEX_MATCHING_REQUIRES_SHARED_TARGET_INDEX_ANNOTATION","BOUNDARY_METRICS_DEPEND_ON_ANNOTATOR_CONSISTENCY",
   "NO_VOCAL_SOURCE_SEPARATION_OR_SINGING_CLASSIFICATION","NO_HUMAN_PERCEPTUAL_LIP_SYNC_SCORE","METRICS_DO_NOT_PROVE_MODEL_ACCURACY"])
 });
}
