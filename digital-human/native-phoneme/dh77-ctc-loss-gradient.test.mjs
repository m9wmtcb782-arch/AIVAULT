import test from "node:test";
import assert from "node:assert/strict";
import { ctcLossAndGradient } from "./dh77-ctc-loss-gradient.mjs";
test("computes finite loss and logits gradients for repeated-free target",()=>{
 const r=ctcLossAndGradient({logits:[[2,1],[1,2],[2,1]],target:[1],blankIndex:0});
 assert(Number.isFinite(r.loss));
 assert.equal(r.gradients.length,3);
 for(const row of r.gradients) {
  assert(row.every(Number.isFinite));
  assert(Math.abs(row.reduce((a,b)=>a+b,0))<1e-8);
 }
});
test("supports empty target as all-blank path",()=>{
 const r=ctcLossAndGradient({logits:[[2,0],[3,0]],target:[],blankIndex:0});
 assert(r.loss>=0);
});
test("requires extra frame for adjacent repeated target labels",()=>{
 assert.throws(()=>ctcLossAndGradient({logits:[[1,0],[1,0]],target:[1,1],blankIndex:0}),/CTC_INPUT_TOO_SHORT/);
});
test("rejects target containing blank",()=>{
 assert.throws(()=>ctcLossAndGradient({logits:[[1,0]],target:[0],blankIndex:0}),/CTC_TARGET_LABEL_INVALID/);
});
test("rejects invalid logits",()=>{
 assert.throws(()=>ctcLossAndGradient({logits:[[1,NaN]],target:[],blankIndex:0}),/CTC_LOGIT_ROW_INVALID/);
});
test("rejects compute budget overflow",()=>{
 const logits=Array.from({length:1000},()=>[0,0,0,0]);
 assert.throws(()=>ctcLossAndGradient({logits,target:new Array(1000).fill(1),blankIndex:0}),/CTC_COMPUTE_BUDGET_EXCEEDED|CTC_INPUT_TOO_SHORT/);
});

test("logit gradients match central finite differences",()=>{
 const logits=[[0.3,-0.2],[0.1,0.5],[-0.4,0.2]], target=[1], blankIndex=0;
 const r=ctcLossAndGradient({logits,target,blankIndex,reduction:"sum"});
 const eps=1e-5;
 for(let t=0;t<logits.length;t++) for(let c=0;c<2;c++) {
  const plus=logits.map(row=>row.slice()), minus=logits.map(row=>row.slice());
  plus[t][c]+=eps; minus[t][c]-=eps;
  const lp=ctcLossAndGradient({logits:plus,target,blankIndex,reduction:"sum"}).loss;
  const lm=ctcLossAndGradient({logits:minus,target,blankIndex,reduction:"sum"}).loss;
  const numeric=(lp-lm)/(2*eps);
  assert(Math.abs(numeric-r.gradients[t][c])<1e-6);
 }
});
