const fail=message=>{throw new TypeError(message);};
const REVISION='170526efad0a3ef9b55a9ad4579f73218f9be06c';
const EXPECTED_PARAMETERS=401548;
const PUBLISHED_README_PARAMETERS=477228;
const EXPECTED={
 'lstm.weight_ih_l0':[128,64],'lstm.weight_hh_l0':[128,32],'lstm.bias_ih_l0':[128],'lstm.bias_hh_l0':[128],
 'lstm.weight_ih_l0_reverse':[128,64],'lstm.weight_hh_l0_reverse':[128,32],'lstm.bias_ih_l0_reverse':[128],'lstm.bias_hh_l0_reverse':[128],
 'logit_layer.0.weight':[32,64],'logit_layer.0.bias':[32]
};
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
export function inspectG2pmCheckpoint(doc){
 if(!obj(doc)||doc.schemaVersion!==1||doc.upstream?.revision!==REVISION)fail('資產版本或 schema 不符');
 if(!obj(doc.weights)||!obj(doc.assets))fail('缺少 weights/assets');
 const names=['embedding.weight',...Object.keys(EXPECTED),'logit_layer.2.weight','logit_layer.2.bias'];
 const actual=Object.keys(doc.weights).sort(),wanted=[...names].sort();
 if(actual.length!==wanted.length||actual.some((x,i)=>x!==wanted[i]))fail('checkpoint 必須精確包含 13 組官方張量');
 const tensors={};let parameterCount=0;
 for(const name of names){
  const t=doc.weights[name];
  if(!obj(t)||!Array.isArray(t.shape)||!Array.isArray(t.data))fail('張量格式錯誤：'+name);
  let size=1;
  for(const dim of t.shape){if(!Number.isSafeInteger(dim)||dim<1)fail('張量維度無效：'+name);size*=dim;}
  if(size!==t.data.length)fail('張量資料長度不符：'+name);
  if(t.data.some(v=>typeof v!=='number'||!Number.isFinite(v)))fail('張量含非有限值：'+name);
  parameterCount+=size;tensors[name]=t.shape;
 }
 const emb=doc.weights['embedding.weight'];
 if(emb.shape.length!==2||emb.shape[1]!==64)fail('官方 embedding 必須為 [vocab,64]');
 for(const [name,shape] of Object.entries(EXPECTED))if(JSON.stringify(tensors[name])!==JSON.stringify(shape))fail('官方張量形狀不符：'+name);
 const fc=doc.weights['logit_layer.2.weight'],bias=doc.weights['logit_layer.2.bias'];
 if(fc.shape.length!==2||fc.shape[1]!==32||bias.shape.length!==1||bias.shape[0]!==fc.shape[0])fail('輸出層形狀不符');
 const vocab=emb.shape[0],classes=fc.shape[0];
 if(vocab!==5398||classes!==876)fail('固定版本詞彙或類別數不符');
 if(parameterCount!==EXPECTED_PARAMETERS)fail('參數總數不符：'+parameterCount+' != '+EXPECTED_PARAMETERS);
 if(!obj(doc.assets.charToIndex)||Object.keys(doc.assets.charToIndex).length!==vocab)fail('字元字典大小與 embedding 不符');
 if(!obj(doc.assets.pronunciationToClass)||Object.keys(doc.assets.pronunciationToClass).length!==classes)fail('發音類別數與輸出層不符');
 const charIds=Object.values(doc.assets.charToIndex),classIds=Object.values(doc.assets.pronunciationToClass);
 for(const [label,ids,count] of [['charToIndex',charIds,vocab],['pronunciationToClass',classIds,classes]]){
  if(ids.some(x=>!Number.isInteger(x)||x<0||x>=count)||new Set(ids).size!==count)fail(label+' 必須為完整且唯一的連續索引');
 }
 return Object.freeze({status:'STRUCTURE_VALID',upstreamRevision:REVISION,embeddingSize:64,hiddenSize:32,fcHiddenSize:32,vocabularySize:vocab,pronunciationClassCount:classes,parameterCount,expectedParameterCount:EXPECTED_PARAMETERS,publishedReadmeParameterCount:PUBLISHED_README_PARAMETERS,readmeCountMatchesCheckpoint:false,weightsVerified:false,accuracyVerified:false});
}
