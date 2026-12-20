import { MANDARIN_CHARSiu_PHONE_LABELS } from './mandarin-phone-vocabulary.mjs';

const fail=message=>{throw new TypeError(message);};
const SIL='[SIL]';
const CONSONANTS=new Set(['b','p','m','f','d','t','n','l','g','k','h','j','q','x','zh','ch','sh','r','z','c','s']);
const TRANSFORM={
 ju:'jv',qu:'qv',xu:'xv',jue:'jve',que:'qve',xue:'xve',
 quan:'qvan',xuan:'xvan',juan:'jvan',qun:'qvn',xun:'xvn',jun:'jvn',
 yuan:'van',yue:'ve',yun:'vn',you:'iou',yan:'ian',yin:'in',
 wa:'ua',wo:'uo',wai:'uai',weng:'ueng',wang:'uang',wu:'u',
 yu:'v',yi:'i',yo:'io',ya:'ia',ye:'ie',yao:'iao',yang:'iang',
 ying:'ing',yong:'iong',yvan:'van',yve:'ve',yvn:'vn',
 wei:'ui',wan:'uan',wen:'un',yv:'v',wuen:'un',wuo:'uo',wuang:'uang',
 wuan:'uan',wua:'ua',wuai:'uai',
 zhi:'zhiii',chi:'chiii',shi:'shiii',zi:'zii',ci:'cii',si:'sii'
};
const ER={er1:['e1','rr'],er2:['e2','rr'],er3:['e3','rr'],er4:['e4','rr'],er5:['e5','rr'],r5:['e5','rr']};
const RHYME={
 iu1:'iou1',iu2:'iou2',iu3:'iou3',iu4:'iou4',iu5:'iou5',
 'u:e1':'ve1','u:e2':'ve2','u:e3':'ve3','u:e4':'ve4','u:e5':'ve5',
 'u:1':'v1','u:2':'v2','u:3':'v3','u:4':'v4','u:5':'v5',
 ueng1:['u1','eng1'],ueng2:['u2','eng2'],ueng3:['u3','eng3'],ueng4:['u4','eng4'],ueng5:['u5','eng5'],
 io5:['i5','o5'],io4:['i4','o4'],io1:['i1','o1']
};
function separateSyllable(syl){
 if(syl==='ri4')return ['r','iii4'];
 const body=syl.slice(0,-1);
 if(body==='ueng'||body==='io'){const r=RHYME[syl]??syl;return Array.isArray(r)?r:[r];}
 if(ER[syl])return ER[syl];
 if(CONSONANTS.has(syl.slice(0,2))){const r=RHYME[syl.slice(2)]??syl.slice(2);return [syl.slice(0,2),...(Array.isArray(r)?r:[r])];}
 if(CONSONANTS.has(syl[0])){const r=RHYME[syl.slice(1)]??syl.slice(1);return [syl[0],...(Array.isArray(r)?r:[r])];}
 return [syl];
}
function splitPinyin(pinyin){
 if(typeof pinyin!=='string'||!/^[a-züv:]+[1-5]$/i.test(pinyin))fail('拼音必須包含 1–5 聲調數字：'+pinyin);
 const raw=pinyin.toLowerCase().replace(/ü/g,'v'),body=raw.slice(0,-1),tone=raw.slice(-1);
 return separateSyllable((TRANSFORM[body]??body)+tone);
}
export function createMandarinPhoneVocabulary(labels=MANDARIN_CHARSiu_PHONE_LABELS){
 if(!Array.isArray(labels)||labels.length<2||labels.length>512||labels.some(x=>typeof x!=='string'||!x.trim())||new Set(labels).size!==labels.length)fail('labels 必須是有序且不重複的音素清單');
 return Object.freeze(Object.fromEntries(labels.map((phone,id)=>[phone,id])));
}

function checkVocabulary(vocab){
 if(!vocab||typeof vocab!=='object'||Array.isArray(vocab))fail('phoneVocabulary 必須是 phone→id 物件');
 const entries=Object.entries(vocab),ids=new Set(entries.map(([,id])=>id));
 if(entries.length<2||entries.length>512||ids.size!==entries.length||entries.some(([p,id])=>!p||!Number.isInteger(id)||id<0||id>=entries.length))fail('phoneVocabulary ID 必須唯一且連續');
 for(let i=0;i<entries.length;i++)if(!ids.has(i))fail('phoneVocabulary ID 必須從 0 連續排列');
 if(!Number.isInteger(vocab[SIL]))fail('phoneVocabulary 缺少 [SIL]');
 return Object.freeze({phoneToId:Object.freeze({...vocab}),idToPhone:Object.freeze(Object.fromEntries(entries.map(([p,id])=>[id,p]))),silenceId:vocab[SIL]});
}

