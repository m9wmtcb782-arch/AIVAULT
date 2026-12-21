import test from "node:test";
import assert from "node:assert/strict";
import { computeDh65CtcLossAndGradient, decodeDh65CtcGreedy } from "./dh65-ctc-core.mjs";
test("computes finite CTC loss and normalized posterior occupancy", () => {
  const logits = [[3,0,0],[0,3,0],[3,0,0],[0,0,3]];
  const r = computeDh65CtcLossAndGradient({ logits, labels:[1,2], blankId:0 });
  assert.equal(r.method,"DH65_CTC_FORWARD_BACKWARD");
  assert.ok(Number.isFinite(r.loss) && r.loss >= 0);
  assert.equal(r.gradients.length,4);
  assert.ok(r.gradients.every(row => row.length===3 && row.every(Number.isFinite)));
  assert.ok(r.posteriorMassError < 1e-8);
});
test("requires an intervening blank for repeated labels", () => {
  assert.throws(() => computeDh65CtcLossAndGradient({logits:[[0,5],[0,5]],labels:[1,1],blankId:0}),/CTC_INSUFFICIENT_FRAMES/);
  const r=computeDh65CtcLossAndGradient({logits:[[0,5],[5,0],[0,5]],labels:[1,1],blankId:0});
  assert.ok(Number.isFinite(r.loss));
});
test("rejects impossible sequence and malformed logits", () => {
  assert.throws(() => computeDh65CtcLossAndGradient({logits:[[0,1],[1,0]],labels:[1,1],blankId:0}),/CTC_INSUFFICIENT_FRAMES/);
  assert.throws(() => computeDh65CtcLossAndGradient({logits:[[0,NaN]],labels:[1],blankId:0}),/CTC_LOGIT_ROW_INVALID/);
});
test("greedy decoder merges repeats and removes blank", () => {
  const r=decodeDh65CtcGreedy({logits:[[0,5,0],[0,4,0],[0,0,5],[5,0,0],[5,0,0]],phoneInventory:["a","m"],blankId:2});
  assert.deepEqual(r.tokenIds,[1,0]); assert.deepEqual(r.phones,["m","a"]);
});
test("gradient agrees with finite differences for a logit coordinate", () => {
  const logits=[[.4,1.1,-.2],[.8,-.1,.3],[.2,.5,.1]], labels=[1];
  const base=computeDh65CtcLossAndGradient({logits,labels,blankId:0}), e=1e-5;
  const plus=logits.map(r=>r.slice()), minus=logits.map(r=>r.slice());
  plus[1][2]+=e; minus[1][2]-=e;
  const a=computeDh65CtcLossAndGradient({logits:plus,labels,blankId:0}).loss;
  const b=computeDh65CtcLossAndGradient({logits:minus,labels,blankId:0}).loss;
  assert.ok(Math.abs((a-b)/(2*e)-base.gradients[1][2])<1e-5);
});
test("enforces frame and dynamic-programming budgets", () => {
  const logits=Array.from({length:20},()=>[0,1]);
  assert.throws(()=>computeDh65CtcLossAndGradient({logits,labels:[1],blankId:0,maxFrames:10}),/CTC_LOGITS_INVALID/);
  assert.throws(()=>computeDh65CtcLossAndGradient({logits,labels:[1,1,1],blankId:0,maxDynamicSteps:1}),/CTC_COMPUTE_BUDGET_EXCEEDED/);
});
