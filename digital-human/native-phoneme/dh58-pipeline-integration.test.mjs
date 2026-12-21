import test from "node:test";
import assert from "node:assert/strict";
import {createDH56FaceControlTimeline} from "./dh56-coarticulated-face-controls.mjs";
import {createDH57GltfMorphTimeline} from "./dh57-gltf-morph-target-adapter.mjs";
import {createDH58MorphPlayer} from "./dh58-audio-clock-morph-applier.mjs";

test("DH55-shaped input flows through DH56-DH58 into scene morph weights",()=>{
 const hash="f".repeat(64);
 const dh55={sourceAudioSha256:hash,durationMs:1000,frameRate:30,
  phonemes:[
   {status:"resolved",viseme:"A",startMs:0,endMs:500,meanScore:1},
   {status:"resolved",viseme:"I",startMs:500,endMs:1000,meanScore:1}
  ],
  frames:Array.from({length:30},(_,i)=>({frameIndex:i,timeMs:i*1000/30,pitchEventType:null,medianF0Hz:null}))};
 const dh56=createDH56FaceControlTimeline({timeline:dh55,
  visemeDefinitions:{A:{jawOpen:1,mouthWide:.2},I:{jawOpen:.2,mouthWide:1}},transitionMs:100});
 const dh57=createDH57GltfMorphTimeline({faceControlTimeline:dh56,
  modelManifest:{nodes:[{nodeId:"face",morphTargets:[
   {index:0,name:"JawOpen",defaultWeight:0,minWeight:0,maxWeight:1},
   {index:1,name:"MouthWide",defaultWeight:0,minWeight:0,maxWeight:1}]}]},
  channelBindings:[
   {channel:"jawOpen",nodeId:"face",targetIndex:0,zeroWeight:0,oneWeight:1},
   {channel:"mouthWide",nodeId:"face",targetIndex:1,zeroWeight:0,oneWeight:1}]});
 const scene={face:{morphTargetInfluences:[0,0]}};
 const applied=applyDH58MorphFrame({timeline:dh57,audioTimeMs:600,resolveNode:id=>scene[id]});
 assert.equal(applied.sourceAudioSha256,hash);
 assert.equal(applied.appliedNodeCount,1);
 assert.ok(scene.face.morphTargetInfluences[1]>scene.face.morphTargetInfluences[0]);
 assert.ok(scene.face.morphTargetInfluences.every(x=>x>=0&&x<=1));
});