/** Convert one G2P syllable per spoken text unit into Charsiu Mandarin phones. */
export function mandarinSyllablesToPhoneSequence(syllables,phoneVocabulary){
 if(!Array.isArray(syllables)||syllables.length<1||syllables.length>4000)fail('syllables 必須是 1–4000 筆');
 const vocab=checkVocabulary(phoneVocabulary),phones=[],phoneToUnit=[];
 for(let i=0;i<syllables.length;i++){
  const item=syllables[i];
  if(!item||typeof item.text!=='string'||!item.text.trim())fail('每筆 syllable 必須有 text');
  const split=splitPinyin(item.pinyin);
  for(const phone of split){if(!Number.isInteger(vocab.phoneToId[phone]))fail('模型音素字典不含 '+phone+'（'+item.text+'）');phones.push(phone);phoneToUnit.push(i);}
 }
 return Object.freeze({phones:Object.freeze(phones),phoneIds:Object.freeze(phones.map(p=>vocab.phoneToId[p])),phoneToUnit:Object.freeze(phoneToUnit),units:Object.freeze(syllables.map(x=>x.text)),vocabulary:vocab});
}

function softmaxFrame(logits,offset,vocab){
 let max=-Infinity;for(let c=0;c<vocab;c++){const x=logits[offset+c];if(!Number.isFinite(x))fail('frame logits 含非有限數');if(x>max)max=x;}
 let sum=0;for(let c=0;c<vocab;c++)sum+=Math.exp(logits[offset+c]-max);
 const probs=new Float32Array(vocab);for(let c=0;c<vocab;c++)probs[c]=Math.exp(logits[offset+c]-max)/sum;
 return probs;
}
function validateLogits(frameLogits,frames,vocabSize){
 if(!(frameLogits instanceof Float32Array)&&!(frameLogits instanceof Float64Array))fail('frameLogits 必須是 Float32Array 或 Float64Array');
 if(!Number.isInteger(frames)||frames<1||frames>30000||!Number.isInteger(vocabSize)||vocabSize<2||vocabSize>512||frameLogits.length!==frames*vocabSize)fail('logits dimensions 不合法');
}

