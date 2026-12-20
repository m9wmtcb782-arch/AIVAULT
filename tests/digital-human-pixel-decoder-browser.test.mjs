import test from 'node:test'; import assert from 'node:assert/strict';
import { decodeImagePixels } from '../digital-human/pixel-decoder-browser.mjs';
function makeBlob({type='image/png',size=12,header=[0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]}={}) {
 const bytes=Uint8Array.from(header);
 return {type,size,async arrayBuffer(){return new ArrayBuffer(size);},slice(){return {async arrayBuffer(){return bytes.buffer;}};}};
}
function mockRuntime(width,height,rgba,{onClose=()=>{}}={}) {
 const bitmap={width,height,close:onClose};
 const canvasFactory=(w,h)=>({width:w,height:h,getContext(){return {drawImage(){},getImageData(){return {data:Uint8ClampedArray.from(rgba)};}};}});
 return {createBitmap:async()=>bitmap,canvasFactory};
}
test('decodes and summarizes RGBA pixels without returning raw pixels',async()=>{
 const runtime=mockRuntime(2,2,[255,0,0,255,0,255,0,255,0,0,255,0,0,0,0,0]);
 const result=await decodeImagePixels(makeBlob(),runtime);
 assert.equal(result.decodeStatus,'PIXELS_DECODED_AND_INSPECTED'); assert.equal(result.width,2); assert.equal(result.height,2);
 assert.equal(result.pixelCount,4); assert.equal(result.nonTransparentPixels,2); assert.equal(result.opaquePixels,2);
 assert.deepEqual(result.meanRgb,{red:127.5,green:127.5,blue:0}); assert.equal(result.rawPixelsReturned,false); assert.equal(result.persisted,false);
});
test('closes native bitmap after successful pixel inspection',async()=>{
 let closed=false; const runtime=mockRuntime(1,1,[1,2,3,255],{onClose:()=>{closed=true;}});
 await decodeImagePixels(makeBlob(),runtime); assert.equal(closed,true);
});
test('rejects unsupported MIME, mismatched signatures, and oversized input before decode',async()=>{
 const runtime=mockRuntime(1,1,[0,0,0,0]);
 await assert.rejects(()=>decodeImagePixels(makeBlob({type:'image/gif'}),runtime),/只接受/);
 await assert.rejects(()=>decodeImagePixels(makeBlob({type:'image/jpeg'}),runtime),/簽章不一致/);
 await assert.rejects(()=>decodeImagePixels(makeBlob({type:'image/png',header:[1,2,3]}),runtime),/實際檔案簽章/);
 await assert.rejects(()=>decodeImagePixels(makeBlob({size:100}),{...runtime,maxBytes:10}),/大小/);
});
test('rejects pixel bombs and closes bitmap',async()=>{
 let closed=false; const runtime=mockRuntime(100,100,[0,0,0,0],{onClose:()=>{closed=true;}});
 await assert.rejects(()=>decodeImagePixels(makeBlob(),{...runtime,maxPixels:100}),/像素數/); assert.equal(closed,true);
});
test('rejects malformed RGBA buffer',async()=>{
 const runtime=mockRuntime(2,2,[0,0,0,255]); await assert.rejects(()=>decodeImagePixels(makeBlob(),runtime),/RGBA/);
});
test('honors abort signal before starting native decode',async()=>{
 const controller=new AbortController();controller.abort();let called=false;
 await assert.rejects(()=>decodeImagePixels(makeBlob(),{createBitmap:async()=>{called=true;},canvasFactory:()=>({}),signal:controller.signal}),{name:'AbortError'});
 assert.equal(called,false);
});
test('reports missing browser decoder as unsupported runtime',async()=>{
 await assert.rejects(()=>decodeImagePixels(makeBlob(),{createBitmap:undefined}),/不支援 createImageBitmap/);
});
