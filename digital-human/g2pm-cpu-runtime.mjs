const fail=message=>{throw new TypeError(message);};
const DEFAULT_SPECIAL=Object.freeze({unk:'<UNK>',bos:'시',eos:'끝'});
const MAX_SEQUENCE=512;
const finiteArray=(x)=>x instanceof Float32Array||x instanceof Float64Array;

function tensor(weights,name,rows,cols){
 const t=weights[name];
 if(!t||!finiteArray(t.data)||!Array.isArray(t.shape)||t.shape.length!==2||t.shape[0]!==rows||t.shape[1]!==cols||t.data.length!==rows*cols)fail('權重張量形狀不符：'+name);
 for(const v of t.data)if(!Number.isFinite(v))fail('權重含非有限值：'+name);
 return t.data;
}
function vector(weights,name,size){
 const t=weights[name];
 if(!t||!finiteArray(t.data)||!Array.isArray(t.shape)||t.shape.length!==1||t.shape[0]!==size||t.data.length!==size)fail('權重向量形狀不符：'+name);
 for(const v of t.data)if(!Number.isFinite(v))fail('權重含非有限值：'+name);
 return t.data;
}
const f32=Math.fround;
const sigmoid=x=>x>=0?f32(1/f32(1+f32(Math.exp(f32(-x))))):f32(f32(Math.exp(f32(x)))/f32(1+f32(Math.exp(f32(x)))));

function makeCell(input,hidden,cellState,weightIH,weightHH,biasIH,biasHH,H){
 const gates=new Float32Array(4*H);
 for(let r=0;r<4*H;r++){
  // Official checkpoint tensors are float32. Mirror NumPy's float32
  // matmul -> bias-add -> input/recurrent-add sequence.
  let inputDot=0,recurrentDot=0;
  const row=r*input.length;
  for(let k=0;k<input.length;k++)inputDot=f32(inputDot+f32(input[k]*weightIH[row+k]));
  const recurrent=r*H;
  for(let k=0;k<H;k++)recurrentDot=f32(recurrentDot+f32(hidden[k]*weightHH[recurrent+k]));
  const inputAffine=f32(inputDot+biasIH[r]);
  const recurrentAffine=f32(recurrentDot+biasHH[r]);
  gates[r]=f32(inputAffine+recurrentAffine);
 }
 const nextH=new Float32Array(H),nextC=new Float32Array(H);
 for(let j=0;j<H;j++){
  const i=sigmoid(gates[j]),f=sigmoid(gates[H+j]),g=Math.tanh(gates[2*H+j]),o=sigmoid(gates[3*H+j]);
  nextC[j]=f32(f32(f*cellState[j])+f32(i*g));
  nextH[j]=f32(o*f32(Math.tanh(nextC[j])));
 }
 return {h:nextH,c:nextC};
}

