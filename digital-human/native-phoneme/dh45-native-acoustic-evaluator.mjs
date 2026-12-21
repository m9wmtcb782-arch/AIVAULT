/**
 * DH-45 — AIVAULT native CPU acoustic phone classifier and held-out evaluator.
 * Uses DH-42 Mel/spectral descriptors; no pretrained weights, external API, or upload.
 * Labels are taken only from reviewed DH-39 annotation intervals.
 */
import { validateCorpusManifest } from "./dh39-corpus-schema.mjs";
import { analyzeSpectrum } from "./dh42-cpu-spectrum-core.mjs";

export const DH45_MODEL_SCHEMA = "aivault.dh45.native-acoustic-phone-model.v1";
const MAX_SAMPLE_MS = 20_000;
const MAX_TOTAL_FRAMES = 100_000;
const MEL_BINS = 40;
const FRAME_MS = 25;
const HOP_MS = 10;

function nextPowerOfTwo(n) { let value=256; while(value<n) value*=2; return value; }
function featureVector(frame) {
  return [
    ...frame.mel,
    Math.log1p(Math.max(0, frame.rms) * 100),
    frame.spectralCentroidHz / 24000,
    frame.spectralFlux,
    frame.voiced ? 1 : 0,
    frame.f0Hz == null ? 0 : frame.f0Hz / 1000,
    frame.f0Confidence
  ];
}
function assertPcm(sample, pcmEntry) {
  if (!pcmEntry || !(pcmEntry.pcm instanceof Float32Array || pcmEntry.pcm instanceof Float64Array)) {
    throw new TypeError("PCM_FLOAT_ARRAY_REQUIRED:" + sample.sampleId);
  }
  const sampleRate = pcmEntry.sampleRate;
  if (!Number.isInteger(sampleRate) || sampleRate !== sample.audio.sampleRateHz) {
    throw new RangeError("PCM_SAMPLE_RATE_MISMATCH:" + sample.sampleId);
  }
  if (String(pcmEntry.sourceAudioSha256 ?? "").toLowerCase() !== String(sample.audio.sha256).toLowerCase()) {
    throw new Error("PCM_SOURCE_HASH_ATTESTATION_MISMATCH:" + sample.sampleId);
  }
  const durationMs = pcmEntry.pcm.length / sampleRate * 1000;
  if (!pcmEntry.pcm.length || Math.abs(durationMs - sample.audio.durationMs) > 100) {
    throw new RangeError("PCM_DURATION_MISMATCH:" + sample.sampleId);
  }
  if (durationMs > MAX_SAMPLE_MS) throw new RangeError("PCM_DURATION_LIMIT_EXCEEDED:" + sample.sampleId);
}
function extractSampleFrames(sample, pcmEntry) {
  assertPcm(sample, pcmEntry);
  const spectrum = analyzeSpectrum(pcmEntry.pcm, {
    sampleRate: pcmEntry.sampleRate,
    frameMs: FRAME_MS,
    hopMs: HOP_MS,
    nfft: nextPowerOfTwo(Math.round(pcmEntry.sampleRate * FRAME_MS / 1000)),
    melBins: MEL_BINS,
    minF0Hz: 65,
    maxF0Hz: Math.min(800, pcmEntry.sampleRate / 2 - 1)
  });
  const labelled = [];
  for (const frame of spectrum.frames) {
    const unit = sample.annotation.units.find(item =>
      frame.centerMs >= item.startMs && frame.centerMs < item.endMs
    );
    if (!unit) continue;
    const label = String(unit.phone ?? "").trim();
    if (!label) continue;
    labelled.push({ sampleId: sample.sampleId, label, features: featureVector(frame), centerMs: frame.centerMs });
  }
  if (!labelled.length) throw new Error("NO_LABELLED_ACOUSTIC_FRAMES:" + sample.sampleId);
  return labelled;
}
function softmax(logits) {
  const max = Math.max(...logits);
  const values = logits.map(value => Math.exp(value - max));
  const total = values.reduce((sum, value) => sum + value, 0);
  return values.map(value => value / total);
}
function normalizeFrame(features, mean, scale) {
  return features.map((value, i) => (value - mean[i]) / scale[i]);
}
function logitsFor(model, features) {
  const x = normalizeFrame(features, model.normalization.mean, model.normalization.scale);
  return model.labels.map((_, c) => {
    let value = model.bias[c];
    const row = model.weights[c];
    for (let i = 0; i < x.length; i++) value += row[i] * x[i];
    return value;
  });
}
function summarizeMetrics(rows, predictions, labels) {
  let correct=0, covered=0, selectiveCorrect=0;
  const confusion=Object.fromEntries(labels.map(label=>[label,Object.fromEntries(labels.map(other=>[other,0]))]));
  for (let i=0;i<rows.length;i++) {
    const prediction=predictions[i];
    if (prediction.label===rows[i].label) correct++;
    if (!prediction.abstained) {
      covered++;
      if (prediction.label===rows[i].label) selectiveCorrect++;
    }
    if (confusion[rows[i].label]) confusion[rows[i].label][prediction.label]++;
  }
  const perClass=labels.map(label=>{
    const tp=confusion[label][label];
    const fp=labels.reduce((sum,actual)=>sum+(actual===label?0:confusion[actual][label]),0);
    const fn=labels.reduce((sum,predicted)=>sum+(predicted===label?0:confusion[label][predicted]),0);
    const precision=tp+fp?tp/(tp+fp):0, recall=tp+fn?tp/(tp+fn):0;
    return {label,precision:Number(precision.toFixed(4)),recall:Number(recall.toFixed(4)),
      f1:Number(precision+recall?2*precision*recall/(precision+recall):0).toFixed(4)};
  });
  return {
    frames:rows.length,
    frameAccuracy:rows.length?Number((correct/rows.length).toFixed(4)):0,
    coverage:rows.length?Number((covered/rows.length).toFixed(4)):0,
    selectiveAccuracy:covered?Number((selectiveCorrect/covered).toFixed(4)):null,
    macroF1:perClass.length?Number((perClass.reduce((sum,item)=>sum+Number(item.f1),0)/perClass.length).toFixed(4)):0,
    perClass,confusion
  };
}
function predictRows(model, rows, threshold) {
  return rows.map(row=>{
    const probabilities=softmax(logitsFor(model,row.features));
    let best=0;
    for(let i=1;i<probabilities.length;i++) if(probabilities[i]>probabilities[best]) best=i;
    const confidence=probabilities[best];
    return {label:model.labels[best],confidence:Number(confidence.toFixed(6)),
      abstained:confidence<threshold};
  });
}

