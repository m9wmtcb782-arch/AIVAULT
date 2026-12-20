const fail=message=>{throw new TypeError(message);};
const PINYIN=/^[a-züv:]+[1-5]$/i;
const PUNCT=/^[\p{P}\p{S}\s]+$/u;
const ASCII_OR_NUMBER=/^[\p{Script=Latin}\p{N}]+$/u;

function validatePronunciation(value,unit){
 if(typeof value!=='string')fail('G2P 未回傳字串：'+unit);
 const p=value.trim().toLowerCase();
 if(PINYIN.test(p)||PUNCT.test(unit)||ASCII_OR_NUMBER.test(unit))return p;
 fail('G2P 未回傳帶聲調拼音：'+unit+' → '+value);
}
function validateConfidence(value,unit){
 if(value===undefined||value===null)return null;
 if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>1)fail('G2P confidence 必須介於 0 至 1：'+unit);
 return value;
}
function validateOverrideMap(overrides){
 if(overrides===undefined)return Object.freeze({});
 if(!overrides||typeof overrides!=='object'||Array.isArray(overrides))fail('overrides 必須是物件');
 const result={};
 for(const [phrase,values] of Object.entries(overrides)){
  const units=[...phrase];
  if(!phrase||units.length>64||!Array.isArray(values)||values.length!==units.length)fail('每個詞組覆寫必須逐字提供拼音：'+phrase);
  result[phrase]=Object.freeze(values.map((v,i)=>validatePronunciation(v,units[i])));
 }
 return Object.freeze(result);
}
function validateCharOverrides(overrides){
 if(overrides===undefined)return Object.freeze({});
 if(!overrides||typeof overrides!=='object'||Array.isArray(overrides))fail('charOverrides 必須是物件');
 const result={};
 for(const [char,value] of Object.entries(overrides)){
  if([...char].length!==1)fail('charOverrides 的 key 必須是一個 Unicode 字元');
  result[char]=validatePronunciation(value,char);
 }
 return Object.freeze(result);
}

/**
 * Browser-side orchestration adapter for a G2pM-compatible model.
 * The model itself is injected; this module does not pretend that upstream
 * Python pickle weights have been converted to a browser model.
 */
export function createMandarinG2pRuntime({model,phraseOverrides={},charOverrides={},version='aivault-g2p-runtime-v1'}={}){
 if(!model||typeof model.predict!=='function')fail('必須注入已載入的 G2P model.predict(text, options)');
 const phrases=validateOverrideMap(phraseOverrides),chars=validateCharOverrides(charOverrides);
 const phraseKeys=Object.keys(phrases).sort((a,b)=>[...b].length-[...a].length);
 const metadata=Object.freeze({engine:'AIVAULT_MANDARIN_G2P_RUNTIME',version,modelId:model.modelId??'INJECTED_G2P_MODEL',modelVersion:model.version??null,modelWeightsVerified:model.weightsVerified===true,lexiconVersion:'manual-overrides-v1'});
 function analyze(text){
  if(typeof text!=='string'||!text.trim()||[...text].length>4000)fail('文字必須是 1–4000 字元的非空字串');
  const units=[...text];
  const raw=model.predict(text,{charSplit:true,tone:true});
  if(!Array.isArray(raw)||raw.length!==units.length)fail('模型輸出必須與 Unicode 字元數一對一');
  const output=new Array(units.length),source=new Array(units.length),confidence=new Array(units.length).fill(null),offsets=[],overridden=new Uint8Array(units.length);
  let offset=0;
  for(const unit of units){offsets.push(offset);offset+=unit.length;}
  // Apply explicit human-approved overrides before validating model output so
  // they can intentionally rescue unknown or context-ambiguous characters.
  for(let i=0;i<units.length;){
   const phrase=phraseKeys.find(key=>text.startsWith(key,offsets[i]));
   if(phrase){
    const values=phrases[phrase];
    for(let j=0;j<values.length;j++){output[i+j]=values[j];source[i+j]='PHRASE_OVERRIDE';confidence[i+j]=null;overridden[i+j]=1;}
    i+=values.length;continue;
   }
   if(Object.prototype.hasOwnProperty.call(chars,units[i])){
    output[i]=chars[units[i]];source[i]='CHAR_OVERRIDE';confidence[i]=null;overridden[i]=1;
   }
   i++;
  }
  for(let i=0;i<units.length;i++){
   if(overridden[i])continue;
   const unit=units[i],item=raw[i];
   const pronunciation=typeof item==='string'?item:item?.pinyin;
   output[i]=validatePronunciation(pronunciation,unit);
   confidence[i]=typeof item==='string'?null:validateConfidence(item?.confidence,unit);
   source[i]='MODEL';
  }
  const items=units.map((unit,i)=>{
   const nonSpeech=PUNCT.test(unit)||ASCII_OR_NUMBER.test(unit);
   return Object.freeze({unit,pinyin:output[i],source:source[i],confidence:confidence[i],requiresReview:source[i]==='MODEL'&&!nonSpeech&&(confidence[i]===null||confidence[i]<0.8)});
  });
  return Object.freeze({text,items:Object.freeze(items),pronunciations:Object.freeze(output),reviewRequired:items.some(x=>x.requiresReview),metadata});
 }
 return Object.freeze({
  metadata,
  analyze,
  convert(text){return [...analyze(text).pronunciations];}
 });
}

/** Create an adapter around a converted G2pM-compatible inference module. */
export function createG2pMModelAdapter({runtime,modelId='g2pM',version='unverified',weightsVerified=false}={}){
 if(!runtime||typeof runtime.infer!=='function')fail('runtime 必須提供 infer(text, options)');
 return Object.freeze({
  modelId,version,weightsVerified,
  predict(text,options={}){return runtime.infer(text,{charSplit:options.charSplit!==false,tone:options.tone!==false});}
 });
}