function validateAssets(assets){
 if(!assets||typeof assets!=='object')fail('缺少 G2pM 字典資產');
 for(const key of ['charToIndex','pronunciationToClass','cedict'])if(!assets[key]||typeof assets[key]!=='object')fail('缺少字典：'+key);
 const special={...DEFAULT_SPECIAL,...assets.specialTokens};
 for(const token of Object.values(special))if(typeof token!=='string'||!token)fail('特殊 token 設定錯誤');
 for(const token of Object.values(special))if(!Number.isInteger(assets.charToIndex[token]))fail('charToIndex 缺少特殊 token：'+token);
 return {special,classToPronunciation:Object.fromEntries(Object.entries(assets.pronunciationToClass).map(([p,id])=>[id,p]))};
}
function validateWeights(weights){
 if(!weights||typeof weights!=='object')fail('缺少 G2pM 權重');
 const emb=weights['embedding.weight'];
 if(!emb||!finiteArray(emb.data)||!Array.isArray(emb.shape)||emb.shape.length!==2)fail('embedding.weight 格式錯誤');
 const vocab=emb.shape[0],E=emb.shape[1],H=weights['lstm.weight_hh_l0']?.shape?.[1],C=weights['logit_layer.2.weight']?.shape?.[0],D=weights['logit_layer.0.weight']?.shape?.[0];
 if(!Number.isInteger(vocab)||vocab<2||!Number.isInteger(E)||E<1||!Number.isInteger(H)||H<1||!Number.isInteger(C)||C<2||!Number.isInteger(D)||D<1)fail('G2pM 權重維度無效');
 if(emb.data.length!==vocab*E)fail('embedding.weight 長度錯誤');
 for(const value of emb.data)if(!Number.isFinite(value))fail('embedding.weight 含非有限值');
 const t={
  embedding:emb.data,
  fwIH:tensor(weights,'lstm.weight_ih_l0',4*H,E),fwHH:tensor(weights,'lstm.weight_hh_l0',4*H,H),
  fwBIH:vector(weights,'lstm.bias_ih_l0',4*H),fwBHH:vector(weights,'lstm.bias_hh_l0',4*H),
  bwIH:tensor(weights,'lstm.weight_ih_l0_reverse',4*H,E),bwHH:tensor(weights,'lstm.weight_hh_l0_reverse',4*H,H),
  bwBIH:vector(weights,'lstm.bias_ih_l0_reverse',4*H),bwBHH:vector(weights,'lstm.bias_hh_l0_reverse',4*H),
  fc0W:tensor(weights,'logit_layer.0.weight',D,2*H),fc0B:vector(weights,'logit_layer.0.bias',D),
  fc1W:tensor(weights,'logit_layer.2.weight',C,D),fc1B:vector(weights,'logit_layer.2.bias',C),
  vocab,E,H,C,D
 };
 return t;
}
function runDirection(ids,w,reverse){
 const {embedding,E,H}=w,len=ids.length,states=new Array(len);
 let h=new Float32Array(H),c=new Float32Array(H);
 for(let step=0;step<len;step++){
  const pos=reverse?len-1-step:step,id=ids[pos];
  if(!Number.isInteger(id)||id<0||id>=w.vocab)fail('字元索引超出 embedding 範圍');
  const x=embedding.subarray?embedding.subarray(id*E,(id+1)*E):embedding.slice(id*E,(id+1)*E);
  const cell=reverse?makeCell(x,h,c,w.bwIH,w.bwHH,w.bwBIH,w.bwBHH,H):makeCell(x,h,c,w.fwIH,w.fwHH,w.fwBIH,w.fwBHH,H);
  h=cell.h;c=cell.c;states[pos]=h;
 }
 return states;
}
function classifyAt(hidden,w){
 const h0=new Float32Array(w.D);
 for(let r=0;r<w.D;r++){
  let dot=0,row=r*(2*w.H);
  for(let k=0;k<2*w.H;k++)dot=f32(dot+f32(hidden[k]*w.fc0W[row+k]));
  const sum=f32(dot+w.fc0B[r]);
  h0[r]=sum>0?sum:0;
 }
 let best=0,bestValue=-Infinity;
 for(let r=0;r<w.C;r++){
  let dot=0,row=r*w.D;
  for(let k=0;k<w.D;k++)dot=f32(dot+f32(h0[k]*w.fc1W[row+k]));
  const sum=f32(dot+w.fc1B[r]);
  if(sum>bestValue){bestValue=sum;best=r;}
 }
 return best;
}

/**
 * CPU-only inference for the official G2pM one-layer BiLSTM classifier.
 * Weights and lexical assets must be converted and supplied by the caller.
 */
