import test from "node:test";
import assert from "node:assert/strict";
import { createDH56MorphTargetController } from "./dh56-morph-target-runtime.mjs";

function makeMesh() {
  return {
    morphTargetDictionary: { jawOpen: 0, mouthWide: 1, blinkLeft: 2 },
    morphTargetInfluences: [0, 0, 0]
  };
}
const profiles = {
  open: { jawOpen: 0.8, mouthWide: 0.1 },
  wide: { jawOpen: 0.15, mouthWide: 0.9 }
};
const timeline = {
  frameRate: 30,
  durationMs: 250,
  frameCount: 3,
  frames: [
    { frameIndex: 0, timeMs: 0, viseme: "open" },
    { frameIndex: 1, timeMs: 100, viseme: "wide" },
    { frameIndex: 2, timeMs: 200, viseme: null }
  ]
};

test("applies caller-supplied viseme profile to real morph target indices", () => {
  const mesh = makeMesh();
  const controller = createDH56MorphTargetController({ mesh, visemeProfiles: profiles, smoothingMs: 0 });
  controller.setTimeline(timeline);
  const state = controller.updateAt(0);
  assert.equal(state.viseme, "open");
  assert.equal(mesh.morphTargetInfluences[0], 0.8);
  assert.equal(mesh.morphTargetInfluences[1], 0.1);
  assert.equal(mesh.morphTargetInfluences[2], 0);
});

test("applies shared morph names across multiple GLTF meshes with different indices", () => {
  const head = {
    morphTargetDictionary: { jawOpen: 0, mouthWide: 1 },
    morphTargetInfluences: [0.05, 0.02]
  };
  const teeth = {
    morphTargetDictionary: { mouthWide: 0, jawOpen: 1 },
    morphTargetInfluences: [0.03, 0.04]
  };
  const controller = createDH56MorphTargetController({
    meshes: [head, teeth], visemeProfiles: profiles, smoothingMs: 0
  });
  const setup = controller.setTimeline(timeline);
  assert.equal(setup.meshCount, 2);
  const result = controller.updateAt(0);
  assert.equal(result.meshCount, 2);
  assert.equal(head.morphTargetInfluences[0], 0.8);
  assert.equal(head.morphTargetInfluences[1], 0.1);
  assert.equal(teeth.morphTargetInfluences[1], 0.8);
  assert.equal(teeth.morphTargetInfluences[0], 0.1);
});

test("uses each mesh's own neutral weight when interpolating omitted profile channels", () => {
  const head = {
    morphTargetDictionary: { jawOpen: 0 },
    morphTargetInfluences: [0.2]
  };
  const teeth = {
    morphTargetDictionary: { jawOpen: 0 },
    morphTargetInfluences: [0.4]
  };
  const controller = createDH56MorphTargetController({
    meshes: [head, teeth],
    visemeProfiles: { open: { jawOpen: 0.8 }, wide: { jawOpen: 0.6 } },
    smoothingMs: 0
  });
  controller.setTimeline({
    frameRate: 30, durationMs: 200, frameCount: 2,
    frames: [
      { frameIndex: 0, timeMs: 0, viseme: "open" },
      { frameIndex: 1, timeMs: 100, viseme: null }
    ]
  });
  controller.updateAt(50);
  assert.ok(Math.abs(head.morphTargetInfluences[0] - 0.5) < 1e-12);
  assert.ok(Math.abs(teeth.morphTargetInfluences[0] - 0.6) < 1e-12);
});

test("rejects duplicate mesh references and aliased target names per mesh", () => {
  const mesh = makeMesh();
  assert.throws(() => createDH56MorphTargetController({
    meshes: [mesh, mesh], visemeProfiles: profiles
  }), /DUPLICATE_MESH/);
  mesh.morphTargetDictionary.aliasJaw = 0;
  assert.throws(() => createDH56MorphTargetController({
    mesh, visemeProfiles: { open: { jawOpen: 0.5, aliasJaw: 0.4 } }
  }), /MORPH_TARGET_INDEX_COLLISION/);
});

