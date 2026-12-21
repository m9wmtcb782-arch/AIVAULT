/**
 * DH-52 speaker-disjoint and vocal-range evaluation utilities.
 * Evaluation metadata only; no biometric identity, speaker recognition or model training.
 */
import {validateCorpusManifest} from "./dh39-corpus-schema.mjs";
function assertManifest(manifest){
 const result=validateCorpusManifest(manifest);
 if(!result.ok){const error=new Error("DH-52 refused invalid corpus manifest");error.validation=result;throw error;}
}
function eligibleSamples(manifest){
 const samples=manifest.samples.filter(s=>s.annotation.status==="approved"&&s.rights.consentConfirmed===true&&
  /(training|evaluation)/i.test(s.rights.usageScope));
 if(!samples.length)throw new Error("DH52_NO_APPROVED_CONSENTED_EVALUATION_SAMPLES");
 return samples;
}
function seededOrder(values,seed){
 let state=seed>>>0;
 const rand=()=>{state=(state+0x6D2B79F5)>>>0;let t=state;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296;};
 const out=[...values];for(let i=out.length-1;i>0;i--){const j=Math.floor(rand()*(i+1));[out[i],out[j]]=[out[j],out[i]];}return out;
}
export function createDH52SpeakerDisjointSplit(manifest,options={}){
 assertManifest(manifest);
 const testFraction=options.testFraction??0.2,seed=options.seed??52;
 if(!Number.isFinite(testFraction)||testFraction<=0||testFraction>=1||!Number.isInteger(seed))
  throw new RangeError("DH52_SPLIT_OPTIONS_INVALID");
 const samples=eligibleSamples(manifest);
 const speakers=[...new Set(samples.map(s=>s.recording.speakerId))].sort();
 if(speakers.length<2)throw new Error("DH52_REQUIRES_AT_LEAST_TWO_PSEUDONYMOUS_SPEAKERS");
 const shuffled=seededOrder(speakers,seed),testCount=Math.max(1,Math.min(speakers.length-1,Math.round(speakers.length*testFraction)));
 const testSpeakers=new Set(shuffled.slice(0,testCount)),train=samples.filter(s=>!testSpeakers.has(s.recording.speakerId));
 const test=samples.filter(s=>testSpeakers.has(s.recording.speakerId));
 const trainSpeakers=[...new Set(train.map(s=>s.recording.speakerId))].sort();
 const heldOutSpeakers=[...new Set(test.map(s=>s.recording.speakerId))].sort();
 if(trainSpeakers.some(id=>heldOutSpeakers.includes(id)))throw new Error("DH52_SPEAKER_LEAKAGE_DETECTED");
 return {schemaVersion:"1.0.0",method:"SPEAKER_DISJOINT_HOLDOUT",seed,testFraction,
  trainSampleIds:train.map(s=>s.sampleId).sort(),testSampleIds:test.map(s=>s.sampleId).sort(),
  trainSpeakerIds:trainSpeakers,testSpeakerIds:heldOutSpeakers,
  speakerOverlap:[],sampleCount:samples.length};
}
export function classifyDH52PitchRange(pitchFeatures,options={}){
 const lowMaxHz=options.lowMaxHz??165,highMinHz=options.highMinHz??260,minConfidence=options.minConfidence??0.55;
 if(!Number.isFinite(lowMaxHz)||!Number.isFinite(highMinHz)||lowMaxHz<=0||highMinHz<=lowMaxHz||
  !Number.isFinite(minConfidence)||minConfidence<0||minConfidence>1)throw new RangeError("DH52_PITCH_RANGE_OPTIONS_INVALID");
 const frames=pitchFeatures?.frames;
 if(!Array.isArray(frames))throw new TypeError("DH52_PITCH_FEATURES_REQUIRED");
 const values=frames.filter(f=>f?.voiced===true&&Number.isFinite(f.f0Hz)&&f.f0Hz>0&&
  Number.isFinite(f.f0Confidence)&&f.f0Confidence>=minConfidence).map(f=>f.f0Hz).sort((a,b)=>a-b);
 if(!values.length)return {band:"unknown",medianF0Hz:null,voicedFrames:0,thresholds:{lowMaxHz,highMinHz}};
 const mid=values.length>>1,medianF0Hz=values.length%2?values[mid]:(values[mid-1]+values[mid])/2;
 const band=medianF0Hz<lowMaxHz?"low":medianF0Hz>=highMinHz?"high":"mid";
 return {band,medianF0Hz:Number(medianF0Hz.toFixed(2)),voicedFrames:values.length,thresholds:{lowMaxHz,highMinHz}};
}
function editCounts(reference,predicted){
 const n=reference.length,m=predicted.length,dp=Array.from({length:n+1},()=>Array(m+1).fill(null));
 dp[0][0]={cost:0,sub:0,ins:0,del:0};
 for(let i=1;i<=n;i++)dp[i][0]={cost:i,sub:0,ins:0,del:i};
 for(let j=1;j<=m;j++)dp[0][j]={cost:j,sub:0,ins:j,del:0};
 for(let i=1;i<=n;i++)for(let j=1;j<=m;j++){
  const same=reference[i-1]===predicted[j-1],prev=dp[i-1][j-1];
  const candidates=[
   {cost:prev.cost+(same?0:1),sub:prev.sub+(same?0:1),ins:prev.ins,del:prev.del,priority:0},
   {cost:dp[i][j-1].cost+1,sub:dp[i][j-1].sub,ins:dp[i][j-1].ins+1,del:dp[i][j-1].del,priority:1},
   {cost:dp[i-1][j].cost+1,sub:dp[i-1][j].sub,ins:dp[i-1][j].ins,del:dp[i-1][j].del+1,priority:2}
  ];
  candidates.sort((a,b)=>a.cost-b.cost||a.priority-b.priority);dp[i][j]=candidates[0];
 }
 const result=dp[n][m];return {substitutions:result.sub,insertions:result.ins,deletions:result.del,errors:result.cost};
}
function aggregate(rows){
 const refs=rows.reduce((s,r)=>s+r.referenceCount,0),errors=rows.reduce((s,r)=>s+r.errors,0);
 return {samples:rows.length,referencePhones:refs,substitutions:rows.reduce((s,r)=>s+r.substitutions,0),
  insertions:rows.reduce((s,r)=>s+r.insertions,0),deletions:rows.reduce((s,r)=>s+r.deletions,0),
  phoneErrorRate:refs?Number((errors/refs).toFixed(4)):null,
  exactSequenceMatches:rows.filter(r=>r.errors===0).length,
  exactSequenceRate:rows.length?Number((rows.filter(r=>r.errors===0).length/rows.length).toFixed(4)):null};
}
export function evaluateDH52SpeakerAndRange(manifest,split,predictions,options={}){
 assertManifest(manifest);
 if(!split||split.method!=="SPEAKER_DISJOINT_HOLDOUT"||!Array.isArray(split.trainSampleIds)||!Array.isArray(split.testSampleIds)||
  !Array.isArray(split.trainSpeakerIds)||!Array.isArray(split.testSpeakerIds))throw new TypeError("DH52_SPLIT_REQUIRED");
 if(split.trainSpeakerIds.some(id=>split.testSpeakerIds.includes(id)))throw new Error("DH52_SPEAKER_LEAKAGE_DETECTED");
 if(!Array.isArray(predictions))throw new TypeError("DH52_PREDICTIONS_ARRAY_REQUIRED");
 const samples=new Map(manifest.samples.map(s=>[s.sampleId,s])),eligible=eligibleSamples(manifest);
 const trainIds=new Set(split.trainSampleIds),testIds=new Set(split.testSampleIds);
 if(trainIds.size!==split.trainSampleIds.length||testIds.size!==split.testSampleIds.length||
  [...trainIds].some(id=>testIds.has(id))||trainIds.size+testIds.size!==eligible.length||
  eligible.some(s=>trainIds.has(s.sampleId)===testIds.has(s.sampleId)))
  throw new Error("DH52_SAMPLE_SPLIT_INVALID");
 const actualTrainSpeakers=[...new Set(eligible.filter(s=>trainIds.has(s.sampleId)).map(s=>s.recording.speakerId))].sort();
 const actualTestSpeakers=[...new Set(eligible.filter(s=>testIds.has(s.sampleId)).map(s=>s.recording.speakerId))].sort();
 if(JSON.stringify(actualTrainSpeakers)!==JSON.stringify([...split.trainSpeakerIds].sort())||
  JSON.stringify(actualTestSpeakers)!==JSON.stringify([...split.testSpeakerIds].sort()))
  throw new Error("DH52_SPEAKER_SPLIT_INVALID");
 const allowed=testIds,seen=new Set(),rows=[];
 for(const item of predictions){
  if(!item||typeof item.sampleId!=="string"||!allowed.has(item.sampleId))throw new Error("DH52_PREDICTION_NOT_IN_HELD_OUT_SET");
  if(seen.has(item.sampleId))throw new Error("DH52_DUPLICATE_PREDICTION");
  seen.add(item.sampleId);
  const sample=samples.get(item.sampleId);
  if(!sample||sample.annotation.status!=="approved"||sample.rights.consentConfirmed!==true||
   !/(training|evaluation)/i.test(sample.rights.usageScope))throw new Error("DH52_SAMPLE_NOT_APPROVED_FOR_EVALUATION");
  if(!Array.isArray(item.predictedPhones)||item.predictedPhones.some(p=>typeof p!=="string"||!p.trim()))throw new TypeError("DH52_PREDICTED_PHONES_INVALID");
  const reference=sample.annotation.units.map(u=>u.phone);
  const counts=editCounts(reference,item.predictedPhones);
  const pitch=classifyDH52PitchRange(item.pitchFeatures??{frames:[]},options.pitchRange);
  rows.push({sampleId:item.sampleId,speakerId:sample.recording.speakerId,pitchBand:pitch.band,
   medianF0Hz:pitch.medianF0Hz,referenceCount:reference.length,...counts});
 }
 const bySpeaker={},byPitchRange={};
 for(const row of rows){(bySpeaker[row.speakerId]??=[]).push(row);(byPitchRange[row.pitchBand]??=[]).push(row);}
 return {schemaVersion:"1.0.0",method:"DH52_HELD_OUT_PHONE_SEQUENCE_EVALUATION",
  split:{seed:split.seed,trainSpeakerCount:split.trainSpeakerIds.length,testSpeakerCount:split.testSpeakerIds.length,
   speakerOverlap:split.trainSpeakerIds.filter(id=>split.testSpeakerIds.includes(id))},
  overall:aggregate(rows),
  bySpeaker:Object.fromEntries(Object.entries(bySpeaker).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,aggregate(v)])),
  byPitchRange:Object.fromEntries(Object.entries(byPitchRange).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,aggregate(v)])),
  evaluatedSampleIds:rows.map(r=>r.sampleId).sort(),
  limitations:["This reports only the supplied held-out predictions; it does not run or train an acoustic model.",
   "Pitch bands are configurable signal summaries, not voice-type or identity labels.",
   "Synthetic test fixtures do not establish real-world speaker or singing generalization."]};
}
