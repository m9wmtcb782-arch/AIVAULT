import { loadG2pmConvertedAssets } from './g2pm-asset-loader.mjs';
import { createAivaultG2pmLyricsProvider } from './g2pm-lyrics-adapter.mjs';
import { createMandarinTinyCandidateManifest, createMandarinWaveformPhonemeModel } from './mandarin-waveform-phoneme-model.mjs';
import { createMandarinPhoneVocabulary } from './mandarin-lyrics-alignment.mjs';
import { alignMandarinLyrics } from './mandarin-lyrics-pipeline.mjs';
import { decodeAudioBlobToMonoPcm } from './browser-audio-decode.mjs';

const fail=message=>{throw new TypeError(message);};

/**
 * Compose the real CPU G2pM text front-end, Charsiu waveform posterior model,
 * and DH-26 DTW aligner into one browser-side Mandarin lyric alignment engine.
 * Converted G2pM assets are supplied by the caller; the Charsiu model is fetched
 * from its immutable public revision and SHA-256 checked before ONNX loading.
 */
export async function createAivaultMandarinLyricsEngine(options={}){
 const {
  convertedG2pmAssets,phraseOverrides={},charOverrides={},
  manifest=createMandarinTinyCandidateManifest(),
  ort,importRuntime,verifiedModel,fetchImpl,digest,signal,
  phoneVocabulary=createMandarinPhoneVocabulary()
 }=options;
 if(!convertedG2pmAssets||typeof convertedG2pmAssets!=='object')fail('必須提供已轉換的 G2pM JSON 資產');
 const loaded=loadG2pmConvertedAssets(convertedG2pmAssets);
 const g2p=createAivaultG2pmLyricsProvider({
  cpuRuntime:loaded.runtime,phraseOverrides,charOverrides
 });
 const acousticModel=await createMandarinWaveformPhonemeModel({
  manifest,ort,importRuntime,verifiedModel,fetchImpl,digest,signal
 });
 const metadata=Object.freeze({
  engine:'AIVAULT_MANDARIN_LYRICS_ENGINE',
  version:'aivault-mandarin-lyrics-engine-v1',
  g2p:g2p.metadata,
  g2pmAssetLoader:loaded.metadata,
  acousticModel:acousticModel.metadata,
  phoneVocabularySize:Object.keys(phoneVocabulary).length,
  workflow:'CPU_G2PM_TO_CHARSIU_FRAME_LOGITS_TO_DTW'
 });
 return Object.freeze({
  metadata,
  pronounce:text=>g2p.analyze(text),
  async align({text,pcm,sourceAudioSha256=null,options:alignmentOptions={}}={}){
   return alignMandarinLyrics({
    text,pcm,g2p,acousticModel,phoneVocabulary,sourceAudioSha256,
    options:{...alignmentOptions,g2pProvider:g2p.metadata.engine}
   });
  },
  async alignAudioFile({text,blob,sourceAudioSha256=null,decodeOptions={},options:alignmentOptions={}}={}){
   const decoded=await decodeAudioBlobToMonoPcm(blob,{...decodeOptions,targetSampleRate:16000});
   const alignment=await alignMandarinLyrics({
    text,pcm:decoded.pcm,g2p,acousticModel,phoneVocabulary,sourceAudioSha256,
    options:{...alignmentOptions,g2pProvider:g2p.metadata.engine}
   });
   const {pcm:discardedPcm,...audioDecode}=decoded;
   return Object.freeze({...alignment,audioDecode:Object.freeze(audioDecode)});
  },
  async release(){await acousticModel.release();}
 });
}