/**
 * Train and evaluate by recording/sample, never by randomly splitting adjacent frames.
 * pcmBySampleId maps sampleId to { pcm: Float32Array|Float64Array, sampleRate }.
 */
export function trainAndEvaluateDH45(manifest, pcmBySampleId, options={}) {
  const validation=validateCorpusManifest(manifest);
  if (!validation.ok) {
    const error=new Error("DH-39 corpus validation failed; DH-45 training refused");
    error.validation=validation; throw error;
  }
  if (!pcmBySampleId || typeof pcmBySampleId!=="object") throw new TypeError("PCM_SAMPLE_MAP_REQUIRED");
  const approved=[],rejected=[];
  for (const sample of manifest.samples) {
    if (sample.annotation.status!=="approved") {
      rejected.push({sampleId:sample.sampleId,reason:"NOT_APPROVED"}); continue;
    }
    if (sample.rights.consentConfirmed!==true ||
        !String(sample.rights.usageScope).toLowerCase().includes("training")) {
      rejected.push({sampleId:sample.sampleId,reason:"TRAINING_RIGHTS_OR_CONSENT_MISSING"}); continue;
    }
    approved.push(sample);
  }
  if (approved.length<2) throw new Error("DH45_REQUIRES_AT_LEAST_TWO_APPROVED_RECORDINGS_FOR_HELD_OUT_EVALUATION");
  const extracted=approved.map(sample=>({sample,rows:extractSampleFrames(sample,pcmBySampleId[sample.sampleId])}));
  const ordered=extracted.slice().sort((a,b)=>a.sample.sampleId.localeCompare(b.sample.sampleId));
  // Deterministic recording-level holdout. At least one entire recording is never used for training.
  const holdoutCount=Math.max(1,Math.floor(ordered.length*0.2));
  const testSet=ordered.slice(-holdoutCount),trainSet=ordered.slice(0,-holdoutCount);
  const trainRows=trainSet.flatMap(item=>item.rows),testRows=testSet.flatMap(item=>item.rows);
  const totalFrames=trainRows.length+testRows.length;
  if (totalFrames>MAX_TOTAL_FRAMES) throw new RangeError("DH45_TOTAL_FRAME_LIMIT_EXCEEDED");
  if (!trainRows.length||!testRows.length) throw new Error("DH45_TRAIN_TEST_SPLIT_EMPTY");
  const labels=[...new Set(trainRows.map(row=>row.label))].sort();
  if (labels.length<2) throw new Error("DH45_REQUIRES_AT_LEAST_TWO_PHONE_CLASSES_IN_TRAINING_RECORDINGS");
  const dimensions=trainRows[0].features.length;
  if (trainRows.some(row=>row.features.length!==dimensions)) throw new Error("FEATURE_DIMENSION_MISMATCH");
  const mean=new Array(dimensions).fill(0),variance=new Array(dimensions).fill(0);
  for(const row of trainRows) for(let i=0;i<dimensions;i++) mean[i]+=row.features[i]/trainRows.length;
  for(const row of trainRows) for(let i=0;i<dimensions;i++) variance[i]+=(row.features[i]-mean[i])**2/trainRows.length;
  const scale=variance.map(value=>Math.sqrt(value)||1);
  const normalized=trainRows.map(row=>normalizeFrame(row.features,mean,scale));
  const classIndex=new Map(labels.map((label,index)=>[label,index]));
  const weights=labels.map(()=>new Array(dimensions).fill(0)),bias=labels.map(()=>0);
  const epochs=options.epochs??18,learningRate=options.learningRate??0.035,l2=options.l2??0.0001;
  const threshold=options.abstainThreshold??0.55;
  if(!Number.isInteger(epochs)||epochs<1||epochs>200) throw new RangeError("DH45_EPOCHS_INVALID");
  if(!Number.isFinite(learningRate)||learningRate<=0||learningRate>1) throw new RangeError("DH45_LEARNING_RATE_INVALID");
  if(!Number.isFinite(l2)||l2<0||l2>1) throw new RangeError("DH45_L2_INVALID");
  if(!Number.isFinite(threshold)||threshold<0||threshold>1) throw new RangeError("DH45_ABSTAIN_THRESHOLD_INVALID");
  // Deterministic online softmax regression; no random seed or external ML runtime.
  for(let epoch=0;epoch<epochs;epoch++) {
    for(let n=0;n<trainRows.length;n++) {
      const x=normalized[n],gold=classIndex.get(trainRows[n].label);
      const probs=softmax(labels.map((_,c)=>{
        let value=bias[c];for(let j=0;j<dimensions;j++) value+=weights[c][j]*x[j];return value;
      }));
      for(let c=0;c<labels.length;c++) {
        const error=probs[c]-(c===gold?1:0);
        bias[c]-=learningRate*error;
        for(let j=0;j<dimensions;j++) weights[c][j]-=learningRate*(error*x[j]+l2*weights[c][j]);
      }
    }
  }
  const model={
    schema:DH45_MODEL_SCHEMA,engine:"AIVAULT_DH45_NATIVE_CPU_ACOUSTIC",
    version:"0.1.0",architecture:"40-mel-plus-prosody-softmax-regression-v1",
    feature:{method:"DH42_CPU_STFT_MEL_AUTOCORRELATION",melBins:MEL_BINS,dimensions,
      frameMs:FRAME_MS,hopMs:HOP_MS},
    labels,normalization:{mean,scale},weights,bias,
    training:{recordingCount:trainSet.length,frameCount:trainRows.length,epochs,learningRate,l2,
      sourceSampleIds:trainSet.map(item=>item.sample.sampleId),
      sourceAudioSha256:trainSet.map(item=>item.sample.audio.sha256).sort()},
    evaluation:{recordingCount:testSet.length,sourceSampleIds:testSet.map(item=>item.sample.sampleId),
      sourceAudioSha256:testSet.map(item=>item.sample.audio.sha256).sort()}
  };
  const predictions=predictRows(model,testRows,threshold);
  const metrics=summarizeMetrics(testRows,predictions,labels);
  const unseenTestLabels=[...new Set(testRows.map(row=>row.label).filter(label=>!classIndex.has(label)))].sort();
  return {model,metrics,rejectedSamples:rejected,unseenTestLabels,
    status:"EVALUATED_SYNTHETIC_OR_USER_CORPUS_REQUIRES_INTERPRETATION",
    warnings:[
      "DH-45 is a small CPU softmax acoustic baseline, not a neural speech recognizer.",
      "Metrics are frame-level and can be inflated by repeated phonetic frames; inspect per-recording and per-class results.",
      "Held-out recordings are separated from training, but corpus size and speaker diversity determine generalization.",
      "Softmax confidence is not calibrated probability; low-confidence predictions are abstained only at inference.",
      "Singing, accompaniment, vibrato, melisma, and iPhone Safari performance remain REQUIRES TEST."
    ]};
}

