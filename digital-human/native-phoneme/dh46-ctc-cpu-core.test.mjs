import test from "node:test";
import assert from "node:assert/strict";
import {ctcLossAndGradient} from "./dh46-ctc-cpu-core.mjs";

const close=(a,b,tol=1e-6)=>assert.ok(Math.abs(a-b)<tol,Math.abs(a-b)+" >= "+tol);
test("computes CTC likelihood for a one-phone two-frame sequence",()=>{
 const logits=[[0,0],[0,0]];
 const out=ctcLossAndGradient(logits,[1]);
 close(out.loss,-Math.log(.75));
 assert.equal(out.gradients.length,2);
 assert.ok(out.gradients.flat().every(Number.isFinite));
});
test("gradient matches finite differences for a small example",()=>{
 const x=[[.2,-.1,.3],[.1,.4,-.2],[.3,-.1,.2]];
 const out=ctcLossAndGradient(x,[1,2]);
 const eps=1e-5;
 for(let t=0;t<x.length;t++)for(let c=0;c<x[0].length;c++){
  const plus=x.map(r=>r.slice()),minus=x.map(r=>r.slice());
  plus[t][c]+=eps;minus[t][c]-=eps;
  const numeric=(ctcLossAndGradient(plus,[1,2]).loss-ctcLossAndGradient(minus,[1,2]).loss)/(2*eps);
  close(out.gradients[t][c],numeric,2e-5);
 }
});
test("requires an extra frame for repeated adjacent target labels",()=>{
 assert.throws(()=>ctcLossAndGradient([[0,1],[1,0]],[1,1]),/insufficient frames/);
 assert.doesNotThrow(()=>ctcLossAndGradient([[0,1],[1,0],[0,1]],[1,1]));
});
test("rejects blank in target and invalid class indices",()=>{
 assert.throws(()=>ctcLossAndGradient([[0,1],[1,0]],[0]),/must not contain blank/);
 assert.throws(()=>ctcLossAndGradient([[0,1],[1,0]],[2]),/valid class indices/);
});
test("rejects malformed and non-finite logits",()=>{
 assert.throws(()=>ctcLossAndGradient([[0,1],[1,NaN]],[1]),/finite/);
 assert.throws(()=>ctcLossAndGradient([],[]),/finite/);
});
