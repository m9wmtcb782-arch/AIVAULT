import test from 'node:test';
import assert from 'node:assert/strict';
import { createG2pmCpuRuntime } from '../digital-human/g2pm-cpu-runtime.mjs';
function fixture(){
 const H=1,E=1,D=1,C=2,V=5,t=(shape,data)=>({shape,data:new Float32Array(data)});
 const weights={
 'embedding.weight':t([V,E],[0,0,0,0,0]),
 'lstm.weight_ih_l0':t([4,1],[0,0,0,0]),'lstm.weight_hh_l0':t([4,1],[0,0,0,0]),
 'lstm.bias_ih_l0':t([4],[0,0,0,0]),'lstm.bias_hh_l0':t([4],[0,0,0,0]),
 'lstm.weight_ih_l0_reverse':t([4,1],[0,0,0,0]),'lstm.weight_hh_l0_reverse':t([4,1],[0,0,0,0]),
 'lstm.bias_ih_l0_reverse':t([4],[0,0,0,0]),'lstm.bias_hh_l0_reverse':t([4],[0,0,0,0]),
 'logit_layer.0.weight':t([D,2*H],[0,0]),'logit_layer.0.bias':t([D],[0]),
 'logit_layer.2.weight':t([C,D],[0,0]),'logit_layer.2.bias':t([C],[0,1])
 };
 const assets={charToIndex:{'<UNK>':0,'行':1,'好':2,'市':3,'끝':4},pronunciationToClass:{hang2:0,xing2:1},cedict:{行:['hang2','xing2'],好:['hao3']},specialTokens:{bos:'市',eos:'끝',unk:'<UNK>'}};
 return {weights,assets};
}
test('runs bidirectional CPU inference and chooses the indexed polyphone class',()=>{
 const {weights,assets}=fixture();const model=createG2pmCpuRuntime({weights,assets,modelRevision:'synthetic'});
 assert.deepEqual(model.convert('行好',{charSplit:true}),['xing2','hao3']);
});
test('supports tone stripping and grouped output',()=>{
 const {weights,assets}=fixture();const model=createG2pmCpuRuntime({weights,assets});
 assert.deepEqual(model.convert('行好',{tone:false}),['xing','hao']);
});
test('preserves unknown and punctuation characters without inventing readings',()=>{
 const {weights,assets}=fixture();const model=createG2pmCpuRuntime({weights,assets});
 assert.deepEqual(model.convert('？',{charSplit:true}),['？']);
});
test('rejects malformed tensor shapes and class maps',()=>{
 const {weights,assets}=fixture();
 assert.throws(()=>createG2pmCpuRuntime({weights:{...weights,'lstm.weight_ih_l0':{shape:[1,1],data:new Float32Array([0])}},assets}),/形狀不符/);
 assert.throws(()=>createG2pmCpuRuntime({weights,assets:{...assets,pronunciationToClass:{hang2:0}}}),/類別數/);
});
test('rejects sequence over configured limit',()=>{
 const {weights,assets}=fixture();const model=createG2pmCpuRuntime({weights,assets,maxSequenceLength:3});
 assert.throws(()=>model.convert('行好行'),/超過/);
});

test('rejects non-finite embedding values before inference',()=>{
 const {weights,assets}=fixture();
 weights['embedding.weight'].data[0]=Number.NaN;
 assert.throws(()=>createG2pmCpuRuntime({weights,assets}),/embedding.weight 含非有限值/);
});
test('rejects non-bijective character vocabulary indices',()=>{
 const {weights,assets}=fixture();
 assets.charToIndex['行']=0;
 assert.throws(()=>createG2pmCpuRuntime({weights,assets}),/charToIndex 索引必須唯一/);
});

test('matches Python code-point grouping for supplementary-plane Unicode characters',()=>{
 const {weights,assets}=fixture();const model=createG2pmCpuRuntime({weights,assets});
 assert.deepEqual(model.convert('😀',{charSplit:false}),['😀']);
 assert.deepEqual(model.convert('😀行',{charSplit:false}),['😀','xing2']);
 assert.deepEqual(model.convert('😀行',{charSplit:true}),['😀','xing2']);
});
test('tone=false strips the final character of a pronunciation as upstream does',()=>{
 const {weights,assets}=fixture();const model=createG2pmCpuRuntime({weights,assets});
 assert.deepEqual(model.convert('行好',{tone:false,charSplit:true}),['xing','hao']);
});

test('tone=false preserves punctuation and non-dictionary characters',()=>{
 const {weights,assets}=fixture();const model=createG2pmCpuRuntime({weights,assets});
 assert.deepEqual(model.convert('😀，A',{tone:false,charSplit:true}),['😀','，','A']);
 assert.deepEqual(model.convert('😀，A',{tone:false,charSplit:false}),['😀，A']);
});

test('matches upstream by returning the global class even outside the character candidate list',()=>{
 const {weights,assets}=fixture();
 weights['logit_layer.2.weight']={shape:[3,1],data:new Float32Array([0,0,0])};
 weights['logit_layer.2.bias']={shape:[3],data:new Float32Array([0,0,1])};
 assets.pronunciationToClass={hang2:0,xing2:1,hao3:2};
 const model=createG2pmCpuRuntime({weights,assets});
 assert.deepEqual(model.convert('行',{charSplit:true}),['hao3']);
});

test('uses float32 matmul accumulation before adding the input bias',()=>{
 const {weights,assets}=fixture();
 weights['embedding.weight']={shape:[5,2],data:new Float32Array([0,0,1,1,0,0,0,0,0,0])};
 weights['lstm.weight_ih_l0']={shape:[4,2],data:new Float32Array([0,0,0,0,1e20,1,0,0])};
 weights['lstm.weight_ih_l0_reverse']={shape:[4,2],data:new Float32Array(8)};
 weights['lstm.bias_ih_l0'].data[2]=-1e20;
 weights['logit_layer.0.weight'].data.set([1,0]);
 weights['logit_layer.2.weight'].data.set([0,1]);
 weights['logit_layer.2.bias'].data.set([0.1,0]);
 const model=createG2pmCpuRuntime({weights,assets});
 // float32 dot: (1e20 + 1) rounds to 1e20; bias addition then yields 0.
 // Adding the bias before the dot would incorrectly preserve the trailing 1.
 assert.deepEqual(model.convert('行',{charSplit:true}),['hang2']);
});
