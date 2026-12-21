/**
 * DH-77 numerically stable CPU CTC loss and logits gradient.
 * Implements forward-backward over the blank-interleaved target sequence.
 * This is a loss primitive, not a complete acoustic-model trainer.
 */
const finite = Number.isFinite;
const NEG = -Infinity;
function assert(ok, code) { if (!ok) throw new TypeError(code); }
function logAdd(a,b) {
  if (a===NEG) return b;
  if (b===NEG) return a;
  const m=Math.max(a,b);
  return m+Math.log(Math.exp(a-m)+Math.exp(b-m));
}
function logSoftmax(row) {
  const m=Math.max(...row);
  const z=m+Math.log(row.reduce((s,x)=>s+Math.exp(x-m),0));
  return row.map(x=>x-z);
}
export function ctcLossAndGradient({logits, target, blankIndex, reduction="mean"}={}) {
  assert(Array.isArray(logits) && logits.length>0 && logits.length<=4000,"CTC_LOGITS_INVALID");
  assert(Array.isArray(target) && target.length<=1000,"CTC_TARGET_INVALID");
  assert(Number.isInteger(blankIndex) && blankIndex>=0,"CTC_BLANK_INVALID");
  const classes=logits[0]?.length;
  assert(Number.isInteger(classes) && classes>=2 && blankIndex<classes,"CTC_CLASS_COUNT_INVALID");
  assert(logits.every(row=>Array.isArray(row)&&row.length===classes&&row.every(finite)),
    "CTC_LOGIT_ROW_INVALID");
  assert(target.every(x=>Number.isInteger(x)&&x>=0&&x<classes&&x!==blankIndex),
    "CTC_TARGET_LABEL_INVALID");
  assert(["none","sum","mean"].includes(reduction),"CTC_REDUCTION_INVALID");
  const T=logits.length, L=target.length;
  assert(T>=L+(target.slice(1).filter((x,i)=>x===target[i]).length),
    "CTC_INPUT_TOO_SHORT");
  const S=L*2+1;
  assert(T*S*classes<=30_000_000,"CTC_COMPUTE_BUDGET_EXCEEDED");
  const ext=new Array(S).fill(blankIndex);
  for(let i=0;i<L;i++) ext[2*i+1]=target[i];
  const lp=logits.map(logSoftmax);
  const alpha=Array.from({length:T},()=>new Array(S).fill(NEG));
  alpha[0][0]=lp[0][blankIndex];
  if(S>1) alpha[0][1]=lp[0][ext[1]];
  for(let t=1;t<T;t++) for(let s=0;s<S;s++) {
    let v=alpha[t-1][s];
    if(s>0) v=logAdd(v,alpha[t-1][s-1]);
    if(s>1 && ext[s]!==blankIndex && ext[s]!==ext[s-2])
      v=logAdd(v,alpha[t-1][s-2]);
    alpha[t][s]=v+lp[t][ext[s]];
  }
  const logZ=L===0?alpha[T-1][0]:
    logAdd(alpha[T-1][S-1],alpha[T-1][S-2]);
  assert(finite(logZ),"CTC_NO_VALID_PATH");
  const beta=Array.from({length:T},()=>new Array(S).fill(NEG));
  beta[T-1][S-1]=0;
  if(S>1) beta[T-1][S-2]=0;
  for(let t=T-2;t>=0;t--) for(let s=0;s<S;s++) {
    let v=beta[t+1][s]+lp[t+1][ext[s]];
    if(s+1<S) v=logAdd(v,beta[t+1][s+1]+lp[t+1][ext[s+1]]);
    if(s+2<S && ext[s+2]!==blankIndex && ext[s+2]!==ext[s])
      v=logAdd(v,beta[t+1][s+2]+lp[t+1][ext[s+2]]);
    beta[t][s]=v;
  }
  const probabilities=lp.map(row=>row.map(Math.exp));
  const gradients=Array.from({length:T},(_,t)=>{
    const posterior=new Array(classes).fill(0);
    for(let s=0;s<S;s++) {
      const p=Math.exp(alpha[t][s]+beta[t][s]-logZ);
      posterior[ext[s]]+=p;
    }
    return probabilities[t].map((p,c)=>p-posterior[c]);
  });
  const loss=-logZ;
  const scale=reduction==="sum"?1:reduction==="mean"?1/Math.max(1,L):1;
  return Object.freeze({
    schemaVersion:"1.0.0",
    method:"DH77_CTC_FORWARD_BACKWARD",
    loss:loss*scale,
    logLikelihood:logZ,
    gradients:gradients.map(row=>row.map(x=>x*scale)),
    inputFrames:T,
    targetLength:L,
    classCount:classes,
    blankIndex,
    reduction,
    gradientDomain:"LOGITS",
    finiteDifferenceVerified:false
  });
}
