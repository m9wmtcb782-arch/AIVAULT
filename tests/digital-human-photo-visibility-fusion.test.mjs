import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPhotoVisibilityFusion,validatePhotoVisibilityFusion} from '../digital-human/photo-visibility-fusion.mjs';
const hash='b'.repeat(64);
function camera(id){return {cameraId:id,cameraCenter:[0,0,-5],projectionMatrix:[[100,0,0,50],[0,100,0,50],[0,0,1,5]],sourceWidth:100,sourceHeight:100,sourceImageSha256:hash,quality:1};}
function fixture(occluder=false){
 const positions=[-0.5,-0.5,0,0.5,-0.5,0,0,0.5,0],normals=[0,0,-1,0,0,-1,0,0,-1],indices=[0,1,2];
 if(occluder){positions.push(-1,-1,-1,1,-1,-1,0,1,-1);normals.push(0,0,-1,0,0,-1,0,0,-1);indices.push(3,4,5);}
 const mesh={meshVersion:'aivault-procedural-human-mesh-v1',geometry:{positions,normals,indices,vertexCount:positions.length/3}};
 const views=[camera('front'),{...camera('side'),cameraId:'side',cameraCenter:[-5,0,-5]}];
 const candidates=positions.length/3;
 const mapping={projectionVersion:'aivault-photo-projection-v1',meshVersion:mesh.meshVersion,sourceViews:views.map(v=>({cameraId:v.cameraId,sourceWidth:100,sourceHeight:100,sourceImageSha256:hash})),candidates:Array.from({length:candidates},(_,i)=>i<3?views.map((v,c)=>({cameraIndex:c,cameraId:v.cameraId,u:.5,v:.5,facing:1,sourceImageSha256:hash})):[])};
 return {mesh,views,mapping};
}
test('computes visible multi-view weights normalized to one',()=>{const f=fixture(),r=buildPhotoVisibilityFusion(f.mesh,f.mapping,f.views);const v=validatePhotoVisibilityFusion(r,3);assert.equal(v.visibleVertexCount,3);for(const w of r.blendWeights)assert.ok(Math.abs(w.reduce((s,x)=>s+x.weight,0)-1)<1e-5);});
test('rejects a view whose ray is blocked by a nearer triangle',()=>{const f=fixture(true);const r=buildPhotoVisibilityFusion(f.mesh,f.mapping,f.views);assert.equal(r.vertexVisibility[0].visibleViewCount,0);assert.equal(r.selectedView[0],-1);});
test('preserves an unmapped vertex without fabricating a source',()=>{const f=fixture();f.mapping.candidates[1]=[];const r=buildPhotoVisibilityFusion(f.mesh,f.mapping,f.views);assert.equal(r.selectedView[1],-1);assert.equal(r.blendWeights[1].length,0);});
test('rejects mismatched photo provenance and malformed mesh indices',()=>{const f=fixture();f.views[0].sourceImageSha256='bad';assert.throws(()=>buildPhotoVisibilityFusion(f.mesh,f.mapping,f.views),/SHA-256/);const x=fixture();x.mesh.geometry.indices[0]=99;assert.throws(()=>buildPhotoVisibilityFusion(x.mesh,x.mapping,x.views),/Mesh/);});
