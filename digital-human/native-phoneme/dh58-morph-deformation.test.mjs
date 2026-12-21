import test from "node:test";
import assert from "node:assert/strict";
import {applyDH58MorphWeights} from "./dh58-morph-deformation.mjs";
const base=()=>new Float32Array([0,0,0,1,1,1]);
const target=(targetIndex,values)=>({targetIndex,semantic:"POSITION",values:new Float32Array(values)});
test("zero weights preserve base positions",()=>{
 const r=applyDH58MorphWeights({basePositions:base(),morphTargets:[target(0,[1,0,0,1,0,0])],weights:{0:0}});
 assert.deepEqual([...r.positions],[0,0,0,1,1,1]);assert.equal(r.appliedTargets.length,0);
});
test("applies a single weighted morph delta",()=>{
 const r=applyDH58MorphWeights({basePositions:base(),morphTargets:[target(2,[1,0,0,0,2,0])],weights:{2:.5}});
 assert.deepEqual([...r.positions],[.5,0,0,1,2,1]);assert.deepEqual(r.appliedTargets,[{targetIndex:2,weight:.5}]);
});
test("combines multiple morph targets additively",()=>{
 const r=applyDH58MorphWeights({basePositions:base(),morphTargets:[target(0,[1,0,0,0,0,0]),target(1,[0,1,0,0,0,1])],weights:{0:.5,1:.25}});
 assert.deepEqual([...r.positions],[.5,.25,0,1,1,1.25]);
});
test("does not mutate source arrays and is independent of target ordering",()=>{
 const a=target(0,[1,0,0,0,0,0]),b=target(1,[0,1,0,0,0,0]),weights={0:.3,1:.7},baseA=base(),baseB=base();
 const x=applyDH58MorphWeights({basePositions:baseA,morphTargets:[a,b],weights});
 const y=applyDH58MorphWeights({basePositions:baseB,morphTargets:[b,a],weights});
 assert.deepEqual([...x.positions],[...y.positions]);assert.deepEqual([...baseA],[0,0,0,1,1,1]);
});
test("rejects unknown target weights and duplicate target IDs",()=>{
 assert.throws(()=>applyDH58MorphWeights({basePositions:base(),morphTargets:[target(0,[0,0,0,0,0,0])],weights:{3:.2}}),/UNKNOWN_TARGET_WEIGHT/);
 assert.throws(()=>applyDH58MorphWeights({basePositions:base(),morphTargets:[target(0,[0,0,0,0,0,0]),target(0,[0,0,0,0,0,0])]}),/TARGET_INDEX_INVALID/);
});
test("rejects invalid vector dimensions, non-finite values and mismatched vertices",()=>{
 assert.throws(()=>applyDH58MorphWeights({basePositions:new Float32Array([0,1]),morphTargets:[]}),/VEC3_LENGTH_INVALID/);
 assert.throws(()=>applyDH58MorphWeights({basePositions:base(),morphTargets:[target(0,[0,0,0])]}),/VERTEX_COUNT_MISMATCH/);
 assert.throws(()=>applyDH58MorphWeights({basePositions:new Float32Array([0,0,NaN]),morphTargets:[]}),/NON_FINITE/);
});
test("enforces bounded finite weights",()=>{
 const args={basePositions:base(),morphTargets:[target(0,[1,0,0,0,0,0])]};
 assert.throws(()=>applyDH58MorphWeights({...args,weights:{0:1.2}}),/WEIGHT_OUT_OF_RANGE/);
 assert.throws(()=>applyDH58MorphWeights({...args,weights:{0:NaN}}),/WEIGHT_OUT_OF_RANGE/);
});
test("rejects invalid semantic and excessive component budget",()=>{
 assert.throws(()=>applyDH58MorphWeights({basePositions:base(),morphTargets:[{...target(0,[0,0,0,0,0,0]),semantic:"NORMAL"}]}),/POSITION_TARGET_REQUIRED/);
 assert.throws(()=>applyDH58MorphWeights({basePositions:base(),morphTargets:[]},{maxComponents:3}),/COMPONENT_LIMIT/);
});
