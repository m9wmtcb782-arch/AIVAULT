import test from 'node:test';
import assert from 'node:assert/strict';
import { adaptMoveNetKeypoints, MOVENET_SINGLEPOSE_LIGHTNING } from '../digital-human/pose-contract.mjs';
import { buildHumanRigFromPose, validateHumanRig } from '../digital-human/rig-core.mjs';

function makePose() {
  const raw = new Float32Array(51);
  const points = [
    [0.2,0.5],[0.18,0.47],[0.18,0.53],[0.2,0.44],[0.2,0.56],
    [0.35,0.4],[0.35,0.6],[0.5,0.35],[0.5,0.65],[0.65,0.3],[0.65,0.7],
    [0.6,0.44],[0.6,0.56],[0.78,0.44],[0.78,0.56],[0.95,0.42],[0.95,0.58],
  ];
  points.forEach(([y,x],i)=>{raw[i*3]=y;raw[i*3+1]=x;raw[i*3+2]=0.95;});
  return adaptMoveNetKeypoints(raw,{
    sourceWidth:1000,sourceHeight:1000,
    sourceImageSha256:'a'.repeat(64),
    modelArtifactSha256:MOVENET_SINGLEPOSE_LIGHTNING.artifactSha256,
  });
}

test('builds a 17-joint, 18-bone normalized 2.5D rig',()=>{
  const rig=buildHumanRigFromPose(makePose());
  assert.equal(rig.joints.length,17);
  assert.equal(rig.bones.length,18);
  assert.equal(rig.root.reference,'midpoint-of-hips');
  assert.equal(rig.depthStatus,'UNOBSERVED_SINGLE_VIEW');
  assert.equal(rig.joints[0].position.z,null);
  assert.equal(validateHumanRig(rig).valid,true);
});

test('uses hip width when shoulder width collapses',()=>{
  const pose=makePose();
  const points=pose.keypoints.map(p=>({...p}));
  points[5].x=points[6].x;
  const rig=buildHumanRig({...pose,keypoints:points});
  assert.equal(rig.scaleReference,'hip-width');
});

test('rejects wrong pose contract and malformed coordinates',()=>{
  assert.throws(()=>buildHumanRig({}),/姿態契約/);
  const pose=makePose();
  const points=pose.keypoints.map(p=>({...p}));
  points[0].x=2;
  assert.throws(()=>buildHumanRig({...pose,keypoints:points}),/資料不合法/);
});

test('does not fabricate depth or metric bone lengths',()=>{
  const rig=buildHumanRigFromPose(makePose());
  assert.ok(rig.joints.every(j=>j.position.z===null));
  assert.equal(rig.constraints.metricBoneLengths,'UNKNOWN');
  assert.ok(rig.bones.every(b=>b.depth==='UNOBSERVED'));
});
