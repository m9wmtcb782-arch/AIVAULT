import { createG2pmCpuRuntime } from './g2pm-cpu-runtime.mjs';
import { createG2pMModelAdapter, createMandarinG2pRuntime } from './mandarin-g2p-runtime.mjs';

const fail=message=>{throw new TypeError(message);};

/**
 * Connect the AIVAULT CPU G2pM inference engine to the Mandarin lyric
 * pronunciation provider. The caller supplies already-converted tensors and
 * lexical assets; this module never downloads, invents, or hardcodes weights.
 */
export function createAivaultG2pmLyricsProvider(options={}){
 const {
  cpuRuntime:providedRuntime,weights,assets,maxSequenceLength=512,modelRevision='unverified',
  weightsSha256=null,phraseOverrides={},charOverrides={}
 }=options;
 const cpuRuntime=providedRuntime??createG2pmCpuRuntime({
  weights,assets,maxSequenceLength,modelRevision,weightsSha256
 });
 if(!cpuRuntime||typeof cpuRuntime.convert!=='function'||!cpuRuntime.metadata)fail('必須提供有效的 G2pM CPU runtime');
 const model=createG2pMModelAdapter({
  runtime:Object.freeze({
   infer(text,settings={}){
    return cpuRuntime.convert(text,{
     charSplit:settings.charSplit!==false,
     tone:settings.tone!==false
    });
   }
  }),
  modelId:'AIVAULT_G2PM_CPU_BILSTM',
  version:cpuRuntime.metadata.modelRevision,
  weightsVerified:cpuRuntime.metadata.weightsVerified===true
 });
 const pronunciationRuntime=createMandarinG2pRuntime({
  model,phraseOverrides,charOverrides,version:'aivault-g2pm-lyrics-provider-v1'
 });
 const metadata=Object.freeze({
  engine:'AIVAULT_G2PM_LYRICS_PROVIDER',
  modelId:model.modelId,
  modelRevision:cpuRuntime.metadata.modelRevision,
  weightsSha256:cpuRuntime.metadata.weightsSha256,
  weightsVerified:cpuRuntime.metadata.weightsVerified,
  hiddenSize:cpuRuntime.metadata.hiddenSize,
  embeddingSize:cpuRuntime.metadata.embeddingSize,
  pronunciationClasses:cpuRuntime.metadata.classCount,
  reviewPolicy:'MODEL_CONFIDENCE_OR_EXPLICIT_OVERRIDE'
 });
 return Object.freeze({
  metadata,
  analyze:text=>pronunciationRuntime.analyze(text),
  convert:text=>pronunciationRuntime.convert(text),
  cpuRuntime
 });
}
