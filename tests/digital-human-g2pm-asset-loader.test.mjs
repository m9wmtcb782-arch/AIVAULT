import test from 'node:test';
import assert from 'node:assert/strict';
import { loadG2pmConvertedAssets } from '../digital-human/g2pm-asset-loader.mjs';
const rev='170526efad0a3ef9b55a9ad4579f73218f9be06c';
const sourceFiles={
 'char2idx.pkl':{gitBlobSha1:'6a13d290353ebcec0950ecd6c5c2d7579177f0d1',bytes:85262,sha256:'a'.repeat(64)},
 'class2idx.pkl':{gitBlobSha1:'336e8a419d8d86e9df33d8780834ecb0818d15de',bytes:14000,sha256:'b'.repeat(64)},
 'digest_cedict.pkl':{gitBlobSha1:'7a5e07fd35f556ab037335d3fd6c32555f66f1d8',bytes:379072,sha256:'c'.repeat(64)},
 'np_ckpt.pkl':{gitBlobSha1:'ea8198781ee8c6dc589720fcd7048729a41def43',bytes:1607180,sha256:'d'.repeat(64)}
};
const t=(shape,data)=>({shape,data});
function fixture(){
 const H=1,E=1,D=1,C=2,V=5;
 const weights={
 'embedding.weight':t([V,E],[0,0,0,0,0]),
 'lstm.weight_ih_l0':t([4,E],[0,0,0,0]),'lstm.weight_hh_l0':t([4,H],[0,0,0,0]),
 'lstm.bias_ih_l0':t([4],[0,0,0,0]),'lstm.bias_hh_l0':t([4],[0,0,0,0]),
 'lstm.weight_ih_l0_reverse':t([4,E],[0,0,0,0]),'lstm.weight_hh_l0_reverse':t([4,H],[0,0,0,0]),
 'lstm.bias_ih_l0_reverse':t([4],[0,0,0,0]),'lstm.bias_hh_l0_reverse':t([4],[0,0,0,0]),
 'logit_layer.0.weight':t([D,2*H],[0,0]),'logit_layer.0.bias':t([D],[0]),
 'logit_layer.2.weight':t([C,D],[0,0]),'logit_layer.2.bias':t([C],[0,1])
 };
 const assets={charToIndex:{'<UNK>':0,'行':1,'好':2,'시':3,'끝':4},pronunciationToClass:{hang2:0,xing2:1},cedict:{行:['hang2','xing2'],好:['hao3']},specialTokens:{unk:'<UNK>',bos:'시',eos:'끝'}};
 return {schemaVersion:1,upstream:{repository:'https://github.com/kakaobrain/g2pm',revision:rev,license:'Apache-2.0'},sourceFiles:structuredClone(sourceFiles),assets,weights};
}
test('loads converted manifest and connects to CPU inference',()=>{
 const loaded=loadG2pmConvertedAssets(fixture());
 assert.deepEqual(loaded.runtime.convert('行好',{charSplit:true}),['xing2','hao3']);
 assert.deepEqual(loaded.runtime.convert('行好',{charSplit:true,tone:false}),['xing','hao']);
 assert.deepEqual(loaded.runtime.convert('行好',{charSplit:false}),['xing2','hao3']);
 assert.equal(loaded.metadata.tensorCount,13);
 assert.equal(loaded.metadata.weightsVerified,false);
 assert.equal(loaded.runtime.metadata.weightsVerified,false);
 assert.equal(loaded.metadata.sourceCheckpointSha256,'d'.repeat(64));
 assert.equal(loaded.metadata.weightsSha256,null);
 assert.equal(loaded.runtime.metadata.weightsSha256,null);
});
test('rejects wrong upstream revision and source fingerprint',()=>{
 const a=fixture();a.upstream.revision='master';assert.throws(()=>loadG2pmConvertedAssets(a),/上游版本/);
 const b=fixture();b.sourceFiles['np_ckpt.pkl'].gitBlobSha1='0'.repeat(40);assert.throws(()=>loadG2pmConvertedAssets(b),/來源識別/);
});
test('rejects malformed tensors, non-finite values and extra tensor keys',()=>{
 const a=fixture();a.weights['embedding.weight'].data=[0];assert.throws(()=>loadG2pmConvertedAssets(a),/張量資料長度/);
 const b=fixture();b.weights['embedding.weight'].data[0]=NaN;assert.throws(()=>loadG2pmConvertedAssets(b),/無效數值/);
 const c=fixture();c.weights.extra=t([1],[0]);assert.throws(()=>loadG2pmConvertedAssets(c),/13 個官方張量/);
});
test('rejects oversized tensor dimensions before allocating',()=>{
 const a=fixture();a.weights['embedding.weight']={shape:[1000001],data:[]};assert.throws(()=>loadG2pmConvertedAssets(a),/維度無效/);
});