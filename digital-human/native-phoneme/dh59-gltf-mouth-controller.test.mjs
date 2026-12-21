import test from "node:test";
import assert from "node:assert/strict";
import {createDH59GltfMouthController,inspectDH59SceneMeshes} from "./dh59-gltf-mouth-controller.mjs";
class FakeAudio{
 constructor(){this.currentTime=0;this.duration=1;this.paused=true;this.ended=false;this.events=new Map();}
 addEventListener(n,f){if(!this.events.has(n))this.events.set(n,new Set());this.events.get(n).add(f);}
 removeEventListener(n,f){this.events.get(n)?.delete(f);}
 dispatch(n){for(const f of this.events.get(n)??[])f();}
 play(){this.paused=false;this.dispatch("play");return Promise.resolve();}
 pause(){this.paused=true;this.dispatch("pause");}
}
function fixture(){
 const head={name:"Head",morphTargetDictionary:{mouthOpen:0,mouthRound:1,mouthRest:2},morphTargetInfluences:[0,0,0],children:[]};
 const root={name:"Scene",children:[head]};
 const audio=new FakeAudio(),hash="a".repeat(64);
 const timeline={schema:"aivault.dh51.performance-timeline.v1",durationMs:1000,sourceAudioSha256:hash,
  tracks:[{trackId:"face.mouth.viseme",events:[
   {viseme:"OPEN",startMs:100,endMs:400,blendInMs:50,blendOutMs:50,status:"READY"},
   {viseme:"ROUND",startMs:400,endMs:700,blendInMs:50,blendOutMs:50,status:"READY"}
  ]}]};
 let id=0;const callbacks=new Map();
 const scheduler={request(fn){const n=++id;callbacks.set(n,fn);return n;},cancel(n){callbacks.delete(n);},
  step(){const e=callbacks.entries().next().value;if(!e)return false;callbacks.delete(e[0]);e[1]();return true;},
  get size(){return callbacks.size;}};
 return {gltf:{scene:root},head,audio,timeline,scheduler,visemeToMorphTarget:{OPEN:"mouthOpen",ROUND:"mouthRound"}};
}
test("discovers actual GLTF scene morph meshes and names",()=>{
 const f=fixture(),r=inspectDH59SceneMeshes(f.gltf);
 assert.equal(r.meshCount,1);assert.equal(r.meshes[0].name,"Head");
 assert.deepEqual(r.meshes[0].morphTargetNames,["mouthOpen","mouthRound","mouthRest"]);
});
test("connects explicit GLTF mesh names to audio-clock morph playback",()=>{
 const f=fixture(),frames=[];
 const x=createDH59GltfMouthController({...f,meshName:"Head",onFrame:v=>frames.push(v)});
 f.audio.currentTime=.2;f.audio.paused=false;f.audio.dispatch("play");
 assert.equal(f.head.morphTargetInfluences[0],1);
 f.audio.currentTime=.5;f.scheduler.step();
 assert.equal(f.head.morphTargetInfluences[0],0);assert.equal(f.head.morphTargetInfluences[1],1);
 assert.ok(frames.length>=2);assert.equal(x.status,"AUDIO_CLOCK_MORPH_CONTROLLER_CONNECTED");
 x.dispose();assert.deepEqual(f.head.morphTargetInfluences,[0,0,0]);
});
test("supports recursive scene traversal when traverse is absent",()=>{
 const f=fixture();assert.equal(inspectDH59SceneMeshes(f.gltf.scene).meshCount,1);
});
test("requires explicit, unique mesh selection",()=>{
 const f=fixture();
 assert.throws(()=>createDH59GltfMouthController({...f}),/EXPLICIT_MESH_SELECTOR_REQUIRED/);
 const duplicate={scene:{children:[f.head,{...f.head,children:[]}] }};
 assert.throws(()=>createDH59GltfMouthController({...f,gltf:duplicate,meshName:"Head"}),/SELECTED_MESH_AMBIGUOUS/);
 assert.throws(()=>createDH59GltfMouthController({...f,meshName:"Face"}),/SELECTED_MESH_NOT_FOUND/);
});
test("refuses READY visemes without explicit morph mappings",()=>{
 const f=fixture();assert.throws(()=>createDH59GltfMouthController({...f,meshName:"Head",visemeToMorphTarget:{OPEN:"mouthOpen"}}),/READY_VISEMES_UNMAPPED/);
});
test("refuses scenes without morph-capable meshes",()=>{
 const f=fixture();assert.throws(()=>inspectDH59SceneMeshes({scene:{children:[{name:"StaticHead"}]}}).status==="NO_MORPH_MESHES"?createDH59GltfMouthController({...f,gltf:{scene:{children:[{name:"StaticHead"}]}},meshName:"StaticHead"}):null,/NO_MORPH_MESHES/);
});

test("uses Three Object3D traverse without recursively collecting descendants twice",()=>{
 const f=fixture(),head=f.head;
 const root={name:"Scene",children:[head],traverse(fn){fn(this);fn(head)}};
 const report=inspectDH59SceneMeshes({scene:root});
 assert.equal(report.meshCount,1);
 assert.equal(report.meshes[0].name,"Head");
 const controller=createDH59GltfMouthController({...f,gltf:{scene:root},meshIndex:0});
 controller.dispose();
});
