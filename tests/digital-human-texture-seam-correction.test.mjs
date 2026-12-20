import test from 'node:test';
import assert from 'node:assert/strict';
import {estimatePhotoColorGains,dilateTextureAtlasPadding,buildSeamCorrectedTextureAtlas,validateSeamCorrectedTextureAtlas} from '../digital-human/texture-seam-correction.mjs';
const h1='a'.repeat(64),h2='b'.repeat(64);
function fixture(){
 const mesh={meshVersion:'aivault-procedural-human-mesh-v1',geometry:{vertexCount:3,positions:[0,0,0,1,0,0,0,1,0],indices:[0,1,2]}};
 const fusion={fusionVersion:'aivault-photo-visibility-fusion-v1',meshVersion:mesh.meshVersion,sourceViews:[{cameraId:'front',sourceImageSha256:h1},{cameraId:'side',sourceImageSha256:h2}],blendWeights:Array.from({length:3},()=>[{cameraIndex:0,u:.5,v:.5,weight:.5},{cameraIndex:1,u:.5,v:.5,weight:.5}]),selectedView:[0,0,0]};
 const a=new Uint8Array(4*4*4),b=new Uint8Array(4*4*4);for(let i=0;i<16;i++){a.set([100,120,140,255],i*4);b.set([200,240,255,255],i*4);}
 return {mesh,fusion,views:[{cameraId:'front',sourceImageSha256:h1,width:4,height:4,rgba:a},{cameraId:'side',sourceImageSha256:h2,width:4,height:4,rgba:b}]};
}
test('estimates bounded per-camera gains from shared visible vertices',()=>{const f=fixture(),r=estimatePhotoColorGains(f.mesh,f.fusion,f.views,{minimumSharedSamples:3});assert.equal(r.adjustedCameraCount,2);assert.ok(r.gains[1][0]<1);assert.ok(r.gains[0][0]>1);});
test('dilates RGB into chart padding while preserving transparent alpha',()=>{const atlas={textureVersion:'aivault-photo-texture-atlas-v1',width:4,height:4,rgba:new Uint8Array(64),faceCharts:[{originX:0,originY:0,size:4}]};atlas.rgba.set([12,34,56,255],0);const out=dilateTextureAtlasPadding(atlas,{paddingPixels:1});assert.equal(out.padding.paddedTexels,3);assert.deepEqual([...out.rgba.slice(4,8)],[12,34,56,0]);assert.equal(out.paddingMask[1],1);});
test('builds balanced atlas and validates provenance/coverage metadata',()=>{const f=fixture(),a=buildSeamCorrectedTextureAtlas(f.mesh,f.fusion,f.views,{cellSize:8,minimumSharedSamples:3,paddingPixels:1});const v=validateSeamCorrectedTextureAtlas(a);assert.equal(v.valid,true);assert.ok(v.paddedTexels>0);});
test('rejects invalid padding bounds and mismatched source hash',()=>{const atlas={textureVersion:'aivault-photo-texture-atlas-v1',width:2,height:2,rgba:new Uint8Array(16),faceCharts:[{originX:0,originY:0,size:2}]};assert.throws(()=>dilateTextureAtlasPadding(atlas,{paddingPixels:99}),/限制/);const f=fixture();f.views[0].sourceImageSha256='c'.repeat(64);assert.throws(()=>estimatePhotoColorGains(f.mesh,f.fusion,f.views),/provenance/);});
