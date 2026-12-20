import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPhotoTextureAtlas,validatePhotoTextureAtlas} from '../digital-human/photo-texture-atlas.mjs';
const h1='a'.repeat(64),h2='b'.repeat(64);
function fixture({empty=false}={}){
 const mesh={meshVersion:'aivault-procedural-human-mesh-v1',geometry:{vertexCount:3,positions:[0,0,0,1,0,0,0,1,0],indices:[0,1,2]}};
 const fusion={fusionVersion:'aivault-photo-visibility-fusion-v1',meshVersion:mesh.meshVersion,sourceViews:[{cameraId:'front',sourceImageSha256:h1},{cameraId:'side',sourceImageSha256:h2}],blendWeights:Array.from({length:3},()=>empty?[]:[{cameraIndex:0,u:.5,v:.5,weight:.5},{cameraIndex:1,u:.5,v:.5,weight:.5}]),selectedView:Array(3).fill(empty?-1:0)};
 const red=new Uint8Array(4*4*4),blue=new Uint8Array(4*4*4);
 for(let i=0;i<16;i++){red.set([255,0,0,255],i*4);blue.set([0,0,255,255],i*4);}
 const sourceViews=[{cameraId:'front',sourceImageSha256:h1,width:4,height:4,rgba:red},{cameraId:'side',sourceImageSha256:h2,width:4,height:4,rgba:blue}];
 return {mesh,fusion,sourceViews};
}
test('rasterizes triangle charts and blends two source photos',()=>{const f=fixture(),a=buildPhotoTextureAtlas(f.mesh,f.fusion,f.sourceViews,{cellSize:8});const result=validatePhotoTextureAtlas(a,1);assert.equal(result.valid,true);assert.ok(a.coverage.coveredTexels>0);const i=a.rgba.findIndex((x,idx)=>idx%4===0&&x>0);assert.ok(i>=0);assert.ok(a.rgba[i+2]>0);});
test('leaves unsupported regions transparent instead of inventing pixels',()=>{const f=fixture({empty:true}),a=buildPhotoTextureAtlas(f.mesh,f.fusion,f.sourceViews,{cellSize:8});assert.equal(a.coverage.coveredTexels,0);assert.equal(a.coverage.unfilledTexels,36);});
test('rejects a source image with mismatched provenance or incomplete RGBA',()=>{const f=fixture();f.sourceViews[0].sourceImageSha256='c'.repeat(64);assert.throws(()=>buildPhotoTextureAtlas(f.mesh,f.fusion,f.sourceViews),/SHA-256/);const x=fixture();x.sourceViews[0].rgba=new Uint8Array(2);assert.throws(()=>buildPhotoTextureAtlas(x.mesh,x.fusion,x.sourceViews),/RGBA/);});
test('enforces atlas resource limits',()=>{const f=fixture();assert.throws(()=>buildPhotoTextureAtlas(f.mesh,f.fusion,f.sourceViews,{maxAtlasPixels:10}),/上限/);});
