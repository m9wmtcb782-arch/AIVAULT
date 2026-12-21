/**
 * DH-56 caller-mapped viseme control interpolation.
 * Produces normalized facial-control values; it does not drive a renderer or infer mappings.
 */
const finite = Number.isFinite;
const MAX_FRAMES = 30000;
const CHANNEL_RE = /^[a-z][a-zA-Z0-9_]{0,47}$/;
const clamp01 = value => Math.max(0, Math.min(1, value));
const smoothstep = value => { const x=clamp01(value); return x*x*(3-2*x); };

function validate(input) {
  const { timeline, visemeDefinitions, transitionMs=80, frameRate=timeline?.frameRate } = input ?? {};
  if (!timeline || !Array.isArray(timeline.phonemes) || !Array.isArray(timeline.frames))
    throw new TypeError("DH56_TIMELINE_REQUIRED");
  if (typeof timeline.sourceAudioSha256 !== "string" || !/^[a-f0-9]{64}$/i.test(timeline.sourceAudioSha256))
    throw new TypeError("DH56_SOURCE_HASH_REQUIRED");
  if (!finite(timeline.durationMs) || timeline.durationMs<=0 ||
      !Number.isInteger(frameRate) || frameRate<24 || frameRate>60)
    throw new RangeError("DH56_TIMELINE_RANGE_INVALID");
  const frameCount=Math.ceil(timeline.durationMs*frameRate/1000);
  if (frameCount>MAX_FRAMES) throw new RangeError("DH56_FRAME_BUDGET_EXCEEDED");
  if (timeline.frameRate!==undefined && timeline.frameRate!==frameRate)
    throw new RangeError("DH56_FRAME_RATE_MISMATCH");
  if (timeline.frames.length!==frameCount)
    throw new RangeError("DH56_UPSTREAM_FRAME_COUNT_MISMATCH");
  if (!finite(transitionMs) || transitionMs<0 || transitionMs>250)
    throw new RangeError("DH56_TRANSITION_INVALID");
  if (!visemeDefinitions || typeof visemeDefinitions!=="object" || Array.isArray(visemeDefinitions))
    throw new TypeError("DH56_VISEME_DEFINITIONS_REQUIRED");
  const channels=new Set();
  for (const [name,definition] of Object.entries(visemeDefinitions)) {
    if (!name || !definition || typeof definition!=="object" || Array.isArray(definition))
      throw new TypeError("DH56_VISEME_DEFINITION_INVALID");
    for (const [channel,value] of Object.entries(definition)) {
      if (!CHANNEL_RE.test(channel) || !finite(value) || value<0 || value>1)
        throw new RangeError("DH56_CONTROL_VALUE_INVALID");
      channels.add(channel);
    }
  }
  let lastStart=-Infinity,lastEnd=0;
  for (const [i,p] of timeline.phonemes.entries()) {
    if (!p || !finite(p.startMs) || !finite(p.endMs) || p.startMs<0 ||
        p.endMs<=p.startMs || p.endMs>timeline.durationMs ||
        p.startMs<lastStart || p.startMs<lastEnd-0.001)
      throw new RangeError("DH56_PHONEME_RANGE_INVALID_"+i);
    if (p.status==="resolved" && p.viseme!==null && p.viseme!==undefined &&
        !Object.hasOwn(visemeDefinitions,p.viseme))
      throw new TypeError("DH56_VISEME_DEFINITION_MISSING_"+i);
    if (p.meanScore!==null && p.meanScore!==undefined &&
        (!finite(p.meanScore)||p.meanScore<0||p.meanScore>1))
      throw new RangeError("DH56_CONFIDENCE_INVALID_"+i);
    lastStart=p.startMs; lastEnd=p.endMs;
  }
  return {timeline,visemeDefinitions,transitionMs,frameRate,frameCount,channels:[...channels].sort()};
}
function targetFor(phone,definitions,channels) {
  const known=phone?.status==="resolved" && phone.viseme && definitions[phone.viseme];
  const confidence=known ? (finite(phone.meanScore)?phone.meanScore:0) : 0;
  const definition=known?definitions[phone.viseme]:{};
  const controls={};
  for(const channel of channels) controls[channel]=(definition[channel]??0)*confidence;
  return {controls,confidence,viseme:known?phone.viseme:null,
    status:!phone||phone.status!=="resolved"?"unresolved":known?"mapped":"unmapped"};
}
function mix(a,b,weight,channels) {
  const out={};
  for(const key of channels) out[key]=Number((a[key]*(1-weight)+b[key]*weight).toFixed(5));
  return out;
}
export function createDH56FaceControlTimeline(input) {
  const cfg=validate(input);
  const {timeline,visemeDefinitions,transitionMs,frameRate,frameCount,channels}=cfg;
  const phones=timeline.phonemes;
  const neutral={}; for(const channel of channels) neutral[channel]=0;
  const targets=phones.map(p=>targetFor(p,visemeDefinitions,channels));
  const frames=[];
  let phoneIndex=0;
  const stepMs=1000/frameRate, half=transitionMs/2;
  for(let frameIndex=0;frameIndex<frameCount;frameIndex++) {
    const timeMs=frameIndex*stepMs;
    while(phoneIndex<phones.length && phones[phoneIndex].endMs<=timeMs) phoneIndex++;
    const index=phoneIndex;
    const current=phones[index] && phones[index].startMs<=timeMs && timeMs<phones[index].endMs ? index : -1;
    let controls=neutral, confidence=0, viseme=null, status="silence_or_unaligned";
    if(current>=0) {
      const target=targets[current];
      controls=target.controls; confidence=target.confidence; viseme=target.viseme; status=target.status;
      const previousBoundary=phones[current].startMs;
      const nextBoundary=phones[current].endMs;
      if(transitionMs>0 && current>0 && half>0 && Math.abs(phones[current-1].endMs-previousBoundary)<=0.001 && timeMs<previousBoundary+half) {
        const w=smoothstep((timeMs-(previousBoundary-half))/transitionMs);
        controls=mix(targets[current-1].controls,controls,w,channels);
        confidence=targets[current-1].confidence*(1-w)+confidence*w;
        status="coarticulated_transition";
      } else if(transitionMs>0 && current+1<phones.length && half>0 && Math.abs(phones[current+1].startMs-nextBoundary)<=0.001 && timeMs>=nextBoundary-half) {
        const w=smoothstep((timeMs-(nextBoundary-half))/transitionMs);
        controls=mix(controls,targets[current+1].controls,w,channels);
        confidence=confidence*(1-w)+targets[current+1].confidence*w;
        status="coarticulated_transition";
      }
    }
    const pitch=timeline.frames[frameIndex]??null;
    frames.push({frameIndex,timeMs:Number(timeMs.toFixed(3)),controls,
      confidence:Number(confidence.toFixed(4)),viseme,status,
      pitchEventType:pitch?.pitchEventType??null,medianF0Hz:pitch?.medianF0Hz??null});
  }
  return {schemaVersion:"1.0.0",method:"DH56_CALLER_MAPPED_COARTICULATED_CONTROLS",
    sourceAudioSha256:timeline.sourceAudioSha256,durationMs:timeline.durationMs,frameRate,
    frameCount:frames.length,channels,frames,
    summary:{mappedFrames:frames.filter(f=>f.viseme!==null).length,
      transitionFrames:frames.filter(f=>f.status==="coarticulated_transition").length,
      unresolvedFrames:frames.filter(f=>f.status==="unresolved").length},
    modelInference:false,rendererApplied:false,
    limitations:["Viseme definitions and phone timing are supplied by the caller; no mapping or alignment is inferred.",
      "Confidence scales control amplitude but is not a calibrated probability.",
      "Pitch metadata is carried for downstream use and does not alter mouth controls.",
      "No facial mesh, BlendShape, skeleton, audio playback, real-time renderer or iPhone validation is performed."]};
}
