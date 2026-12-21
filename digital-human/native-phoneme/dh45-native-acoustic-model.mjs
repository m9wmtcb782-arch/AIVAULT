/**
 * DH-45 — AIVAULT native frame-level acoustic phone classifier.
 * CPU-only multiclass logistic regression over DH-42 feature frames.
 * This is an initial acoustic baseline, not a singing-grade neural recognizer.
 */
import { validateCorpusManifest } from "./dh39-corpus-schema.mjs";

export const DH45_MODEL_SCHEMA = "aivault.dh45.native-acoustic-model.v1";

function finiteVector(value, dimension = null) {
  return Array.isArray(value) && value.length > 0 &&
    (dimension === null || value.length === dimension) &&
    value.every(Number.isFinite);
}
function softmax(logits) {
  const max = Math.max(...logits);
  const exps = logits.map(x => Math.exp(x - max));
  const sum = exps.reduce((a,b)=>a+b,0);
  return exps.map(x=>x/sum);
}
function vectorizeFrame(frame, dimension) {
  if (!frame || !Number.isFinite(frame.timeMs) || frame.timeMs < 0 ||
      !finiteVector(frame.features, dimension)) {
    throw new TypeError("Each acoustic frame requires non-negative timeMs and a finite feature vector");
  }
  return frame.features;
}
function sampleTrainingFrames(sample, featureSet, dimension) {
  if (!featureSet || featureSet.sampleId !== sample.sampleId ||
      featureSet.audioSha256 !== sample.audio.sha256 || !Array.isArray(featureSet.frames)) {
    throw new Error("Feature provenance mismatch for sample " + sample.sampleId);
  }
  const rows = [];
  for (const frame of featureSet.frames) {
    const x = vectorizeFrame(frame, dimension);
    if (frame.timeMs > sample.audio.durationMs) throw new RangeError("Frame exceeds source audio duration");
    const unit = sample.annotation.units.find(u => frame.timeMs >= u.startMs && frame.timeMs < u.endMs);
    if (!unit) continue;
    const label = String(unit.phone || "").trim();
    if (!label) continue;
    rows.push({ x, label, mode: sample.recording.mode, sampleId: sample.sampleId });
  }
  return rows;
}
function logits(model, x) {
  return model.labels.map((_,k) => {
    let s = model.bias[k];
    for (let j=0;j<model.dimension;j++) s += model.weights[k][j] * ((x[j]-model.mean[j])/model.scale[j]);
    return s;
  });
}
function validateOptions(options) {
  const epochs=options.epochs??80, learningRate=options.learningRate??0.08, l2=options.l2??0.0001;
  if(!Number.isInteger(epochs)||epochs<1||epochs>2000) throw new RangeError("epochs must be 1..2000");
  if(!Number.isFinite(learningRate)||learningRate<=0||learningRate>1) throw new RangeError("learningRate must be in (0,1]");
  if(!Number.isFinite(l2)||l2<0||l2>1) throw new RangeError("l2 must be in [0,1]");
  return {epochs,learningRate,l2};
}