export function createG2pmCpuRuntime({weights,assets,maxSequenceLength=MAX_SEQUENCE,modelRevision='unverified',weightsSha256=null}={}){
 const w=validateWeights(weights),a=validateAssets(assets);
 if(!Number.isInteger(maxSequenceLength)||maxSequenceLength<3||maxSequenceLength>4096)fail('maxSequenceLength 必須介於 3 至 4096');
 if(weightsSha256!==null&&!/^[a-f0-9]{64}$/i.test(weightsSha256))fail('weightsSha256 必須是 SHA-256');
 const classEntries=Object.entries(assets.pronunciationToClass),classCount=classEntries.length,classIds=new Set(classEntries.map(([,id])=>id));
 if(classCount!==w.C)fail('pronunciationToClass 類別數與輸出層不符');
 if(classIds.size!==classCount||classEntries.some(([,id])=>!Number.isInteger(id)||id<0||id>=w.C))fail('發音類別索引必須唯一且連續');
 for(let id=0;id<w.C;id++)if(!classIds.has(id))fail('發音類別索引缺號：'+id);
 const charEntries=Object.entries(assets.charToIndex),charIds=new Set(charEntries.map(([,id])=>id));
 if(charIds.size!==charEntries.length)fail('charToIndex 索引必須唯一');
 for(const [char,id] of charEntries)if(!Number.isInteger(id)||id<0||id>=w.vocab)fail('字元索引超出 embedding 範圍：'+char);
 if(charEntries.length!==w.vocab)fail('charToIndex 與 embedding 詞彙維度不一致');
 for(let id=0;id<w.vocab;id++)if(!charIds.has(id))fail('charToIndex 索引缺號：'+id);
 for(const [char,list] of Object.entries(assets.cedict)){
  if(!Array.isArray(list)||list.some(p=>typeof p!=='string'||!p))fail('CEDICT 候選發音格式錯誤：'+char);
  if(list.length>1&&list.some(p=>!Object.prototype.hasOwnProperty.call(assets.pronunciationToClass,p)))fail('多音字候選不在模型類別表：'+char);
 }
 const metadata=Object.freeze({engine:'AIVAULT_G2PM_CPU_BILSTM',architecture:'1-layer BiLSTM + FC + ReLU + FC',modelRevision,weightsSha256,weightsVerified:false,embeddingSize:w.E,hiddenSize:w.H,classCount:w.C});
 function convert(text,{charSplit=false,tone=true}={}){
  if(typeof text!=='string'||!text.length)fail('輸入文字不可為空');
  const chars=[...text];
  if(chars.length>maxSequenceLength-2)fail('輸入序列超過 G2pM CPU 上限');
  const ids=[assets.charToIndex[a.special.bos],...chars.map(ch=>Number.isInteger(assets.charToIndex[ch])?assets.charToIndex[ch]:assets.charToIndex[a.special.unk]),assets.charToIndex[a.special.eos]];
  const candidateLists=chars.map(ch=>Array.isArray(assets.cedict[ch])?assets.cedict[ch]:[]);
  const targetPositions=[];
  for(let i=0;i<candidateLists.length;i++)if(candidateLists[i].length>1)targetPositions.push(i+1);
  let predictions=[];
  if(targetPositions.length){
   const fw=runDirection(ids,w,false),bw=runDirection(ids,w,true);
   predictions=targetPositions.map(pos=>{
    const hidden=new Float32Array(2*w.H);hidden.set(fw[pos],0);hidden.set(bw[pos],w.H);
    return classifyAt(hidden,w);
   });
  }
  const predByPosition=new Map(targetPositions.map((p,i)=>[p-1,predictions[i]]));
  const result=chars.map((ch,i)=>{
   const candidates=candidateLists[i];
   let pronunciation=ch;
   if(candidates.length===1)pronunciation=candidates[0];
   else if(candidates.length>1){
    const classId=predByPosition.get(i),classPron=a.classToPronunciation[classId];
    if(typeof classPron!=='string')fail('模型輸出類別不存在：'+classId);
    // Match upstream G2pM: the classifier's global class is returned even if it is
    // absent from this character's CEDICT candidate list.
    pronunciation=classPron;
   }
   // Upstream strips the final tone marker only for dictionary pronunciations.
   if(!tone&&candidates.length>0&&pronunciation.length>0)pronunciation=pronunciation.slice(0,-1);
   return pronunciation;
  });
  if(charSplit)return result;
  let merged='',delimiter='|';
  // Python len(str) counts Unicode code points; JS String.length counts UTF-16 code units.
  for(const p of result){let item=p;const singleCodePoint=[...item].length===1;if(!singleCodePoint&&merged.length>0&&merged.at(-1)!==delimiter)item=delimiter+item;merged+=item+(singleCodePoint?'':'|');}
  if(merged.endsWith(delimiter))merged=merged.slice(0,-1);
  return merged.split(delimiter);
 }
 return Object.freeze({metadata,convert});
}
