import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectImageBytes } from '../digital-human/image-inspector.mjs';

function png(width=640,height=480) {
  const b=Buffer.alloc(8+25+12+12);
  Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]).copy(b,0);
  b.writeUInt32BE(13,8); b.write('IHDR',12,'ascii');
  b.writeUInt32BE(width,16); b.writeUInt32BE(height,20);
  b[24]=8; b[25]=6; b[26]=0; b[27]=0; b[28]=0;
  b.writeUInt32BE(0,33); b.write('IDAT',37,'ascii');
  b.writeUInt32BE(0,45); b.write('IEND',49,'ascii');
  return b;
}
function jpeg(width=640,height=480) {
  const b=Buffer.alloc(2+2+2+8+2);
  b[0]=0xff;b[1]=0xd8;b[2]=0xff;b[3]=0xc0;b.writeUInt16BE(8,4);
  b[6]=8;b.writeUInt16BE(height,7);b.writeUInt16BE(width,9);
  b[11]=1;b[12]=0xff;b[13]=0xd9;
  return b;
}
function webp(width=640,height=480) {
  const b=Buffer.alloc(12+8+10);
  b.write('RIFF',0);b.writeUInt32LE(b.length-8,4);b.write('WEBP',8);
  b.write('VP8X',12);b.writeUInt32LE(10,16);
  const w=width-1,h=height-1;
  b[20]=0;b[21]=0;b[22]=0;b[23]=0;
  b[24]=w&255;b[25]=(w>>8)&255;b[26]=(w>>16)&255;
  b[27]=h&255;b[28]=(h>>8)&255;b[29]=(h>>16)&255;
  return b;
}

test('reads PNG signature and actual IHDR dimensions and hashes exact bytes',()=>{
 const bytes=png(); const out=inspectImageBytes(bytes,{declaredMimeType:'image/png'});
 assert.equal(out.format,'png');assert.equal(out.width,640);assert.equal(out.height,480);
 assert.equal(out.sha256.length,64);assert.equal(out.pixelDecodePerformed,false);
});
test('reads JPEG SOF dimensions',()=>{
 const out=inspectImageBytes(jpeg(),{declaredMimeType:'image/jpeg'});
 assert.equal(out.width,640);assert.equal(out.height,480);
});
test('reads WebP VP8X canvas dimensions',()=>{
 const out=inspectImageBytes(webp(),{declaredMimeType:'image/webp'});
 assert.equal(out.width,640);assert.equal(out.height,480);
});
test('rejects a MIME claim that conflicts with actual signature',()=>{
 assert.throws(()=>inspectImageBytes(png(),{declaredMimeType:'image/jpeg'}),/MIME/);
});
test('rejects unsupported signatures and truncated files',()=>{
 assert.throws(()=>inspectImageBytes(Buffer.from('not an image')));
 assert.throws(()=>inspectImageBytes(png().subarray(0,20)));
});
test('rejects oversized and too-small images',()=>{
 assert.throws(()=>inspectImageBytes(png(),{maxBytes:10}));
 assert.throws(()=>inspectImageBytes(png(100,100)));
});
test('rejects malformed PNG structure',()=>{
 const bad=png();bad.writeUInt32BE(12,8);
 assert.throws(()=>inspectImageBytes(bad));
});
test('rejects malformed JPEG and WebP headers',()=>{
 const badJ=jpeg();badJ[3]=0x00;assert.throws(()=>inspectImageBytes(badJ));
 const badW=webp();badW.writeUInt32LE(999,4);assert.throws(()=>inspectImageBytes(badW));
});
