import test from "node:test";
import assert from "node:assert/strict";
import { buildDH61MorphTargets, validateDH61MorphTargets, DH61_SCHEMA } from "./dh61-landmark-morph-target-builder.mjs";

const mesh = () => ({
  coordinateSpace:"test-local-units",
  positions:new Float32Array([
    0,0,0, 0.1,0,0, 0.2,0,0,
    0,0.1,0, 0.1,0.1,0, 0.2,0.1,0
  ])
});
const landmarks = { lowerLip:1, chin:4, upperLip:3 };
const definitions = [{
  name:"jawOpen",
  controls:[
    {landmark:"lowerLip",radius:0.18,delta:[0,-0.04,0]},
    {landmark:"chin",radius:0.2,delta:[0,-0.06,0]}
  ]
}];

test("builds position deltas from explicit landmark controls",()=>{
  const result=buildDH61MorphTargets(mesh(),landmarks,definitions);
  const valid=validateDH61MorphTargets(result,6);
  assert.equal(result.schema,DH61_SCHEMA);
  assert.equal(valid.targetNames[0],"jawOpen");
  assert.equal(result.targets[0].positionDeltas.length,18);
  assert.ok(result.targets[0].positionDeltas[4] < 0);
});

test("keeps vertices outside the explicit radius unchanged",()=>{
  const result=buildDH61MorphTargets(mesh(),{lowerLip:0},[
    {name:"smallMove",controls:[{landmark:"lowerLip",radius:0.05,delta:[0,0.02,0]}]}
  ]);
  const deltas=result.targets[0].positionDeltas;
  assert.equal(deltas[6],0);
  assert.equal(deltas[7],0);
  assert.equal(deltas[8],0);
});

test("caps combined displacement magnitude",()=>{
  const result=buildDH61MorphTargets(mesh(),{lowerLip:1,chin:4},[
    {name:"capped",controls:[
      {landmark:"lowerLip",radius:1,delta:[0,0.2,0]},
      {landmark:"chin",radius:1,delta:[0,0.2,0]}
    ]}
  ],{maxDisplacement:0.1});
  const d=result.targets[0].positionDeltas;
  for(let i=0;i<d.length;i+=3) assert.ok(Math.hypot(d[i],d[i+1],d[i+2])<=0.100001);
});

test("supports multiple independent targets",()=>{
  const result=buildDH61MorphTargets(mesh(),landmarks,[
    {name:"jawOpen",controls:[{landmark:"chin",radius:0.2,delta:[0,-0.04,0]}]},
    {name:"lipPurse",controls:[{landmark:"upperLip",radius:0.1,delta:[0,0,0.02]}]}
  ]);
  assert.equal(result.targetCount,2);
  assert.deepEqual(validateDH61MorphTargets(result,6).targetNames,["jawOpen","lipPurse"]);
});

test("rejects unknown landmarks and malformed vertex indices",()=>{
  assert.throws(()=>buildDH61MorphTargets(mesh(),{lowerLip:99},definitions),{code:"DH61_LANDMARK_INDEX_INVALID"});
  assert.throws(()=>buildDH61MorphTargets(mesh(),landmarks,[{
    name:"bad",controls:[{landmark:"missing",radius:0.1,delta:[0,0,0]}]
  }]),{code:"DH61_CONTROL_LANDMARK_UNKNOWN"});
});

test("rejects invalid mesh, radii, deltas and displacement caps",()=>{
  assert.throws(()=>buildDH61MorphTargets({positions:[0,1]},landmarks,definitions),{code:"DH61_MESH_POSITIONS_INVALID"});
  assert.throws(()=>buildDH61MorphTargets(mesh(),landmarks,[{
    name:"bad",controls:[{landmark:"chin",radius:0,delta:[0,0,0]}]
  }]),{code:"DH61_CONTROL_PARAMETERS_INVALID"});
  assert.throws(()=>buildDH61MorphTargets(mesh(),landmarks,definitions,{maxDisplacement:0}),{code:"DH61_MAX_DISPLACEMENT_INVALID"});
});

test("rejects duplicate target names and non-finite vertex positions",()=>{
  assert.throws(()=>buildDH61MorphTargets(mesh(),landmarks,[
    {name:"dup",controls:[{landmark:"chin",radius:0.1,delta:[0,0,0]}]},
    {name:"dup",controls:[{landmark:"chin",radius:0.1,delta:[0,0,0]}]}
  ]),{code:"DH61_TARGET_DEFINITION_INVALID"});
  const bad=mesh();bad.positions[0]=NaN;
  assert.throws(()=>buildDH61MorphTargets(bad,landmarks,definitions),{code:"DH61_LANDMARK_POSITION_INVALID"});
});

test("does not mutate mesh or caller definitions",()=>{
  const m=mesh(),d=structuredClone(definitions),before=JSON.stringify(d),positions=[...m.positions];
  buildDH61MorphTargets(m,landmarks,d);
  assert.equal(JSON.stringify(d),before);
  assert.deepEqual([...m.positions],positions);
});