test("interpolates between adjacent viseme frames without changing unrelated targets", () => {
  const mesh = makeMesh();
  mesh.morphTargetInfluences[2] = 0.42;
  const controller = createDH56MorphTargetController({ mesh, visemeProfiles: profiles, smoothingMs: 0 });
  controller.setTimeline(timeline);
  controller.updateAt(50);
  assert.ok(Math.abs(mesh.morphTargetInfluences[0] - 0.475) < 1e-12);
  assert.ok(Math.abs(mesh.morphTargetInfluences[1] - 0.5) < 1e-12);
  assert.equal(mesh.morphTargetInfluences[2], 0.42);
});

test("returns controlled targets to captured neutral weights on null viseme", () => {
  const mesh = makeMesh();
  const controller = createDH56MorphTargetController({ mesh, visemeProfiles: profiles, smoothingMs: 0 });
  controller.setTimeline(timeline);
  controller.updateAt(0);
  controller.updateAt(200);
  assert.equal(mesh.morphTargetInfluences[0], 0);
  assert.equal(mesh.morphTargetInfluences[1], 0);
});

test("uses audio element currentTime as the synchronization clock", () => {
  const mesh = makeMesh();
  const controller = createDH56MorphTargetController({ mesh, visemeProfiles: profiles, smoothingMs: 0 });
  controller.setTimeline(timeline);
  const result = controller.updateFromAudio({ currentTime: 0.1 });
  assert.equal(result.timeMs, 100);
  assert.equal(result.viseme, "wide");
});

test("supports exponential smoothing for frame-to-frame movement", () => {
  const mesh = makeMesh();
  const controller = createDH56MorphTargetController({ mesh, visemeProfiles: profiles, smoothingMs: 35 });
  controller.setTimeline(timeline);
  controller.updateAt(0, 16);
  assert.ok(mesh.morphTargetInfluences[0] > 0 && mesh.morphTargetInfluences[0] < 0.8);
});

test("rejects missing morph target names and invalid weights", () => {
  assert.throws(() => createDH56MorphTargetController({
    mesh: makeMesh(), visemeProfiles: { open: { noSuchTarget: 0.5 } }
  }), /MORPH_TARGET_NOT_FOUND/);
  assert.throws(() => createDH56MorphTargetController({
    mesh: makeMesh(), visemeProfiles: { open: { jawOpen: 1.5 } }
  }), /MORPH_WEIGHT_INVALID/);
});

test("rejects invalid timelines and clock values", () => {
  const controller = createDH56MorphTargetController({ mesh: makeMesh(), visemeProfiles: profiles });
  assert.throws(() => controller.setTimeline({ durationMs: 100, frameRate: 30, frames: [{ timeMs: 20, viseme: "open" }, { timeMs: 10, viseme: "wide" }] }), /FRAME_ORDER_INVALID/);
  controller.setTimeline(timeline);
  assert.throws(() => controller.updateAt(-1), /CLOCK_INVALID/);
  assert.throws(() => controller.updateFromAudio({}), /AUDIO_CLOCK_REQUIRED/);
});

test("reset restores only the morph targets owned by this controller", () => {
  const mesh = makeMesh();
  mesh.morphTargetInfluences[2] = 0.33;
  const controller = createDH56MorphTargetController({ mesh, visemeProfiles: profiles, smoothingMs: 0 });
  controller.setTimeline(timeline);
  controller.updateAt(0);
  controller.reset();
  assert.equal(mesh.morphTargetInfluences[0], 0);
  assert.equal(mesh.morphTargetInfluences[1], 0);
  assert.equal(mesh.morphTargetInfluences[2], 0.33);
});

