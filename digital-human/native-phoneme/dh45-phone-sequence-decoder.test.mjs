import test from "node:test";
import assert from "node:assert/strict";
import {decodeDH45PhoneSequence} from "./dh45-phone-sequence-decoder.mjs";

test("collapses contiguous identical phones into timestamped segments",()=>{
 const result=decodeDH45PhoneSequence([
  {timeMs:0,phone:"n",status:"resolved",score:.9},
  {timeMs:10,phone:"n",status:"resolved",score:.8},
  {timeMs:20,phone:"i3",status:"resolved",score:.85}
 ]);
 assert.equal(result.length,2);
 assert.deepEqual([result[0].phone,result[0].startMs,result[0].endMs],["n",0,20]);
 assert.ok(Math.abs(result[0].meanScore-.85)<1e-12);
});
test("preserves rejected frames as unresolved intervals",()=>{
 const result=decodeDH45PhoneSequence([
  {timeMs:0,phone:"n",status:"resolved",score:.9},
  {timeMs:10,phone:null,status:"low_confidence",score:.4},
  {timeMs:20,phone:"i3",status:"resolved",score:.8}
 ]);
 assert.equal(result[1].status,"unresolved");
 assert.equal(result[1].reason,"low_confidence");
});
test("does not silently merge gaps",()=>{
 const result=decodeDH45PhoneSequence([
  {timeMs:0,phone:"n",status:"resolved",score:.9},
  {timeMs:40,phone:"n",status:"resolved",score:.9}
 ]);
 assert.equal(result.length,2);
});
test("rejects out-of-order timestamps",()=>{
 assert.throws(()=>decodeDH45PhoneSequence([
  {timeMs:20,phone:"n",status:"resolved"},
  {timeMs:10,phone:"h",status:"resolved"}
 ]),/non-decreasing/);
});
test("rejects short phone runs rather than guessing a neighbor",()=>{
 const result=decodeDH45PhoneSequence([
  {timeMs:0,phone:"n",status:"resolved",score:.9}
 ],{frameDurationMs:10,minPhoneDurationMs:20});
 assert.equal(result[0].phone,null);
 assert.equal(result[0].reason,"short_segment");
});
