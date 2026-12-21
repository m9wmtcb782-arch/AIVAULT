/**
 * DH-45 PCM pipeline — composes the existing DH-42 CPU spectrum extractor
 * with DH-39 reviewed annotations and the DH-45 acoustic classifier.
 *
 * PCM must already be decoded to mono Float32Array/Float64Array.
 * This module performs no upload, persistence, or network access.
 */
import { analyzeSpectrum } from "./dh42-cpu-spectrum-core.mjs";
import { validateCorpusManifest } from "./dh39-corpus-schema.mjs";
import { trainDH45FromManifest, inferDH45Frame, evaluateDH45 } from "./dh45-native-acoustic-model.mjs";

export function extractDH45FeaturesFromPcm({
  sampleId, audioSha256, pcm, sampleRate, frameMs=25, hopMs=10, melBins=40,
  minF0Hz=65, maxF0Hz=500
}) {
  if(typeof sampleId!=="string"||!sampleId.trim()) throw new TypeError("sampleId is required");
  if(typeof audioSha256!=="string"||!/^[a-f0-9]{64}$/i.test(audioSha256)) throw new TypeError("A source audio SHA-256 is required");
  const analysis=analyzeSpectrum(pcm,{sampleRate,frameMs,hopMs,melBins,minF0Hz,maxF0Hz});
  const frames=analysis.frames.map(frame=>({
    timeMs:frame.centerMs,
    features:[
      ...frame.mel,
      Math.log1p(frame.rms*1000),
      frame.spectralCentroidHz/(sampleRate/2),
      frame.spectralFlux,
      frame.f0Hz===null?0:Math.log1p(frame.f0Hz)/Math.log1p(maxF0Hz),
      frame.f0Confidence,
      frame.voiced?1:0
    ]
  }));
  return {
    schema:"aivault.dh45.dh42-feature-set.v1",
    sampleId,audioSha256,
    featureSchema:"dh42-mel-rms-centroid-flux-f0-v1",
    dimension:frames[0]?.features.length??melBins+5,
    sampleRate,frameMs,hopMs,melBins,
    durationMs:analysis.durationMs,
    frames,
    source:{method:analysis.method,modelInference:analysis.modelInference}
  };
}

/** Extract actual DH-42 features from each approved sample's supplied mono PCM and train DH-45. */
export function trainDH45FromPcmManifest(manifest, pcmSamples, options={}) {
  const checked=validateCorpusManifest(manifest);
  if(!checked.ok) { const e=new Error("DH-39 validation failed; PCM training refused");e.validation=checked;throw e; }
  if(!Array.isArray(pcmSamples)) throw new TypeError("pcmSamples must be an array");
  const approved=manifest.samples.filter(s=>s.annotation.status==="approved" &&
    s.rights.consentConfirmed===true && /training/i.test(s.rights.usageScope));
  if(!approved.length) throw new Error("No approved, consented training samples");
  const supplied=new Map(pcmSamples.map(x=>[x?.sampleId,x]));
  if(supplied.size!==pcmSamples.length) throw new Error("Duplicate PCM sampleId");
  const featureSets=[];
  for(const sample of approved) {
    const input=supplied.get(sample.sampleId);
    if(!input) throw new Error("Missing PCM for approved sample "+sample.sampleId);
    if(input.audioSha256!==sample.audio.sha256) throw new Error("PCM provenance mismatch for sample "+sample.sampleId);
    if(input.sampleRate!==sample.audio.sampleRateHz) throw new Error("PCM sample rate does not match DH-39 metadata for "+sample.sampleId);
    if(!(input.pcm instanceof Float32Array||input.pcm instanceof Float64Array)) throw new TypeError("Decoded mono Float32Array/Float64Array PCM required");
    const expectedSamples=Math.round(sample.audio.durationMs*input.sampleRate/1000);
    if(Math.abs(input.pcm.length-expectedSamples)>Math.ceil(input.sampleRate*0.05)) {
      throw new RangeError("Decoded PCM duration differs from DH-39 metadata for "+sample.sampleId);
    }
    featureSets.push(extractDH45FeaturesFromPcm({
      sampleId:sample.sampleId,audioSha256:sample.audio.sha256,pcm:input.pcm,
      sampleRate:input.sampleRate,...options.features
    }));
  }
  const model=trainDH45FromManifest(manifest,featureSets,options.training??{});
  return {model,featureSets:featureSets.map(({sampleId,audioSha256,featureSchema,dimension,sampleRate,frameMs,hopMs,melBins,durationMs,frames,source})=>({
    sampleId,audioSha256,featureSchema,dimension,sampleRate,frameMs,hopMs,melBins,durationMs,frames,source
  }))};
}

export function inferDH45Pcm(model,{pcm,sampleRate,audioSha256,sampleId,...options}) {
  if(typeof audioSha256!=="string"||!/^[a-f0-9]{64}$/i.test(audioSha256)) throw new TypeError("A source audio SHA-256 is required");
  const featureSet=extractDH45FeaturesFromPcm({sampleId:sampleId??"inference-audio",audioSha256,pcm,sampleRate,...options.features});
  return {sampleId:featureSet.sampleId,audioSha256,featureSchema:featureSet.featureSchema,
    predictions:featureSet.frames.map(frame=>({timeMs:frame.timeMs,...inferDH45Frame(model,frame.features,options.inference??{})})),
    featureSet};
}

export { evaluateDH45 };