/** Train only from approved DH-39 samples and feature frames bound to exact audio SHA-256. */
export function trainDH45FromManifest(manifest, featureSets, options = {}) {
  const checked=validateCorpusManifest(manifest);
  if(!checked.ok) { const e=new Error("DH-39 validation failed; DH-45 training refused"); e.validation=checked; throw e; }
  if(!Array.isArray(featureSets)) throw new TypeError("featureSets must be an array");
  const featureMap=new Map(featureSets.map(x=>[x?.sampleId,x]));
  if(featureMap.size!==featureSets.length) throw new Error("Duplicate feature sampleId");
  const approved=manifest.samples.filter(s=>s.annotation.status==="approved" &&
    s.rights.consentConfirmed===true && /training/i.test(s.rights.usageScope));
  if(!approved.length) throw new Error("No approved, consented training samples");
  const dimension=featureSets[0]?.frames?.[0]?.features?.length;
  if(!Number.isInteger(dimension)||dimension<1||dimension>4096) throw new Error("A valid feature dimension is required");
  const rows=[];
  for(const sample of approved) {
    const fs=featureMap.get(sample.sampleId);
    if(!fs) throw new Error("Missing acoustic feature frames for approved sample "+sample.sampleId);
    rows.push(...sampleTrainingFrames(sample,fs,dimension));
  }
  if(rows.length<2) throw new Error("At least two labelled acoustic frames are required");
  const labels=[...new Set(rows.map(r=>r.label))].sort();
  const labelIndex=new Map(labels.map((x,i)=>[x,i]));
  if(labels.length<2) throw new Error("At least two distinct phone classes are required");
  const mean=Array(dimension).fill(0), variance=Array(dimension).fill(0);
  for(const r of rows) for(let j=0;j<dimension;j++) mean[j]+=r.x[j]/rows.length;
  for(const r of rows) for(let j=0;j<dimension;j++) variance[j]+=(r.x[j]-mean[j])**2/rows.length;
  const scale=variance.map(v=>Math.sqrt(v)||1);
  const {epochs,learningRate,l2}=validateOptions(options);
  const weights=labels.map(()=>Array(dimension).fill(0)), bias=labels.map(()=>0);
  for(let epoch=0;epoch<epochs;epoch++) {
    for(const row of rows) {
      const x=row.x.map((v,j)=>(v-mean[j])/scale[j]);
      const probs=softmax(labels.map((_,k)=>bias[k]+weights[k].reduce((s,w,j)=>s+w*x[j],0)));
      const target=labelIndex.get(row.label);
      for(let k=0;k<labels.length;k++) {
        const grad=probs[k]-(k===target?1:0);
        bias[k]-=learningRate*grad;
        for(let j=0;j<dimension;j++) weights[k][j]-=learningRate*(grad*x[j]+l2*weights[k][j]);
      }
    }
  }
  return {
    schema:DH45_MODEL_SCHEMA,engine:"AIVAULT_DH45_NATIVE_ACOUSTIC",
    version:"0.1.0",architecture:"standardized-frame-multiclass-logistic-regression-v1",
    dimension,labels,mean,scale,weights,bias,
    training:{frames:rows.length,epochs,sampleIds:[...new Set(rows.map(r=>r.sampleId))].sort(),
      sourceAudioSha256:approved.map(s=>s.audio.sha256).sort(),
      modes:[...new Set(rows.map(r=>r.mode))].sort(),
      singingFrames:rows.filter(r=>r.mode==="singing").length,
      speechFrames:rows.filter(r=>r.mode==="speech").length}
  };
}

/** Frame-level prediction. Confidence is an uncalibrated model score, not a probability guarantee. */
export function inferDH45Frame(model, features, options = {}) {
  if(!model||model.schema!==DH45_MODEL_SCHEMA||!Number.isInteger(model.dimension)||
     !Array.isArray(model.labels)||!Array.isArray(model.weights)||!finiteVector(features,model.dimension)) {
    throw new TypeError("Invalid DH-45 model or feature vector");
  }
  const probs=softmax(logits(model,features));
  const ranked=probs.map((score,index)=>({phone:model.labels[index],score})).sort((a,b)=>b.score-a.score||a.phone.localeCompare(b.phone));
  const threshold=options.minScore??0.55, margin=options.minMargin??0.10;
  if(!Number.isFinite(threshold)||threshold<0||threshold>1||!Number.isFinite(margin)||margin<0||margin>1) {
    throw new RangeError("minScore and minMargin must be within [0,1]");
  }
  const gap=ranked[0].score-(ranked[1]?.score??0);
  const accepted=ranked[0].score>=threshold&&gap>=margin;
  return {engine:model.engine,phone:accepted?ranked[0].phone:null,status:accepted?"resolved":"low_confidence",
    top:ranked.slice(0,3),score:ranked[0].score,margin:gap,scoreIsCalibrated:false};
}

/** Deterministic frame-level evaluation; callers must hold out entire recordings, not random frames. */
export function evaluateDH45(model, examples, options = {}) {
  if(!Array.isArray(examples)) throw new TypeError("examples must be an array");
  let correct=0,accepted=0,acceptedCorrect=0;
  const confusion={};
  for(const row of examples) {
    const result=inferDH45Frame(model,row.features,options);
    const actual=String(row.phone);
    confusion[actual]??={};
    confusion[actual][result.phone??"REJECT"]=(confusion[actual][result.phone??"REJECT"]??0)+1;
    if(result.phone===actual) { correct++; if(result.status==="resolved") acceptedCorrect++; }
    if(result.status==="resolved") accepted++;
  }
  return {frames:examples.length,accuracy:examples.length?correct/examples.length:null,
    coverage:examples.length?accepted/examples.length:null,
    selectiveAccuracy:accepted?acceptedCorrect/accepted:null,confusion};
}
