import test from "node:test";
import assert from "node:assert/strict";
import {createDH61ThreeMouthPreview} from "./dh61-three-mouth-preview.mjs";
class FakeAudio{
 constructor(){this.currentTime=0;this.duration=1;this.paused=true;this.ended=false;this.events=new Map();}
 addEventListener(n,f){if(!this.events.has(n))this.events.set(n,new Set());this.events.get(n).add(f);}
 removeEventListener(n,f){this.events.get(n)?.delete(f);}
 dispatch(n){for(const f of this.events.get(n)??[])f();}
 play(){this.paused=false;this.dispatch("play");return Promise.resolve();}
 pause(){this.paused=true;this.dispatch("pause");}
}
function fixture(){
 const head={name:"Head",morphTargetDictionary:{mouthOpen:0,mouthRound:1},morphTargetInfluences:[0,0],children:[]};
 const scene={children:[head]},gltf={scene},camera={},calls=[];
 const renderer={render:(s,c)=>{calls.push({scene:s,camera:c,weights:[...head.morphTargetInfluences]});}};
 const audio=new FakeAudio(),hash="b".repeat(64);
 const timeline={schema:"aivault.dh51.performance-timeline.v1",durationMs:1000,sourceAudioSha256:hash,
  tracks:[{trackId:"face.mouth.viseme",events:[
   {viseme:"OPEN",startMs:100,endMs:400,blendInMs:50,blendOutMs:50,status:"READY"},
   {viseme:"ROUND",startMs:400,endMs:700,blendInMs:50,blendOutMs:50,status:"READY"}
  ]}]};
 let id=0;const callbacks=new Map();
 const scheduler={request(fn){const n=++id;callbacks.set(n,fn);return n;},cancel(n){callbacks.delete(n);},
  step(){const entry=callbacks.entries().next().value;if(!entry)return false;callbacks.delete(entry[0]);entry[1]();return true;},
  get size(){return callbacks.size;}};
 return {head,scene,gltf,camera,calls,renderer,audio,timeline,scheduler,
  visemeToMorphTarget:{OPEN:"mouthOpen",ROUND:"mouthRound"}};
}
test("renders loaded GLTF scene on initial and audio-clock morph frames",async()=>{
 const f=fixture(),frames=[];
 const p=createDH61ThreeMouthPreview({...f,meshName:"Head",onFrame:x=>frames.push(x)});
 assert.ok(f.calls.length>=1);
 f.audio.currentTime=.2;await p.play();
 assert.equal(f.head.morphTargetInfluences[0],1);
 assert.ok(f.calls.length>=2);
 f.audio.currentTime=.5;f.scheduler.step();
 assert.equal(f.head.morphTargetInfluences[1],1);
 assert.deepEqual(f.calls.at(-1).weights,[0,1]);
 assert.equal(p.status,"THREE_RENDERER_AUDIO_MORPH_BRIDGE_CONNECTED");
 assert.ok(frames.length>=2);
 p.dispose();assert.deepEqual(f.head.morphTargetInfluences,[0,0]);
});
test("manual render and seek update the visible frame",()=>{
 const f=fixture(),p=createDH61ThreeMouthPreview({...f,meshName:"Head"});
 const before=p.renderCount;p.renderNow();assert.equal(p.renderCount,before+1);
 p.seek(.2);assert.equal(f.head.morphTargetInfluences[0],1);
 assert.deepEqual(f.calls.at(-1).weights,[1,0]);p.dispose();
});
test("rejects invalid renderer inputs but accepts GLTF nested in render scene",()=>{
 const f=fixture();
 assert.throws(()=>createDH61ThreeMouthPreview({...f,renderer:{},meshName:"Head"}),/RENDERER_REQUIRED/);
 assert.throws(()=>createDH61ThreeMouthPreview({...f,scene:{},meshName:"Head"}),/SCENE_REQUIRED/);
 assert.throws(()=>createDH61ThreeMouthPreview({...f,camera:null,meshName:"Head"}),/CAMERA_REQUIRED/);
 const nested={children:[f.gltf.scene]};
 const preview=createDH61ThreeMouthPreview({...f,scene:nested,meshName:"Head"});
 assert.ok(preview.renderCount>=1);preview.dispose();
 assert.throws(()=>createDH61ThreeMouthPreview({...f,scene:{children:[]},meshName:"Head"}),/GLTF_SCENE_NOT_IN_RENDER_SCENE/);
});
test("disposal blocks further preview controls",()=>{
 const f=fixture(),p=createDH61ThreeMouthPreview({...f,meshName:"Head"});
 p.dispose();assert.throws(()=>p.renderNow(),/PREVIEW_DISPOSED/);
 assert.equal(f.scheduler.size,0);
});
