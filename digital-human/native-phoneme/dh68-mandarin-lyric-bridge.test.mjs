import test from "node:test";
import assert from "node:assert/strict";
import { compileDh68MandarinLyrics,rankDh68LyricCandidates } from "./dh68-mandarin-lyric-bridge.mjs";
const inventory=["n","i","h","ao","w","o"];
const phoneMap={n:"n",i:"i",h:"h",ao:"ao",w:"w",o:"o",T3:"i",T4:"ao"};
function resolver(){
 const entries={你:{pinyin:"ni3",parsed:{ok:true,phonemes:["n","i"],tone:3}},好:{pinyin:"hao3",parsed:{ok:true,phonemes:["h","ao"],tone:3}},我:{pinyin:"wo3",parsed:{ok:true,phonemes:["w","o"],tone:3}}};
 return{resolve(char){const v=entries[char];return v?{status:"resolved",...v,source:{kind:"original_annotation",reference:"SYNTHETIC_TEST"}}:{status:"not_found",hanzi:char}}}
}
test("compiles supplied Hanzi into explicit DH65 phone IDs",()=>{const r=compileDh68MandarinLyrics({text:"你好。",resolver:resolver(),phoneMap,modelPhoneInventory:inventory});assert.equal(r.complete,true);assert.deepEqual(r.targetPhones,["n","i","h","ao"]);assert.equal(r.tokens[2].kind,"pause");assert.equal(r.modelInference,false)});
test("keeps unknown and ambiguous characters unresolved",()=>{const r=compileDh68MandarinLyrics({text:"你行",resolver:resolver(),phoneMap,modelPhoneInventory:inventory});assert.equal(r.complete,false);assert.equal(r.unresolved[0].status,"not_found");assert.equal(r.trainingTargetEligible,false)});
test("requires explicit phoneme mapping and optional tone mapping",()=>{assert.equal(compileDh68MandarinLyrics({text:"你",resolver:resolver(),phoneMap:{},modelPhoneInventory:inventory}).complete,false);const r=compileDh68MandarinLyrics({text:"你",resolver:resolver(),phoneMap,modelPhoneInventory:inventory,includeTone:true});assert.equal(r.complete,true);assert.deepEqual(r.targetPhones,["n","i","i"])});
test("ranks caller-supplied lyric candidates by phone edit distance",()=>{const r=rankDh68LyricCandidates({recognizedCandidates:[{phones:["n","i","h","ao"],acousticLogProbability:-2}],lyricCandidates:["我好","你好"],resolver:resolver(),phoneMap,modelPhoneInventory:inventory});assert.equal(r.rankedCandidates[0].candidate,"你好");assert.equal(r.automaticLyricRecognition,false);assert.equal(r.status,"CANDIDATE_REQUIRES_HUMAN_REVIEW")});
test("does not pretend arbitrary non-Hanzi text has a pronunciation",()=>{const r=compileDh68MandarinLyrics({text:"A你",resolver:resolver(),phoneMap,modelPhoneInventory:inventory});assert.equal(r.complete,false);assert.equal(r.unresolved[0].reason,"NON_HAN_CHARACTER_REQUIRES_EXPLICIT_TOKEN_MAPPING")});
