import test from 'node:test';
import assert from 'node:assert/strict';
import { triangulateHumanPoseViews } from '../digital-human/multiview-triangulation.mjs';

const names = [
  'nose','left_eye','right_eye','left_ear','right_ear','left_shoulder','right_shoulder',
  'left_elbow','right_elbow','left_wrist','right_wrist','left_hip','right_hip',
  'left_knee','right_knee','left_ankle','right_ankle',
];
function makePose(pixelX, pixelY, width=100, height=100) {
  return {
    contractVersion:'aivault-human-pose-v1',
    coordinateSpace:'normalized-image-xy',
    sourceWidth:width,sourceHeight:height,
    sourceImageSha256:'b'.repeat(64),
    keypoints:names.map(name=>({name,x:pixelX/width,y:pixelY/height,confidence:0.99})),
  };
}
function camera(tx=0) {
  return [
    [100,0,50,-100*tx],
    [0,100,50,0],
    [0,0,1,0],
  ];
}
test('triangulates a known 3D point from two calibrated views',()=>{
  const point={x:0,y:0,z:5};
  const first=makePose(50,50);
  const second=makePose(30,50);
  const result=triangulateHumanPoseViews([
    {cameraId:'left',projectionMatrix:camera(0),pose:first},
    {cameraId:'right',projectionMatrix:camera(1),pose:second},
  ],{maximumRmsReprojectionErrorPx:0.01});
  assert.equal(result.triangulatedJointCount,17);
  for(const joint of result.joints) {
    assert.equal(joint.status,'TRIANGULATED');
    assert.ok(Math.abs(joint.position.x-point.x)<1e-8);
    assert.ok(Math.abs(joint.position.y-point.y)<1e-8);
    assert.ok(Math.abs(joint.position.z-point.z)<1e-8);
  }
});
test('requires at least two views and unique camera IDs',()=>{
  assert.throws(()=>triangulateHumanPoseViews([{cameraId:'a',projectionMatrix:camera(),pose:makePose(50,50)}]),/至少需要兩個/);
  assert.throws(()=>triangulateHumanPoseViews([
    {cameraId:'a',projectionMatrix:camera(),pose:makePose(50,50)},
    {cameraId:'a',projectionMatrix:camera(1),pose:makePose(30,50)},
  ]),/唯一 cameraId/);
});
test('marks joints with insufficient confident observations instead of inventing depth',()=>{
  const low=makePose(50,50);
  low.keypoints=low.keypoints.map(p=>({...p,confidence:0.1}));
  const result=triangulateHumanPoseViews([
    {cameraId:'a',projectionMatrix:camera(),pose:makePose(50,50)},
    {cameraId:'b',projectionMatrix:camera(1),pose:low},
  ]);
  assert.equal(result.joints[0].status,'INSUFFICIENT_VIEWS');
  assert.equal(result.joints[0].position,null);
});
test('rejects malformed projection matrices and high reprojection error',()=>{
  assert.throws(()=>triangulateHumanPoseViews([
    {cameraId:'a',projectionMatrix:[[1,2],[3,4]],pose:makePose(50,50)},
    {cameraId:'b',projectionMatrix:camera(1),pose:makePose(30,50)},
  ]),/3×4/);
  const result=triangulateHumanPoseViews([
    {cameraId:'a',projectionMatrix:camera(),pose:makePose(50,50)},
    {cameraId:'b',projectionMatrix:camera(1),pose:makePose(30,50)},
    {cameraId:'c',projectionMatrix:camera(-1),pose:makePose(80,50)},
  ],{maximumRmsReprojectionErrorPx:0.1});
  assert.ok(result.joints.every(j=>j.status==='REPROJECTION_REJECTED' || j.status==='DEGENERATE_CAMERA_GEOMETRY'));
});
