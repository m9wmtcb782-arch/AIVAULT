/**
 * DH-49 — Mandarin syllable and pitch-timeline analyzer.
 * Groups DH-48 phone segments using an explicit, reviewed syllable/phone plan.
 * Observed F0 is acoustic evidence, not a lexical tone classifier.
 */
const finite = Number.isFinite;
const SHA256 = /^[a-f0-9]{64}$/i;

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a,b)=>a-b), mid = Math.floor(sorted.length/2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid-1]+sorted[mid])/2;
}
function round(value, places=3) {
  const scale=10**places; return Math.round(value*scale)/scale;
}
function validate(phoneSequence, acoustic, plan, options) {
  if (!phoneSequence || phoneSequence.schema !== "aivault.dh48.phone-sequence.v1" ||
      !Array.isArray(phoneSequence.segments)) throw new TypeError("DH49_DH48_PHONE_SEQUENCE_REQUIRED");
  if (!acoustic || !Array.isArray(acoustic.frames) ||
      !finite(acoustic.durationMs) || acoustic.durationMs <= 0) {
    throw new TypeError("DH49_DH42_ACOUSTIC_TIMELINE_REQUIRED");
  }
  if (!Array.isArray(plan) || !plan.length) throw new TypeError("DH49_SYLLABLE_PLAN_REQUIRED");
  if (!finite(options.minF0Confidence) || options.minF0Confidence < 0 || options.minF0Confidence > 1) {
    throw new RangeError("DH49_F0_CONFIDENCE_THRESHOLD_INVALID");
  }
  if (!finite(options.sustainThresholdMs) || options.sustainThresholdMs <= 0) {
    throw new RangeError("DH49_SUSTAIN_THRESHOLD_INVALID");
  }
  if (options.sourceAudioSha256 != null && !SHA256.test(options.sourceAudioSha256)) {
    throw new TypeError("DH49_SOURCE_AUDIO_SHA256_INVALID");
  }
  const ids=new Set();
  for (const [i,item] of plan.entries()) {
    if (!item || typeof item.syllableId !== "string" || !item.syllableId.trim() ||
        ids.has(item.syllableId) || typeof item.text !== "string" || !item.text.trim() ||
        !Number.isInteger(item.tone) || item.tone<1 || item.tone>5 ||
        !Array.isArray(item.phones) || !item.phones.length ||
        item.phones.some(p=>typeof p!=="string"||!p.trim())) {
      throw new TypeError("DH49_SYLLABLE_PLAN_INVALID_"+i);
    }
    ids.add(item.syllableId);
    if (item.nucleusPhones != null &&
        (!Array.isArray(item.nucleusPhones) || item.nucleusPhones.some(p=>!item.phones.includes(p)))) {
      throw new TypeError("DH49_NUCLEUS_PHONE_PLAN_INVALID_"+i);
    }
  }
  let previous=-Infinity;
  for (const frame of acoustic.frames) {
    if (!finite(frame.centerMs)||frame.centerMs<0||frame.centerMs>acoustic.durationMs||frame.centerMs<=previous) {
      throw new RangeError("DH49_ACOUSTIC_FRAME_TIMELINE_INVALID");
    }
    previous=frame.centerMs;
  }
  let segmentEnd=-Infinity;
  for (const segment of phoneSequence.segments) {
    if (!finite(segment.startMs)||!finite(segment.endMs)||segment.startMs<0||
        segment.endMs<=segment.startMs||segment.endMs>acoustic.durationMs||
        segment.startMs<segmentEnd) throw new RangeError("DH49_PHONE_SEGMENT_TIMELINE_INVALID");
    segmentEnd=segment.endMs;
  }
}

function pitchEvidence(acoustic, startMs, endMs, minConfidence) {
  const selected=acoustic.frames.filter(frame=>frame.centerMs>=startMs&&frame.centerMs<=endMs&&
    frame.voiced===true&&finite(frame.f0Hz)&&frame.f0Hz>0&&
    finite(frame.f0Confidence)&&frame.f0Confidence>=minConfidence);
  const values=selected.map(frame=>frame.f0Hz), center=median(values);
  if (center==null) return {frameCount:0,medianF0Hz:null,minF0Hz:null,maxF0Hz:null,
    rangeSemitones:null,contour:"UNAVAILABLE",points:[]};
  const first=median(values.slice(0,Math.max(1,Math.ceil(values.length/3))));
  const last=median(values.slice(Math.floor(values.length*2/3)));
  const delta=12*Math.log2(last/first);
  const contour=Math.abs(delta)<1.5?"LEVEL":delta>=1.5?"RISING":delta<=-1.5?"FALLING":"COMPLEX";
  return {
    frameCount:selected.length,medianF0Hz:round(center,2),
    minF0Hz:round(Math.min(...values),2),maxF0Hz:round(Math.max(...values),2),
    rangeSemitones:round(12*Math.log2(Math.max(...values)/Math.min(...values)),2),
    contour,contourDeltaSemitones:round(delta,2),
    points:selected.map(frame=>({timeMs:round(frame.centerMs),f0Hz:round(frame.f0Hz,2),
      confidence:round(frame.f0Confidence,4),relativeSemitones:round(12*Math.log2(frame.f0Hz/center),2)}))
  };
}

