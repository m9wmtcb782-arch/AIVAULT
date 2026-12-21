import test from "node:test";
import assert from "node:assert/strict";
import {mapDh69LyricTiming} from "./dh69-lyric-timing-mapper.mjs";
const hash="a".repeat(64);
const compiled={method:"DH68_DH38_LEXICON_TO_DH65_PHONE_SEQUENCE",complete:true,tokens:[
 {kind:"resolved_hanzi",source:"你",characterIndex:0,phones:["n","i"]},
 {kind:"pause",source:"，"},
 {kind:"resolved_hanzi",source:"好",characterIndex:1,phones:["h","ao"]}
]};
const alignment={method:"DH63_MONOTONIC_DURATION_CONSTRAINED_SINGING_ALIGNMENT",alignmentStatus:"candidate_requires_human_review",sourceAudioSha256:hash,durationMs:400,phonemes:[
 {symbol:"n",syllableId:"char-0",startMs:0,endMs:80,durationMs:80,meanFramePosterior:.8},
 {symbol:"i",syllableId:"char-0",startMs:80,endMs:180,durationMs:100,meanFramePosterior:.9},
 {symbol:"h",syllableId:"char-1",startMs:180,endMs:260,durationMs:80,meanFramePosterior:.7},
 {symbol:"ao",syllableId:"char-1",startMs:260,endMs:400,durationMs:140,meanFramePosterior:.8}
]};
test("maps DH63 phone segments into per-character lyric timestamps",()=>{const r=mapDh69LyricTiming({compiledLyrics:compiled,alignment,sourceAudioSha256:hash});assert.equal(r.characters.length,2);assert.deepEqual([r.characters[0].startMs,r.characters[0].endMs],[0,180]);assert.deepEqual([r.characters[1].startMs,r.characters[1].endMs],[180,400]);assert.equal(r.punctuation[0].timingStatus,"NOT_ALIGNED_BY_DH63")});
test("rejects mismatched source audio hashes",()=>{assert.throws(()=>mapDh69LyricTiming({compiledLyrics:compiled,alignment,sourceAudioSha256:"b".repeat(64)}),/SOURCE_AUDIO_HASH_MISMATCH/)});
test("rejects phoneme sequence mismatch",()=>{const bad={...alignment,phonemes:alignment.phonemes.map((x,i)=>i===0?{...x,symbol:"x"}:x)};assert.throws(()=>mapDh69LyricTiming({compiledLyrics:compiled,alignment:bad,sourceAudioSha256:hash}),/LYRIC_ALIGNMENT_PHONE_SEQUENCE_MISMATCH/)});
test("reports recognized phone sequence mismatch without pretending confidence",()=>{const r=mapDh69LyricTiming({compiledLyrics:compiled,alignment,sourceAudioSha256:hash,recognizedPhoneCandidates:[{phones:["n","i","h","x"]}]});assert.equal(r.recognizedPhoneComparisons[0].editDistance,1);assert.equal(r.status,"CANDIDATE_REQUIRES_HUMAN_REVIEW")});
test("requires complete reviewed DH68 compilation and valid timing",()=>{assert.throws(()=>mapDh69LyricTiming({compiledLyrics:{...compiled,complete:false},alignment,sourceAudioSha256:hash}),/DH68_COMPLETE_COMPILED_LYRICS_REQUIRED/);const bad={...alignment,phonemes:alignment.phonemes.map((x,i)=>i===0?{...x,endMs:0}:x)};assert.throws(()=>mapDh69LyricTiming({compiledLyrics:compiled,alignment:bad,sourceAudioSha256:hash}),/DH63_SEGMENT_TIME_INVALID/)});