/** Run inference on local PCM; low-confidence frames are explicitly unresolved. */
export function inferDH45(model, pcm, sampleRate, options={}) {
  if(!model||model.schema!==DH45_MODEL_SCHEMA) throw new TypeError("DH45_MODEL_REQUIRED");
  if(!(pcm instanceof Float32Array||pcm instanceof Float64Array)) throw new TypeError("PCM_FLOAT_ARRAY_REQUIRED");
  if(!Number.isInteger(sampleRate)||sampleRate<8000||sampleRate>192000) throw new RangeError("SAMPLE_RATE_INVALID");
  const threshold=options.abstainThreshold??0.55;
  if(!Number.isFinite(threshold)||threshold<0||threshold>1) throw new RangeError("DH45_ABSTAIN_THRESHOLD_INVALID");
  const spectrum=analyzeSpectrum(pcm,{sampleRate,frameMs:model.feature.frameMs,hopMs:model.feature.hopMs,
    nfft:nextPowerOfTwo(Math.round(sampleRate*model.feature.frameMs/1000)),
    melBins:model.feature.melBins,minF0Hz:65,maxF0Hz:Math.min(800,sampleRate/2-1)});
  const predictions=predictRows(model,spectrum.frames.map(frame=>({features:featureVector(frame)})),threshold);
  return {engine:model.engine,modelVersion:model.version,frameCount:predictions.length,
    frames:predictions.map((item,index)=>({startMs:spectrum.frames[index].startMs,
      centerMs:spectrum.frames[index].centerMs,phone:item.abstained?null:item.label,
      candidate:item.label,confidence:item.confidence,status:item.abstained?"unresolved":"predicted"})),
    modelInference:true,uploaded:false,
    warning:"Frame-level phone hypotheses only; no transcript, forced alignment, or singing accuracy is implied."};
}