export function analyzeDH49SyllableTimeline(phoneSequence, acoustic, syllablePlan, options={}) {
  const config={
    minF0Confidence:options.minF0Confidence??0.55,
    sustainThresholdMs:options.sustainThresholdMs??180,
    sourceAudioSha256:options.sourceAudioSha256??phoneSequence?.sourceAudioSha256??acoustic?.sourceAudioSha256??null
  };
  validate(phoneSequence,acoustic,syllablePlan,config);
  const phoneSegments=phoneSequence.segments.filter(segment=>segment.type!=="pause");
  const pauses=phoneSequence.segments.filter(segment=>segment.type==="pause");
  let cursor=0;
  const syllables=syllablePlan.map((plan,index)=>{
    const assigned=phoneSegments.slice(cursor,cursor+plan.phones.length);
    cursor+=plan.phones.length;
    const complete=assigned.length===plan.phones.length;
    const observed=assigned.map(segment=>segment.candidateLabel??segment.label);
    const matches=complete&&observed.every((phone,i)=>phone===plan.phones[i]);
    if (!assigned.length) return {
      syllableIndex:index,syllableId:plan.syllableId,text:plan.text,lexicalTone:plan.tone,
      status:"REQUIRES_REVIEW",reason:"NO_PHONE_SEGMENTS_AVAILABLE",phones:[]
    };
    const startMs=assigned[0].startMs,endMs=assigned.at(-1).endMs;
    const durationMs=round(endMs-startMs);
    const f0=pitchEvidence(acoustic,startMs,endMs,config.minF0Confidence);
    const nucleusSet=new Set(plan.nucleusPhones??[]);
    const nucleusDurationMs=round(assigned.reduce((sum,segment,i)=>
      sum+(nucleusSet.has(plan.phones[i])?segment.durationMs:0),0));
    const phoneReview=assigned.some(segment=>segment.status==="REQUIRES_REVIEW");
    const status=!complete||!matches||phoneReview?"REQUIRES_REVIEW":"ALIGNED";
    return {
      syllableIndex:index,syllableId:plan.syllableId,text:plan.text,lexicalTone:plan.tone,
      startMs,endMs,durationMs,
      phones:assigned.map((segment,i)=>({
        expected:plan.phones[i],observed:observed[i]??null,
        startMs:segment.startMs,endMs:segment.endMs,durationMs:segment.durationMs,
        status:segment.status
      })),
      nucleusDurationMs,
      sustainedNucleus:nucleusSet.size>0&&nucleusDurationMs>=config.sustainThresholdMs,
      observedPitch:f0,
      status,
      ...(matches?{}:{reason:!complete?"INSUFFICIENT_PHONE_SEGMENTS":"PHONE_PLAN_MISMATCH"})
    };
  });
  const unassignedPhoneSegments=phoneSegments.slice(cursor).map(segment=>segment.segmentIndex);
  return {
    schema:"aivault.dh49.syllable-pitch-timeline.v1",
    engine:"AIVAULT_DH49_CPU_SYLLABLE_PITCH_ANALYZER",
    syllables,pauses:pauses.map(segment=>({startMs:segment.startMs,endMs:segment.endMs,durationMs:segment.durationMs})),
    unassignedPhoneSegments,
    status:syllables.some(item=>item.status==="REQUIRES_REVIEW")||unassignedPhoneSegments.length
      ?"REQUIRES_REVIEW":"ANALYZED",
    sourceAudioSha256:config.sourceAudioSha256,
    toneInterpretation:"lexicalTone is supplied by the pronunciation plan; observedPitch is measured acoustic F0. No lexical tone classification is performed.",
    f0ConfidenceNote:"F0 confidence is an uncalibrated DH-42 autocorrelation score; it is filtered by threshold, not treated as a probability."
  };
}
