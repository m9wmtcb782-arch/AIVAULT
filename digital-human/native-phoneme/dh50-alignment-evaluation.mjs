/**
 * DH-50 — Rights-gated alignment and lip-sync evaluation.
 * Compares DH-47 predictions with independently reviewed gold phone intervals.
 * Metrics are descriptive; this module does not certify model quality.
 */
export const DH50_SCHEMA="aivault.dh50.alignment-evaluation.v1";
const finite=Number.isFinite;
const fail=code=>{throw new TypeError(code)};
const round=(n,d=3)=>Number(n.toFixed(d));
const median=values=>{if(!values.length)return null;const a=[...values].sort((x,y)=>x-y),m=(a.length-1)/2;return a.length%2?a[Math.floor(m)]:(a[m]+a[m+1])/2};
const percentile=(values,p)=>{if(!values.length)return null;const a=[...values].sort((x,y)=>x-y),i=(a.length-1)*p,l=Math.floor(i),h=Math.ceil(i);return a[l]+(a[h]-a[l])*(i-l)};
const mean=values=>values.length?values.reduce((s,x)=>s+x,0)/values.length:null;
const validHash=x=>typeof x==="string"&&/^[a-f0-9]{64}$/i.test(x);
function validateSegments(segments,label,durationMs){
 if(!Array.isArray(segments)||!segments.length||segments.length>10000)fail("DH50_"+label+"_SEGMENTS_INVALID");
 let end=-Infinity;
 for(let i=0;i<segments.length;i++){
  const s=segments[i];
  if(typeof s.phone!=="string"||!s.phone.trim()||!finite(s.startMs)||!finite(s.endMs)||s.startMs<0||s.endMs<=s.startMs||s.endMs>durationMs+1)
   throw new RangeError("DH50_"+label+"_SEGMENT_INVALID:"+i);
  if(s.startMs<end-1e-6)throw new RangeError("DH50_"+label+"_SEGMENTS_OVERLAP_OR_UNSORTED:"+i);
  end=s.endMs;
 }
}
function intervalMetrics(gold,pred){
 const intersection=Math.max(0,Math.min(gold.endMs,pred.endMs)-Math.max(gold.startMs,pred.startMs));
 const union=Math.max(gold.endMs,pred.endMs)-Math.min(gold.startMs,pred.startMs);
 const goldDuration=gold.endMs-gold.startMs,predDuration=pred.endMs-pred.startMs;
 return {iou:union?intersection/union:0,goldCoverage:goldDuration?intersection/goldDuration:0,predictionPrecision:predDuration?intersection/predDuration:0,
  startErrorMs:Math.abs(pred.startMs-gold.startMs),endErrorMs:Math.abs(pred.endMs-gold.endMs),durationErrorMs:Math.abs(predDuration-goldDuration)};
}
/**
 * gold: reviewed, consented, evaluation-scoped annotation package.
 * prediction: DH-47 forced alignment output.
 * options.trainingProvenance optionally supplies sample IDs/audio hashes used in training.
 */
