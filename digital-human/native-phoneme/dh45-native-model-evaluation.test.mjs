import test from "node:test";
import assert from "node:assert/strict";
import { trainDH44 } from "./dh44-native-pronunciation-model.mjs";
import { evaluateDH45 } from "./dh45-native-model-evaluation.mjs";

const training=[{text:"音樂快樂",pronunciations:["yin1","yue4","kuai4","le4"],sourceSampleId:"training-001"}];
function model(){return trainDH44(training,{epochs:24})}

test("reports held-out character and exact-sentence metrics",()=>{
  const result=evaluateDH45(model(),[
    {text:"音樂",pronunciations:["yin1","yue4"],sourceSampleId:"heldout-001"},
    {text:"快樂",pronunciations:["kuai4","le4"],sourceSampleId:"heldout-002"}
  ]);
  assert.equal(result.totalCharacters,4);
  assert.equal(result.characterAccuracy,1);
  assert.equal(result.exactSentenceAccuracy,1);
  assert.equal(result.leakageCheck,"PASSED_DISJOINT_SAMPLE_IDS");
});
test("rejects evaluation samples used during training",()=>{
  assert.throws(()=>evaluateDH45(model(),[
    {text:"音樂",pronunciations:["yin1","yue4"],sourceSampleId:"training-001"}
  ]),/evaluation leakage/);
});
test("counts unseen characters as unresolved errors",()=>{
  const result=evaluateDH45(model(),[
    {text:"音樂世",pronunciations:["yin1","yue4","shi4"],sourceSampleId:"heldout-003"}
  ]);
  assert.equal(result.totalCharacters,3);
  assert.equal(result.correctCharacters,2);
  assert.equal(result.unresolvedCharacters,1);
  assert.equal(result.characterAccuracy,2/3);
  assert.equal(result.exactSentenceAccuracy,0);
});
test("requires explicit unique held-out sample identifiers",()=>{
  assert.throws(()=>evaluateDH45(model(),[
    {text:"音樂",pronunciations:["yin1","yue4"]}
  ]),/requires sourceSampleId/);
  assert.throws(()=>evaluateDH45(model(),[
    {text:"音樂",pronunciations:["yin1","yue4"],sourceSampleId:"heldout-001"},
    {text:"快樂",pronunciations:["kuai4","le4"],sourceSampleId:"heldout-001"}
  ]),/duplicate held-out sample/);
});