test("rejects duplicate timestamps, missing viseme profiles and malformed frame counts",()=>{
  const mesh=makeMesh();
  const controller=createDH56MorphTargetController({mesh,visemeProfiles:profiles,smoothingMs:0});
  assert.throws(()=>controller.setTimeline({durationMs:200,frameRate:30,frames:[
    {timeMs:0,viseme:"open"},{timeMs:0,viseme:"wide"}
  ]}),/FRAME_ORDER_INVALID/);
  assert.throws(()=>controller.setTimeline({durationMs:200,frameRate:30,frameCount:3,frames:[
    {timeMs:0,viseme:"open"},{timeMs:100,viseme:"wide"}
  ]}),/FRAME_COUNT_MISMATCH/);
  assert.throws(()=>controller.setTimeline({durationMs:200,frameRate:30,frames:[
    {timeMs:0,viseme:"unknown"}
  ]}),/VISEME_PROFILE_NOT_FOUND/);
});
test("interpolates missing profile channels from captured neutral weights",()=>{
  const mesh=makeMesh();mesh.morphTargetInfluences[0]=0.2;mesh.morphTargetInfluences[1]=0.3;
  const controller=createDH56MorphTargetController({mesh,visemeProfiles:{
    open:{jawOpen:0.8},wide:{mouthWide:0.9}
  },smoothingMs:0});
  controller.setTimeline(timeline);
  controller.updateAt(50);
  assert.ok(Math.abs(mesh.morphTargetInfluences[0]-0.5)<1e-12);
  assert.ok(Math.abs(mesh.morphTargetInfluences[1]-0.6)<1e-12);
});
test("returns to neutral after timeline end and allows replay after reset",()=>{
  const mesh=makeMesh();
  const controller=createDH56MorphTargetController({mesh,visemeProfiles:profiles,smoothingMs:0});
  controller.setTimeline({...timeline,durationMs:250});
  controller.updateAt(0);
  const ended=controller.updateAt(250);
  assert.equal(ended.viseme,null);
  assert.equal(mesh.morphTargetInfluences[0],0);
  controller.reset();
  assert.equal(controller.getState().active,true);
  assert.equal(controller.updateAt(0).viseme,"open");
});
test("clearTimeline deactivates controller and restores neutral weights",()=>{
  const mesh=makeMesh();
  const controller=createDH56MorphTargetController({mesh,visemeProfiles:profiles,smoothingMs:0});
  controller.setTimeline(timeline);controller.updateAt(0);
  const result=controller.clearTimeline();
  assert.equal(result.active,false);
  assert.equal(mesh.morphTargetInfluences[0],0);
  assert.throws(()=>controller.updateAt(0),/TIMELINE_NOT_SET/);
});
test("rejects duplicate dictionary indices and invalid neutral weights",()=>{
  const mesh=makeMesh();mesh.morphTargetDictionary.aliasJaw=0;
  assert.throws(()=>createDH56MorphTargetController({mesh,visemeProfiles:{
    open:{jawOpen:0.5,aliasJaw:0.4}
  }}),/MORPH_TARGET_INDEX_COLLISION/);
  const bad=makeMesh();bad.morphTargetInfluences[0]=NaN;
  assert.throws(()=>createDH56MorphTargetController({mesh:bad,visemeProfiles:profiles}),/BASE_MORPH_WEIGHT_INVALID/);
});
test("rejects invalid reset options and non-normalized profile counts",()=>{
  const controller=createDH56MorphTargetController({mesh:makeMesh(),visemeProfiles:profiles});
  controller.setTimeline(timeline);
  assert.throws(()=>controller.reset({deltaMs:-1}),/RESET_OPTIONS_INVALID/);
  const many=Object.fromEntries(Array.from({length:513},(_,i)=>["v"+i,{jawOpen:0.1}]));
  assert.throws(()=>createDH56MorphTargetController({mesh:makeMesh(),visemeProfiles:many}),/VISEME_PROFILE_LIMIT/);
});