/** Charsiu-style DTW forced alignment over model frame logits. */
export function forcedAlignMandarinLogits({frameLogits,frames,vocabSize,syllables,phoneVocabulary,frameResolutionSeconds=0.01,silenceRunThreshold=4,maxDpCells=4000000}){
 validateLogits(frameLogits,frames,vocabSize);
 if(!Number.isFinite(frameResolutionSeconds)||frameResolutionSeconds<=0||frameResolutionSeconds>0.1)fail('frameResolutionSeconds 不合法');
 if(!Number.isInteger(silenceRunThreshold)||silenceRunThreshold<1||silenceRunThreshold>30)fail('silenceRunThreshold 不合法');
 if(!Number.isInteger(maxDpCells)||maxDpCells<1||maxDpCells>16000000)fail('maxDpCells 必須介於 1 至 16,000,000');
 const seq=mandarinSyllablesToPhoneSequence(syllables,phoneVocabulary),M=seq.phoneIds.length,V=vocabSize;
 if(Object.keys(seq.vocabulary.phoneToId).length!==V)fail('phoneVocabulary 類別數必須與模型 logits vocabSize 完全相同');
 if(M<1||frames<M)fail('音訊影格數不足以容納目標音素序列');
 if(M*frames>maxDpCells)fail('DTW 計算量超出上限，請分段對齊音訊或縮短歌詞');
 for(const id of seq.phoneIds)if(id>=V)fail('目標音素 ID 超出模型 logits 類別範圍');
 const predictions=new Int32Array(frames),probabilities=new Array(frames);
 for(let f=0;f<frames;f++){
  const p=softmaxFrame(frameLogits,f*V,V);probabilities[f]=p;
  let best=0;for(let c=1;c<V;c++)if(p[c]>p[best])best=c;predictions[f]=best;
 }
 const keep=new Uint8Array(frames);
 for(let i=0;i<frames;){let j=i;while(j<frames&&predictions[j]===predictions[i])j++;const shortSilence=predictions[i]===seq.vocabulary.silenceId&&(j-i)<silenceRunThreshold;for(let k=i;k<j;k++)keep[k]=shortSilence?1:(predictions[i]===seq.vocabulary.silenceId?0:1);i=j;}
 const frameMap=[];for(let f=0;f<frames;f++)if(keep[f])frameMap.push(f);
 if(frameMap.length<M)fail('排除靜音後的有效影格不足');
 // Back pointers are byte-sized; rolling Float64 rows bound memory.
 const cells=frameMap.length*M,back=new Int8Array(cells),prev=new Float64Array(M).fill(Infinity),curr=new Float64Array(M).fill(Infinity);
 const first=probabilities[frameMap[0]];
 prev[0]=-Math.log(Math.max(first[seq.phoneIds[0]],1e-30));
 back[0]=0;
 for(let i=1;i<frameMap.length;i++){
  curr.fill(Infinity);
  const probs=probabilities[frameMap[i]],maxJ=Math.min(i,M-1);
  for(let j=0;j<=maxJ;j++){
   const stay=prev[j],advance=j>0?prev[j-1]:Infinity;
   if(stay===Infinity&&advance===Infinity)continue;
   const move=advance<=stay?advance:stay;
   curr[j]=move-Math.log(Math.max(probs[seq.phoneIds[j]],1e-30));
   back[i*M+j]=advance<=stay?1:0;
  }
  prev.set(curr);
 }
 if(!Number.isFinite(prev[M-1]))fail('DTW 無法抵達最後一個目標音素');
 const alignedPhoneIndex=new Int32Array(frameMap.length);let j=M-1;
 for(let i=frameMap.length-1;i>=0;i--){alignedPhoneIndex[i]=j;if(i>0&&back[i*M+j]===1)j--;}
 if(j!==0)fail('DTW 回溯未抵達第一個音素');
 const frameUnit=new Int32Array(frames).fill(-1),framePhone=new Int32Array(frames).fill(-1);
 for(let k=0;k<frameMap.length;k++){const f=frameMap[k],pi=alignedPhoneIndex[k];framePhone[f]=pi;frameUnit[f]=seq.phoneToUnit[pi];}
 const phoneSegments=[],unitSegments=[];
 for(let f=0;f<frames;){
  const u=frameUnit[f],p=framePhone[f];let end=f+1;
  while(end<frames&&frameUnit[end]===u&&framePhone[end]===p)end++;
  if(u>=0){phoneSegments.push(Object.freeze({symbol:seq.phones[p],unit:seq.units[u],start:f*frameResolutionSeconds,end:end*frameResolutionSeconds,frameCount:end-f}));}
  f=end;
 }
 for(let u=0;u<syllables.length;u++){
  let start=-1,end=-1;for(let f=0;f<frames;f++)if(frameUnit[f]===u){if(start<0)start=f;end=f+1;}
  if(start>=0)unitSegments.push(Object.freeze({text:seq.units[u],pinyin:syllables[u].pinyin,start:start*frameResolutionSeconds,end:end*frameResolutionSeconds,frameCount:end-start}));
 }
 const silenceSegments=[];for(let f=0;f<frames;){if(frameUnit[f]!==-1){f++;continue;}let e=f+1;while(e<frames&&frameUnit[e]===-1)e++;silenceSegments.push(Object.freeze({start:f*frameResolutionSeconds,end:e*frameResolutionSeconds,frameCount:e-f}));f=e;}
 return Object.freeze({version:'aivault-mandarin-forced-alignment-v1',durationSeconds:frames*frameResolutionSeconds,frameResolutionSeconds,phoneSegments:Object.freeze(phoneSegments),unitSegments:Object.freeze(unitSegments),silenceSegments:Object.freeze(silenceSegments),targetPhoneCount:M,alignedFrameCount:frameMap.length,frameCount:frames,algorithm:'CHARSIU_STYLE_DTW_NEGATIVE_LOG_POSTERIOR',alignmentStatus:'FORCED_ALIGNMENT_ESTIMATE_REQUIRES_REVIEW',limitations:Object.freeze(['G2P_SYLLABLES_ARE_CALLER_SUPPLIED','MODEL_POSTERIORS_MUST_MATCH_PHONE_VOCABULARY_ORDER','TIMING_IS_FRAME_RESOLUTION_LIMITED','SINGING_AND_LONG_HELD_VOWELS_REQUIRE_SEPARATE_VALIDATION'])});
}

/** Build syllable inputs from a caller-provided G2P result aligned one-to-one with text units. */
export function createMandarinSyllableInput(textUnits,pinyinSyllables){
 if(!Array.isArray(textUnits)||!Array.isArray(pinyinSyllables)||textUnits.length!==pinyinSyllables.length||textUnits.length<1)fail('textUnits 與 pinyinSyllables 必須等長且非空');
 return Object.freeze(textUnits.map((text,i)=>Object.freeze({text,pinyin:pinyinSyllables[i]})));
}
