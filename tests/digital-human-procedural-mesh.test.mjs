import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProceduralHumanMesh, validateProceduralHumanMesh } from '../digital-human/procedural-mesh.mjs';
import { MOVENET_KEYPOINT_NAMES, HUMAN_SKELETON_EDGES } from '../digital-human/pose-contract.mjs';
function fixture(){
 const p={nose:[0,1.7,0],left_eye:[-.04,1.73,0],right_eye:[.04,1.73,0],left_ear:[-.1,1.7,0],right_ear:[.1,1.7,0],left_shoulder:[-.25,1.4,0],right_shoulder:[.25,1.4,0],left_elbow:[-.42,1.05,0],right_elbow:[.42,1.05,0],left_wrist:[-.5,.7,0],right_wrist:[.5,.7,0],left_hip:[-.14,.85,0],right_hip:[.14,.85,0],left_knee:[-.15,.45,0],right_knee:[.15,.45,0],left_ankle:[-.16,.05,0],right_ankle:[.16,.05,0]};
 return {reconstructionVersion:'aivault-multiview-3d-v1',coordinateSpace:'CALIBRATED_CAMERA_WORLD_UNITS',depthStatus:'CALIBRATED_MULTI_VIEW_DEPTH',joints:MOVENET_KEYPOINT_NAMES.map(name=>({name,position:Object.fromEntries(['x','y','z'].map((k,i)=>[k,p[name][i]])),status:'TRIANGULATED'})),bones:HUMAN_SKELETON_EDGES.map(([a,b])=>({from:MOVENET_KEYPOINT_NAMES[a],to:MOVENET_KEYPOINT_NAMES[b],status:'3D_LENGTH_AVAILABLE'}))};
}
test('creates indexed mesh and normalized four-slot skin weights',()=>{const m=buildProceduralHumanMesh(fixture()),v=validateProceduralHumanMesh(m);assert.ok(v.vertexCount>0);assert.ok(v.triangleCount>0);for(let i=0;i<v.vertexCount;i++)assert.ok(Math.abs(m.geometry.skinWeights.slice(i*4,i*4+4).reduce((a,b)=>a+b,0)-1)<1e-5);});
test('adds explicitly parameterized head geometry',()=>{const m=buildProceduralHumanMesh(fixture(),{head:{center:{x:0,y:1.78,z:0},radii:[.11,.14,.12]}});assert.equal(m.provenance.head,'USER_SUPPLIED_CENTER_AND_RADII');assert.ok(m.parts.some(p=>p.name==='head'));});
test('rejects uncalibrated 2.5D inputs',()=>assert.throws(()=>buildProceduralHumanMesh({reconstructionVersion:'aivault-multiview-3d-v1',depthStatus:'UNOBSERVED_SINGLE_VIEW',joints:[]}),/校正/));
test('rejects invalid radii and non-finite joint coordinates',()=>{assert.throws(()=>buildProceduralHumanMesh(fixture(),{radii:{torsoTop:[0,-1]}}),/正數半徑/);const x=fixture();x.joints[0].position.z=NaN;assert.throws(()=>buildProceduralHumanMesh(x),/座標無效/);});
