import test from 'node:test';
import assert from 'node:assert/strict';
import { createHumanAnimationClip, sampleHumanAnimation } from '../digital-human/animation-core.mjs';
import { phonemesToVisemeTracks, validatePhonemeTimeline } from '../digital-human/phoneme-viseme.mjs';

test('maps ARPABET phones into DH-18 viseme tracks',()=>{
 const result=phonemesToVisemeTracks({durationSeconds:1,phonemes:[{start:0,end:.25,symbol:'M'},{start:.25,end:.5,symbol:'AA'},{start:.5,end:.8,symbol:'F'}]});
 assert.equal(result.version,'aivault-phoneme-viseme-v1');
 assert.deepEqual(result.visemeTracks.map(x=>x.channel),['PP','FF','aa']);
 assert.equal(result.phonemeCount,3);
});
test('maps Mandarin Pinyin initials and finals',()=>{
 const result=phonemesToVisemeTracks({durationSeconds:.8,phonemes:[{start:0,end:.2,symbol:'zh'},{start:.2,end:.4,symbol:'ang'},{start:.4,end:.6,symbol:'ü'}]});
 assert.deepEqual(result.visemeTracks.map(x=>x.channel),['CH','aa','U']);
});
test('supports custom phoneme map and rejects unknown symbols',()=>{
 const result=phonemesToVisemeTracks({durationSeconds:.5,phonemes:[{start:0,end:.4,symbol:'custom-phone'}]},{customMap:{'custom-phone':'E'}});
 assert.equal(result.visemeTracks[0].channel,'E');
 assert.throws(()=>phonemesToVisemeTracks({durationSeconds:.5,phonemes:[{start:0,end:.4,symbol:'unknown'}]}),/未支援的音素/);
});
test('validates time ranges and provenance hash',()=>{
 assert.throws(()=>phonemesToVisemeTracks({durationSeconds:1,phonemes:[{start:.5,end:.4,symbol:'AA'}]}),/時間區間無效/);
 assert.throws(()=>phonemesToVisemeTracks({durationSeconds:1,sourceAudioSha256:'bad',phonemes:[]}),/SHA-256/);
 assert.equal(validatePhonemeTimeline({durationSeconds:1,phonemes:[]}).valid,true);
});
test('viseme tracks are directly consumable by DH-18 animation sampler',()=>{
 const result=phonemesToVisemeTracks({durationSeconds:1,phonemes:[{start:.1,end:.6,symbol:'AA'}]});
 const clip=createHumanAnimationClip({version:'aivault-human-animation-v1',durationSeconds:1,visemeTracks:result.visemeTracks});
 const sample=sampleHumanAnimation(clip,.3);
 assert.ok(sample.visemeWeights.aa>0);
 assert.equal(sample.visemeWeights.PP,0);
});
test('caps smoothing parameters and phoneme count',()=>{
 assert.throws(()=>phonemesToVisemeTracks({durationSeconds:1,phonemes:[]},{attackSeconds:.5}),/超出安全範圍/);
 assert.throws(()=>phonemesToVisemeTracks({durationSeconds:1,phonemes:[{start:0,end:2,symbol:'AA'}]}),/時間區間無效/);
});
