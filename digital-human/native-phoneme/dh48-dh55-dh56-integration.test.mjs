import test from "node:test";
import assert from "node:assert/strict";
import {applyDH55ManualAlignmentReview} from "./dh55-manual-alignment-review.mjs";
import {buildDH56ReviewedVisemeTimeline} from "./dh56-reviewed-viseme-integration.mjs";
import {buildDH48VisemeTimeline} from "./dh48-native-viseme-bridge.mjs";

test("DH-55 reviewed boundaries drive the real DH-48 Mandarin viseme bridge",()=>{
 const hash="c".repeat(64);
 const source={schema:"aivault.dh47.forced-alignment.v1",modelVersion:"dh47-fixture",
  sourceAudioSha256:hash,segments:[
   {phone:"b",char:"爸",pinyin:"ba",tone:4,startMs:0,endMs:90,frameCount:9,meanScore:0.8},
   {phone:"a",char:"爸",pinyin:"ba",tone:4,startMs:90,endMs:210,frameCount:12,meanScore:0.9}
  ]};
 const reviewed=applyDH55ManualAlignmentReview(source,{
  sourceAudioSha256:hash,reviewBatchId:"real-dh48-integration",
  corrections:[{segmentIndex:0,startMs:10,endMs:80,reason:"boundary checked against source waveform",decision:"ACCEPT"}]
 });
 const result=buildDH56ReviewedVisemeTimeline(reviewed,buildDH48VisemeTimeline);
 assert.equal(result.visemeTimeline.schema,"aivault.dh48.native-viseme-timeline.v1");
 assert.deepEqual(result.visemeTimeline.phones.map(x=>x.viseme),["PP","aa"]);
 assert.equal(result.visemeTimeline.phones[0].startSeconds,0.01);
 assert.equal(result.visemeTimeline.phones[0].endSeconds,0.08);
 assert.equal(result.visemeTimeline.sourceAudioSha256,hash);
 assert.equal(result.visemeTimeline.sourceModelVersion,"dh47-fixture");
});