export function evaluateDH50Alignment(prediction,gold,options={}){
 if(prediction?.schema!=="aivault.dh47.forced-alignment.v1")fail("DH50_DH47_PREDICTION_REQUIRED");
 if(gold?.schema!=="aivault.dh50.gold-alignment.v1")fail("DH50_GOLD_SCHEMA_REQUIRED");
 if(gold.rights?.consentConfirmed!==true||gold.rights?.reviewerApproved!==true||
    !String(gold.rights?.usageScope??"").toLowerCase().includes("evaluation"))
  throw new Error("DH50_EVALUATION_RIGHTS_GATE_FAILED");
 if(!validHash(gold.sourceAudioSha256)||!validHash(prediction.sourceAudioSha256))fail("DH50_SOURCE_AUDIO_HASH_REQUIRED");
 if(gold.sourceAudioSha256.toLowerCase()!==prediction.sourceAudioSha256.toLowerCase())throw new Error("DH50_SOURCE_AUDIO_HASH_MISMATCH");
 if(typeof gold.sampleId!=="string"||!gold.sampleId.trim())fail("DH50_GOLD_SAMPLE_ID_REQUIRED");
 const training=options.trainingProvenance??{};
 if((training.sourceSampleIds??[]).includes(gold.sampleId))throw new Error("DH50_SAMPLE_LEAKAGE_DETECTED");
 if((training.sourceAudioSha256??[]).some(h=>String(h).toLowerCase()===gold.sourceAudioSha256.toLowerCase()))throw new Error("DH50_AUDIO_HASH_LEAKAGE_DETECTED");
 const durationMs=gold.durationMs;
 if(!finite(durationMs)||durationMs<=0||durationMs>600000)fail("DH50_DURATION_INVALID");
 validateSegments(gold.segments,"GOLD",durationMs);
 validateSegments(prediction.segments,"PREDICTION",durationMs);
 const goldSegments=gold.segments,predSegments=prediction.segments;
 const paired=Math.min(goldSegments.length,predSegments.length),records=[],confusion=Object.create(null),byPhone=Object.create(null);
 for(let i=0;i<paired;i++){
  const g=goldSegments[i],p=predSegments[i],expected=g.phone.normalize("NFC").toLowerCase(),actual=p.phone.normalize("NFC").toLowerCase();
  const matched=expected===actual,metrics=intervalMetrics(g,p),phone=g.phone;
  (confusion[phone]??=Object.create(null))[p.phone]=(confusion[phone]?.[p.phone]??0)+1;
  const stat=byPhone[phone]??={count:0,phoneCorrect:0,iou:[],start:[],end:[],duration:[]};
  stat.count++;if(matched)stat.phoneCorrect++;stat.iou.push(metrics.iou);stat.start.push(metrics.startErrorMs);stat.end.push(metrics.endErrorMs);stat.duration.push(metrics.durationErrorMs);
  records.push({index:i,goldPhone:g.phone,predictedPhone:p.phone,phoneMatch:matched,...metrics,
   sustainedVowel:g.sustainedVowel===true||((g.viseme==="aa"||g.viseme==="E"||g.viseme==="I"||g.viseme==="O"||g.viseme==="U")&&(g.endMs-g.startMs)>=(options.sustainThresholdMs??180))});
 }
 const starts=records.map(r=>r.startErrorMs),ends=records.map(r=>r.endErrorMs),durations=records.map(r=>r.durationErrorMs),ious=records.map(r=>r.iou),coverage=records.map(r=>r.goldCoverage);
 const sustained=records.filter(r=>r.sustainedVowel),sustainedDurationErrors=sustained.map(r=>r.durationErrorMs);
 const perPhone={};
 for(const [phone,s] of Object.entries(byPhone).sort(([a],[b])=>a.localeCompare(b))){
  perPhone[phone]={count:s.count,phoneAccuracy:s.phoneCorrect/s.count,meanIoU:mean(s.iou),medianStartErrorMs:median(s.start),medianEndErrorMs:median(s.end)};
 }
 const confusionResult={};
 for(const [phone,counts] of Object.entries(confusion).sort(([a],[b])=>a.localeCompare(b)))confusionResult[phone]=Object.fromEntries(Object.entries(counts).sort(([a],[b])=>a.localeCompare(b)));
 const missing=Math.max(0,goldSegments.length-predSegments.length),extra=Math.max(0,predSegments.length-goldSegments.length);
 return Object.freeze({
  schema:DH50_SCHEMA,method:"INDEX_ORDERED_GOLD_VS_DH47_INTERVAL_COMPARISON",
  status:"EVALUATED_DESCRIPTIVE_METRICS_NOT_QUALITY_CERTIFICATION",
  sampleAudioSha256:gold.sourceAudioSha256.toLowerCase(),goldSampleCount:goldSegments.length,predictedSegmentCount:predSegments.length,
  pairedSegments:paired,missingPredictedSegments:missing,extraPredictedSegments:extra,
  phoneAccuracy:paired?records.filter(r=>r.phoneMatch).length/paired:0,
  meanIntersectionOverUnion:mean(ious),meanGoldTimeCoverage:mean(coverage),
  boundaryErrorMs:{startMean:mean(starts),startMedian:median(starts),startP95:percentile(starts,.95),endMean:mean(ends),endMedian:median(ends),endP95:percentile(ends,.95)},
  durationErrorMs:{mean:mean(durations),median:median(durations),p95:percentile(durations,.95)},
  sustainedVowelEvaluation:{count:sustained.length,meanDurationErrorMs:mean(sustainedDurationErrors),medianDurationErrorMs:median(sustainedDurationErrors)},
  alignmentCompleteness:goldSegments.length?paired/goldSegments.length:0,
  leakageCheck:"PASSED_SAMPLE_AND_AUDIO_HASH_DISJOINTNESS",
  rightsGate:"DH50_REVIEWED_CONSENTED_EVALUATION_SCOPE",
  perPhone,confusion:confusionResult,
  segmentDetails:records.map(r=>Object.freeze(r)),
  limitations:Object.freeze(["ONE_GOLD_REFERENCE_SAMPLE_IS_NOT_A_GENERALIZATION_CLAIM","INDEX_ORDER_PAIRING_REQUIRES_MATCHED_TRANSCRIPT_PHONE_SEQUENCE",
   "BOUNDARY_METRICS_DEPEND_ON_ANNOTATOR_CONSISTENCY","NO_VOCAL_SOURCE_SEPARATION_OR_SINGING_CLASSIFICATION",
   "NO_HUMAN_PERCEPTUAL_LIP_SYNC_SCORE","METRICS_DO_NOT_PROVE_MODEL_ACCURACY"])
 });
}
