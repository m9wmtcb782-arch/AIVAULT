/**
 * DH-46 CPU CTC objective and logit gradients.
 * Input is caller-produced frame logits; this module does not claim an acoustic model.
 */
const NEG_INF=Number.NEGATIVE_INFINITY;
function logAdd(a,b){
 if(a===NEG_INF)return b;if(b===NEG_INF)return a;
 const m=Math.max(a,b);return m+Math.log(Math.exp(a-m)+Math.exp(b-m));
}
function logSum(values){return values.reduce(logAdd,NEG_INF)}
function logSoftmaxRow(row){
 const max=Math.max(...row),sum=row.reduce((s,x)=>s+Math.exp(x-max),0),z=max+Math.log(sum);
 return row.map(x=>x-z);
}
function validMatrix(logits){
 return Array.isArray(logits)&&logits.length>0&&Array.isArray(logits[0])&&logits[0].length>=2&&
  logits.every(row=>Array.isArray(row)&&row.length===logits[0].length&&row.every(Number.isFinite));
}

/**
 * Computes CTC negative log-likelihood and dLoss/dLogits for one sequence.
 * target is an array of class indices; blankIndex defaults to zero.
 */
export function ctcLossAndGradient(logits,target,{blankIndex=0}={}){
 if(!validMatrix(logits))throw new TypeError("logits must be a non-empty finite [frames,classes] matrix");
 if(!Array.isArray(target)||!target.every(x=>Number.isInteger(x)&&x>=0&&x<logits[0].length))throw new TypeError("target must contain valid class indices");
 const T=logits.length,C=logits[0].length;
 if(!Number.isInteger(blankIndex)||blankIndex<0||blankIndex>=C)throw new RangeError("blankIndex is outside class range");
 if(target.includes(blankIndex))throw new Error("CTC target must not contain blank");
 const minFrames=target.length+target.slice(1).filter((x,i)=>x===target[i]).length;
 if(T<minFrames)throw new RangeError("insufficient frames for CTC target");
 const logp=logits.map(logSoftmaxRow);
 const ext=[blankIndex];for(const label of target)ext.push(label,blankIndex);
 const S=ext.length;
 const alpha=Array.from({length:T},()=>Array(S).fill(NEG_INF));
 alpha[0][0]=logp[0][blankIndex];
 if(S>1)alpha[0][1]=logp[0][ext[1]];
 for(let t=1;t<T;t++)for(let s=0;s<S;s++){
  const prev=[alpha[t-1][s]];
  if(s>0)prev.push(alpha[t-1][s-1]);
  if(s>1&&ext[s]!==blankIndex&&ext[s]!==ext[s-2])prev.push(alpha[t-1][s-2]);
  alpha[t][s]=logSum(prev)+logp[t][ext[s]];
 }
 const logLikelihood=S===1?alpha[T-1][0]:logAdd(alpha[T-1][S-1],alpha[T-1][S-2]);
 if(!Number.isFinite(logLikelihood))throw new Error("CTC target has zero alignment probability");
 const beta=Array.from({length:T},()=>Array(S).fill(NEG_INF));
 beta[T-1][S-1]=0;if(S>1)beta[T-1][S-2]=0;
 for(let t=T-2;t>=0;t--)for(let s=0;s<S;s++){
  const next=[logp[t+1][ext[s]]+beta[t+1][s]];
  if(s+1<S)next.push(logp[t+1][ext[s+1]]+beta[t+1][s+1]);
  if(s+2<S&&ext[s+2]!==blankIndex&&ext[s+2]!==ext[s])next.push(logp[t+1][ext[s+2]]+beta[t+1][s+2]);
  beta[t][s]=logSum(next);
 }
 const gradients=Array.from({length:T},(_,t)=>{
  const posterior=Array(C).fill(0);
  for(let s=0;s<S;s++){
   const p=Math.exp(alpha[t][s]+beta[t][s]-logLikelihood);
   if(Number.isFinite(p))posterior[ext[s]]+=p;
  }
  const probs=logp[t].map(Math.exp);
  return probs.map((p,c)=>p-posterior[c]);
 });
 return {loss:-logLikelihood,logLikelihood,gradients,frames:T,classes:C,target:[...target],blankIndex};
}
