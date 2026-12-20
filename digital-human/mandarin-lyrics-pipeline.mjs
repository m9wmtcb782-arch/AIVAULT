import { forcedAlignMandarinLogits, createMandarinPhoneVocabulary } from './mandarin-lyrics-alignment.mjs';

const fail=message=>{throw new TypeError(message);};
const isPinyin=s=>/^[a-züv:]+[1-5]$/i.test(s);
const isPunctuation=s=>/^[\p{P}\p{S}\s]+$/u.test(s);

/** Convert a Mandarin G2P provider's per-character output into spoken syllables. */
export function g2pMandarinTextUnits(text,g2p){
 if(typeof text!=='string'||!text.trim()||[...text].length>4000)fail('歌詞必須是 1–4000 字元的非空文字');
 if(!g2p||typeof g2p.convert!=='function')fail('必須提供 G2pM 相容的 convert(text) 引擎');
 const chars=[...text],phones=g2p.convert(text);
 if(!Array.isArray(phones)||phones.length!==chars.length)fail('G2P 必須回傳與文字字元一對一的拼音陣列');
 const syllables=[];
 for(let i=0;i<chars.length;i++){
  const p=String(phones[i]??'').trim();
  if(isPinyin(p))syllables.push(Object.freeze({text:chars[i],pinyin:p.toLowerCase()}));
  else if(!isPunctuation(chars[i]))fail('G2P 未能為字元「'+chars[i]+'」產生帶聲調拼音：'+p);
 }
 if(!syllables.length)fail('歌詞沒有可對齊的中文音節');
 return Object.freeze(syllables);
}

/**
 * Full browser-side path: 16 kHz PCM -> supplied G2P -> DH-25 frame logits -> DH-26 DTW.
 * The G2P model is injected; this function never invents a pronunciation.
 */
export async function alignMandarinLyrics({text,pcm,g2p,acousticModel,phoneVocabulary=createMandarinPhoneVocabulary(),sourceAudioSha256=null,options={}}){
 if(!acousticModel||typeof acousticModel.infer!=='function')fail('必須提供 DH-25 waveform acousticModel');
 if(sourceAudioSha256!==null&&(typeof sourceAudioSha256!=='string'||!/^[a-f0-9]{64}$/i.test(sourceAudioSha256)))fail('sourceAudioSha256 必須是音訊檔案的 SHA-256');
 const syllables=g2pMandarinTextUnits(text,g2p);
 const recognition=await acousticModel.infer(pcm);
 if(recognition?.sampleRate!==16000||!(recognition.frameLogits instanceof Float32Array)||!Number.isInteger(recognition.vocabSize))fail('DH-25 必須回傳 16 kHz frameLogits 與 vocabSize');
 const alignment=forcedAlignMandarinLogits({
  frameLogits:recognition.frameLogits,
  frames:recognition.frameCount,
  vocabSize:recognition.vocabSize,
  syllables,
  phoneVocabulary,
  frameResolutionSeconds:recognition.frameResolutionSeconds,
  silenceRunThreshold:options.silenceRunThreshold??4,
  maxDpCells:options.maxDpCells??4000000
 });
 return Object.freeze({...alignment,sourceAudioSha256,modelSha256:recognition.model?.sha256??null,model:recognition.model??null,syllableCount:syllables.length,g2pProvider:options.g2pProvider??'INJECTED_G2P_MODEL',alignmentStatus:'FORCED_ALIGNMENT_ESTIMATE_REQUIRES_REVIEW'});
}
