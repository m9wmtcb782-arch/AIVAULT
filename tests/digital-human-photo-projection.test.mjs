import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPhotoProjection,validatePhotoProjection} from '../digital-human/photo-projection.mjs';
const hash='a'.repeat(64);
function mesh(){return {meshVersion:'aivault-procedural-human-mesh-v1',geometry:{vertexCount:3,positions:[-0.5,-0.5,0,0.5,-0.5,0,0,0.5,0],normals:[0,0,-1,0,0,-1,0,0,-1]}};}
function view(id,center=[0,0,-5]){return {cameraId:id,cameraCenter:center,projectionMatrix:[[100,0,0,50],[0,100,0,50],[0,0,1,5]],sourceWidth:100,sourceHeight:100,sourceImageSha256:hash};}
test('projects vertices and selects front-facing source view',()=>{const m=mesh(),r=buildPhotoProjection(m,[view('front'),view('back',[0,0,5])]);const v=validatePhotoProjection(r,3);assert.equal(v.projectedVertexCount,3);assert.deepEqual([...r.selectedView],[0,0,0]);assert.ok(r.uv.every(x=>x>=0&&x<=1));});
test('preserves candidate UVs from multiple calibrated views',()=>{const r=buildPhotoProjection(mesh(),[view('a'),view('b')]);assert.ok(r.candidates.every(c=>c.length>=1));assert.equal(r.sourceViews.length,2);});
test('marks vertices outside the image or facing away as unmapped',()=>{const m=mesh();m.geometry.normals=[0,0,1,0,0,1,0,0,1];const r=buildPhotoProjection(m,[view('a'),view('b')]);assert.deepEqual([...r.selectedView],[-1,-1,-1]);assert.deepEqual([...r.uv],[-1,-1,-1,-1,-1,-1]);});
test('rejects duplicate cameras, bad calibration and invalid mesh',()=>{assert.throws(()=>buildPhotoProjection(mesh(),[view('a'),view('a')]),/重複/);const v=view('b');v.sourceImageSha256='bad';assert.throws(()=>buildPhotoProjection(mesh(),[view('a'),v]),/SHA-256/);assert.throws(()=>buildPhotoProjection({},[view('a'),view('b')]),/DH-12/);});
