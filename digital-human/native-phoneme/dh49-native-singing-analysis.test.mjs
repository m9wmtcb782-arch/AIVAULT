import test from "node:test";
import assert from "node:assert/strict";
import { analyzeDH49Singing, DH49_SCHEMA } from "./dh49-native-singing-analysis.mjs";

const hash="b".repeat(64);
function sine({seconds=2,sampleRate=16000,frequency=220,vibratoHz=5,vibratoCents=35,amplitude=0.35}={}) {
  const pcm=new Float32Array(Math.floor(seconds*sampleRate));
  for(let i=0;i<pcm.length;i++){
    const t=i/sampleRate;
    const modulation=2**((vibratoCents*Math.sin(2*Math.PI*vibratoHz*t))/1200);
    pcm[i]=amplitude*Math.sin(2*Math.PI*frequency*modulation*t);
  }
  return pcm;
}

test("analyzes a sustained singing-like tone with provenance and frame descriptors",()=>{
  const result=analyzeDH49Singing(sine(),{sampleRate:16000,sourceAudioSha256:hash});
  assert.equal(result.schema,DH49_SCHEMA);
  assert.equal(result.sourceAudioSha256,hash);
  assert.ok(result.frames.length>100);
  assert.ok(result.summary.voicedFrameRatio>0.5);
  assert.ok(result.frames.every(x=>x.centerMs>=0&&x.accompanimentRiskScore>=0&&x.accompanimentRiskScore<=1));
});

test("extracts stable note events from a sustained tone",()=>{
  const result=analyzeDH49Singing(sine({seconds:1.5,vibratoCents:0}),{
    sampleRate:16000,sourceAudioSha256:hash,minimumNoteFrames:5
  });
  assert.ok(result.notes.length>=1);
  assert.ok(result.notes.some(x=>Math.abs(x.frequencyHz-220)<15));
});

test("silence is not mislabeled as voiced and produces pause cues",()=>{
  const pcm=new Float32Array(16000);
  const result=analyzeDH49Singing(pcm,{sampleRate:16000,sourceAudioSha256:hash});
  assert.equal(result.summary.voicedFrameRatio,0);
  assert.ok(result.pauses.length>=1);
});

test("preserves a distinct onset descriptor for an abrupt tone entry",()=>{
  const pcm=new Float32Array(16000);
  for(let i=4000;i<pcm.length;i++)pcm[i]=0.4*Math.sin(2*Math.PI*220*i/16000);
  const result=analyzeDH49Singing(pcm,{sampleRate:16000,sourceAudioSha256:hash});
  assert.ok(result.summary.onsetCount>=1);
});

test("rejects absent or malformed source-audio provenance",()=>{
  assert.throws(()=>analyzeDH49Singing(sine(),{sampleRate:16000}),e=>e.code==="DH49_SOURCE_AUDIO_HASH_REQUIRED");
  assert.throws(()=>analyzeDH49Singing(sine(),{sampleRate:16000,sourceAudioSha256:"not-a-hash"}),e=>e.code==="DH49_SOURCE_AUDIO_HASH_REQUIRED");
});

test("rejects invalid PCM and unsupported parameter ranges",()=>{
  assert.throws(()=>analyzeDH49Singing([1,2,3],{sampleRate:16000,sourceAudioSha256:hash}),e=>e.code==="DH49_PCM_INVALID");
  assert.throws(()=>analyzeDH49Singing(sine(),{sampleRate:16000,sourceAudioSha256:hash,vibratoWindowMs:100}),e=>e.code==="DH49_VIBRATO_WINDOW_INVALID");
});

test("labels limitations honestly: no source separation, ASR or alignment",()=>{
  const result=analyzeDH49Singing(sine(),{sampleRate:16000,sourceAudioSha256:hash});
  assert.ok(result.limitations.includes("MONO_MIX_ANALYSIS_ONLY_NO_VOCAL_SOURCE_SEPARATION"));
  assert.ok(result.limitations.includes("NO_ASR_NO_PHONEME_ALIGNMENT_NO_SINGING_STYLE_CLASSIFIER"));
});
