import test from "node:test";
import assert from "node:assert/strict";
import { buildDH53SingingLyricProsody, DH53_SCHEMA } from "./dh53-singing-lyric-prosody-bridge.mjs";
const hash="b".repeat(64);
function inputs() {
 return [
  {schema:"aivault.dh47.forced-alignment.v1",sourceAudioSha256:hash,segments:[
   {targetIndex:0,phone:"m",char:"媽",pinyin:"ma",tone:1,startMs:0,endMs:100,frameCount:2,meanScore:.8},
   {targetIndex:1,phone:"a",char:"媽",pinyin:"ma",tone:1,startMs:100,endMs:200,frameCount:2,meanScore:.7}
  ]},
  {schema:"aivault.dh49.native-singing-analysis.v1",sourceAudioSha256:hash,sampleRate:16000,frameMs:40,hopMs:20,
   frames:[
    {centerMs:20,f0Hz:220,voiced:true,vibratoDetected:false,accompanimentRiskScore:.2},
    {centerMs:60,f0Hz:224,voiced:true,vibratoDetected:true,accompanimentRiskScore:.3},
    {centerMs:120,f0Hz:null,voiced:false,vibratoDetected:false,accompanimentRiskScore:.8},
    {centerMs:160,f0Hz:330,voiced:true,vibratoDetected:true,accompanimentRiskScore:.4}
   ],
   notes:[{startMs:0,endMs:90,midi:57,frequencyHz:220},{startMs:150,endMs:190,midi:64,frequencyHz:330}]
  }
 ];
}
test("joins pitch, vibrato and note events to overlapping aligned phones",()=>{
 const [a,s]=inputs(),out=buildDH53SingingLyricProsody(a,s);
 assert.equal(out.schema,DH53_SCHEMA);
 assert.equal(out.sourceAudioSha256,hash);
 assert.equal(out.segments[0].singingProsody.voicedFrameCount,2);
 assert.equal(out.segments[0].singingProsody.medianF0Hz,222);
 assert.equal(out.segments[0].singingProsody.overlappingNoteEvents.length,1);
 assert.equal(out.segments[1].singingProsody.voicedFrameCount,1);
 assert.equal(out.segments[1].singingProsody.overlappingNoteEvents.length,1);
});
test("preserves segments with no overlapping singing frames",()=>{
 const [a,s]=inputs();s.frames=s.frames.map(x=>({...x,centerMs:x.centerMs+1000}));
 const out=buildDH53SingingLyricProsody(a,s);
 assert.equal(out.segments[0].singingProsody.status,"NO_OVERLAPPING_SINGING_FRAMES");
 assert.equal(out.segments[0].singingProsody.medianF0Hz,null);
});
test("rejects mismatched source audio hashes",()=>{
 const [a,s]=inputs();s.sourceAudioSha256="c".repeat(64);
 assert.throws(()=>buildDH53SingingLyricProsody(a,s),e=>e.code==="DH53_SOURCE_AUDIO_HASH_MISMATCH");
});
test("rejects invalid segment order and frame values",()=>{
 const [a,s]=inputs();a.segments[1].startMs=50;
 assert.throws(()=>buildDH53SingingLyricProsody(a,s),e=>e.code==="DH53_SEGMENT_TIME_INVALID_1");
 const [a2,s2]=inputs();s2.frames[0].accompanimentRiskScore=2;
 assert.throws(()=>buildDH53SingingLyricProsody(a2,s2),e=>e.code==="DH53_ACCOMPANIMENT_RISK_INVALID_0");
});
test("rejects missing schemas and excessive frame input",()=>{
 const [a,s]=inputs();
 assert.throws(()=>buildDH53SingingLyricProsody({...a,schema:"wrong"},s),e=>e.code==="DH53_DH47_ALIGNMENT_REQUIRED");
 assert.throws(()=>buildDH53SingingLyricProsody(a,{...s,schema:"wrong"}),e=>e.code==="DH53_DH49_ANALYSIS_REQUIRED");
 assert.throws(()=>buildDH53SingingLyricProsody(a,{...s,frames:Array.from({length:50001},(_,i)=>({...s.frames[0],centerMs:i+1}))}),e=>e.code==="DH53_INPUT_BUDGET_EXCEEDED");
});
test("linear timeline join handles the maximum supported segment and frame counts",()=>{
 const segments=Array.from({length:10000},(_,i)=>({phone:"a",startMs:i*10,endMs:(i+1)*10}));
 const frames=Array.from({length:50000},(_,i)=>({centerMs:i*2+1,f0Hz:null,voiced:false,vibratoDetected:false,accompanimentRiskScore:0}));
 const out=buildDH53SingingLyricProsody(
  {schema:"aivault.dh47.forced-alignment.v1",sourceAudioSha256:hash,segments},
  {schema:"aivault.dh49.native-singing-analysis.v1",sourceAudioSha256:hash,sampleRate:16000,frameMs:2,hopMs:2,frames}
 );
 assert.equal(out.segmentCount,10000);
 assert.equal(out.segments.reduce((sum,x)=>sum+x.singingProsody.frameCount,0),50000);
});
test("rejects malformed note events instead of silently dropping them",()=>{
 const [a,s]=inputs();s.notes=[{startMs:10,endMs:10,midi:60}];
 assert.throws(()=>buildDH53SingingLyricProsody(a,s),e=>e.code==="DH53_NOTE_TIME_INVALID_0");
});
