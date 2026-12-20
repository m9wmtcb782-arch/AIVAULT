import test from 'node:test';
import assert from 'node:assert/strict';
import { loadAivaultG2pM } from '../digital-human/g2pm-asset-loader.mjs';

// Opt in explicitly because this test downloads approximately 1.9 MB of public
// dictionary/weights from the pinned upstream revision. No user content is sent.
const ORACLE=[
 ['快速的棕色狐狸',['kuai4','su4','de5','zong1','se4','hu2','li2']],
 ['我爱北京天安门',['wo3','ai4','bei3','jing1','tian1','an1','men2']],
 ['他长大了头发很长',['ta1','chang2','da4','le5','tou2','fa1','hen3','zhang3']],
 ['行不行银行',['xing2','bu4','xing2','yin2','xing2']],
 ['音乐很好听',['yin1','yue4','hen3','hao3','ting1']],
 ['重要的重量',['zhong4','yao4','de5','zhong4','liang4']],
 ['一行白鹭上青天',['yi1','xing2','bai2','lu4','shang4','qing1','tian1']],
 ['中国人民银行',['zhong1','guo2','ren2','min2','yin2','xing2']],
 ['我们都喜欢学习',['wo3','men5','dou1','xi3','huan1','xue2','xi2']],
 ['这个东西不便宜',['zhe4','ge4','dong1','xi1','bu4','pian2','yi2']]
];
test('matches the upstream ten-case Mandarin G2pM oracle with actual pinned weights',{
 skip:process.env.AIVAULT_RUN_G2PM_INTEGRATION!=='1'
},async()=>{
 const {model}=await loadAivaultG2pM();
 for(const [text,expected] of ORACLE)assert.deepEqual(model.convert(text,{tone:true,charSplit:true}),expected,text);
});
