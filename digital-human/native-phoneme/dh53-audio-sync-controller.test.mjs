import test from "node:test";
import assert from "node:assert/strict";
import {createDH53AudioSyncController} from "./dh53-audio-sync-controller.mjs";
class FakeAudio{
 constructor(){this.currentTime=0;this.duration=1;this.paused=true;this.ended=false;this.events=new Map();}
 addEventListener(n,f){if(!this.events.has(n))this.events.set(n,new Set());this.events.get(n).add(f);}
 removeEventListener(n,f){this.events.get(n)?.delete(f);}
 dispatch(n){for(const f of this.events.get(n)??[])f();}
 play(){this.paused=false;this.dispatch("play");return Promise.resolve();}
 pause(){this.paused=true;this.dispatch("pause");}
}
function fixture(){
 const audio=new FakeAudio(),mesh={morphTargetDictionary:{open:0,round:1},morphTargetInfluences:[0,0]};
 const hash="a".repeat(64);
 const timeline={schema:"aivault.dh51.performance-timeline.v1",durationMs:1000,sourceAudioSha256:hash,
  tracks:[{trackId:"face.mouth.viseme",events:[
   {viseme:"OPEN",startMs:100,endMs:400,blendInMs:50,blendOutMs:50,status:"READY"},
   {viseme:"ROUND",startMs:400,endMs:700,blendInMs:50,blendOutMs:50,status:"READY"}
  ]}]};
 const binding={schema:"aivault.dh52.morph-binding.v1",morphTargetCount:2,sourceAudioSha256:hash,
  mapping:{OPEN:{name:"open",index:0},ROUND:{name:"round",index:1}}};
 let next=1;const callbacks=new Map();
 const scheduler={request(fn){const id=next++;callbacks.set(id,fn);return id;},
  cancel(id){callbacks.delete(id);},
  step(){const entry=callbacks.entries().next().value;if(!entry)return false;
   const [id,fn]=entry;callbacks.delete(id);fn();return true;},
  get size(){return callbacks.size;}};
 return {audio,mesh,timeline,binding,scheduler};
}
test("samples the mouth pose from audio currentTime on playback frames",()=>{
 const f=fixture(),c=createDH53AudioSyncController(f);
 f.audio.currentTime=.2;f.audio.paused=false;f.audio.dispatch("play");
 assert.equal(f.mesh.morphTargetInfluences[0],1);
 f.audio.currentTime=.5;f.scheduler.step();
 assert.equal(f.mesh.morphTargetInfluences[0],0);
 assert.equal(f.mesh.morphTargetInfluences[1],1);
 c.dispose();
});
test("pause cancels frame loop and preserves the pose at paused audio time",()=>{
 const f=fixture(),c=createDH53AudioSyncController(f);
 f.audio.currentTime=.2;f.audio.paused=false;f.audio.dispatch("play");
 f.audio.currentTime=.3;f.audio.pause();
 assert.equal(c.state,"PAUSED");assert.equal(f.scheduler.size,0);
 assert.equal(f.mesh.morphTargetInfluences[0],1);c.dispose();
});
test("seek immediately resamples and playback resumes from sought time",()=>{
 const f=fixture(),c=createDH53AudioSyncController(f);
 f.audio.paused=false;f.audio.dispatch("play");
 c.seek(.55);
 assert.equal(f.audio.currentTime,.55);
 assert.equal(f.mesh.morphTargetInfluences[1],1);
 assert.equal(c.lastTimeMs,550);c.dispose();
});
test("ended event clears active morph weights at the audio end",()=>{
 const f=fixture(),c=createDH53AudioSyncController(f);
 f.audio.currentTime=.2;f.audio.paused=false;f.audio.dispatch("play");
 f.audio.currentTime=1;f.audio.ended=true;f.audio.paused=true;f.audio.dispatch("ended");
 assert.equal(c.state,"ENDED");assert.deepEqual(f.mesh.morphTargetInfluences,[0,0]);
 assert.equal(f.scheduler.size,0);c.dispose();
});
test("manual sync supports paused scrubbing and clamps to audio duration",()=>{
 const f=fixture(),c=createDH53AudioSyncController(f);
 c.seek(.2);assert.equal(f.mesh.morphTargetInfluences[0],1);
 assert.equal(c.seek(5),1);assert.deepEqual(f.mesh.morphTargetInfluences,[0,0]);
 assert.throws(()=>c.seek(-1),/SEEK_TIME_INVALID/);c.dispose();
});
test("play delegates to audio element and starts a single animation loop",async()=>{
 const f=fixture(),c=createDH53AudioSyncController(f);
 await c.play();assert.equal(c.state,"PLAYING");assert.equal(f.scheduler.size,1);
 c.dispose();
});
test("dispose removes event listeners, clears weights and blocks later controls",()=>{
 const f=fixture(),c=createDH53AudioSyncController(f);
 f.mesh.morphTargetInfluences[0]=1;c.dispose();
 assert.deepEqual(f.mesh.morphTargetInfluences,[0,0]);
 assert.equal([...f.audio.events.values()].reduce((n,s)=>n+s.size,0),0);
 assert.throws(()=>c.seek(.1),/CONTROLLER_DISPOSED/);
});
test("requires an injected scheduler and valid audio clock",()=>{
 const f=fixture();
 assert.throws(()=>createDH53AudioSyncController({...f,scheduler:null}),/FRAME_SCHEDULER_REQUIRED/);
 assert.throws(()=>createDH53AudioSyncController({...f,audio:{}}),/AUDIO_ELEMENT_REQUIRED/);
});
