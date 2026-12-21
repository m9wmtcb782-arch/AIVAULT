/**
 * DH-48 — Native DH-47 phoneme alignment to viseme timeline.
 * CPU-only deterministic mapping; unknown phone labels are rejected, never guessed.
 */
export const DH48_VERSION = "aivault.dh48.native-viseme-bridge.v1";
export const DH48_VISEMES = Object.freeze(["sil","PP","FF","TH","DD","kk","CH","SS","nn","RR","aa","E","I","O","U"]);

const PHONE_TO_VISEME = Object.freeze({
  // DH-37 Mandarin initials
  b:"PP",p:"PP",m:"PP",f:"FF",d:"DD",t:"DD",n:"nn",l:"nn",
  g:"kk",k:"kk",h:"kk",j:"CH",q:"CH",zh:"CH",ch:"CH",
  sh:"SS",x:"SS",z:"SS",c:"SS",s:"SS",r:"RR",
  // DH-37 Mandarin finals
  a:"aa",o:"O",e:"E","ê":"E",ai:"I",ei:"E",ao:"O",ou:"U",
  an:"aa",en:"E",ang:"aa",eng:"E",er:"RR",i:"I",
  ia:"I",ie:"E",iao:"O",iu:"U",ian:"E",in:"I",iang:"aa",
  ing:"I",iong:"O",u:"U",ua:"aa",uo:"O",uai:"I",ui:"U",
  uei:"U",iou:"U",uan:"U",un:"U",uen:"U",uang:"aa",
  ong:"O",ueng:"E",v:"U",ve:"E",van:"E",vn:"U","ɻ̩":"RR","ɿ":"I",
  // Explicit pauses
  sil:"sil",sp:"sil","<sil>":"sil",pau:"sil",pause:"sil"
});
const finite=Number.isFinite;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const fail=(code)=>{throw new TypeError(code)};

function resolvePhone(phone, customMap) {
  if(typeof phone!=="string"||!phone.trim())fail("DH48_PHONE_SYMBOL_REQUIRED");
  const key=phone.normalize("NFC").trim().toLowerCase();
  const viseme=customMap?.[key]??PHONE_TO_VISEME[key];
  if(!viseme)throw new Error("DH48_UNMAPPED_PHONE:"+phone);
  if(!DH48_VISEMES.includes(viseme))throw new TypeError("DH48_INVALID_VISEME_MAPPING:"+phone);
  return viseme;
}

/**
 * Convert DH-47's millisecond segments to smooth viseme tracks.
 * Alignment scores remain provenance only; they are not calibrated confidence.
 */
export function buildDH48VisemeTimeline(alignment, options={}) {
  if(alignment?.schema!=="aivault.dh47.forced-alignment.v1")fail("DH48_DH47_ALIGNMENT_REQUIRED");
  if(!Array.isArray(alignment.segments)||!alignment.segments.length||alignment.segments.length>10000)fail("DH48_SEGMENTS_REQUIRED");
  if(typeof alignment.sourceAudioSha256!=="string"||!/^[a-f0-9]{64}$/i.test(alignment.sourceAudioSha256))fail("DH48_SOURCE_AUDIO_HASH_REQUIRED");
  const durationMs=options.durationMs??Math.max(...alignment.segments.map(s=>s.endMs));
  if(!finite(durationMs)||durationMs<=0||durationMs>600000)fail("DH48_DURATION_INVALID");
  const attackMs=options.attackMs??24,releaseMs=options.releaseMs??42;
  if(!finite(attackMs)||attackMs<0||attackMs>120||!finite(releaseMs)||releaseMs<0||releaseMs>200)fail("DH48_ENVELOPE_RANGE_INVALID");
  const customMap=options.customMap??{};
  let previousStart=-1,previousEnd=-1;
  const events=alignment.segments.map((segment,index)=>{
    if(!finite(segment.startMs)||!finite(segment.endMs)||segment.startMs<0||segment.endMs<=segment.startMs||segment.endMs>durationMs)
      throw new RangeError("DH48_INVALID_SEGMENT_TIME:"+index);
    if(segment.startMs<previousStart||segment.startMs<previousEnd-1e-6)
      throw new RangeError("DH48_SEGMENTS_MUST_BE_SORTED_AND_NON_OVERLAPPING:"+index);
    previousStart=segment.startMs;previousEnd=segment.endMs;
    const viseme=resolvePhone(segment.phone,customMap);
    return Object.freeze({
      index,phone:segment.phone,viseme,startMs:segment.startMs,endMs:segment.endMs,
      char:segment.char??null,pinyin:segment.pinyin??null,tone:segment.tone??null,
      targetIndex:segment.targetIndex??index,frameCount:segment.frameCount??null,
      meanScore:segment.meanScore??null
    });
  });
  const times=new Set([0,durationMs]);
  for(const event of events){
    times.add(event.startMs);
    times.add(Math.min(event.endMs,event.startMs+attackMs));
    times.add(Math.max(event.startMs,event.endMs-releaseMs));
    times.add(event.endMs);
  }
  const timeline=[...times].sort((a,b)=>a-b);
  const visemeTracks=[];
  for(const channel of DH48_VISEMES){
    const keyframes=timeline.map(time=>{
      let weight=0;
      for(const event of events){
        if(event.viseme!==channel||time<event.startMs||time>event.endMs)continue;
        const attack=attackMs?clamp((time-event.startMs)/attackMs,0,1):1;
        const release=releaseMs?clamp((event.endMs-time)/releaseMs,0,1):1;
        weight=Math.max(weight,Math.min(attack,release));
      }
      return {time:Number((time/1000).toFixed(6)),weight:Number(weight.toFixed(6))};
    });
    if(keyframes.some(frame=>frame.weight>0))visemeTracks.push({channel,keyframes});
  }
  return Object.freeze({
    schema:DH48_VERSION,durationSeconds:Number((durationMs/1000).toFixed(6)),
    visemeTracks:Object.freeze(visemeTracks.map(track=>Object.freeze({
      channel:track.channel,keyframes:Object.freeze(track.keyframes.map(frame=>Object.freeze(frame)))
    }))),
    phonemeEvents:Object.freeze(events),phonemeCount:events.length,
    sourceAudioSha256:alignment.sourceAudioSha256,
    sourceAlignmentSchema:alignment.schema,
    sourceModelVersion:alignment.modelVersion??null,
    mappingVersion:"DH37_TO_DH18_RULE_MAP_1",
    status:"TIMELINE_BUILT_NOT_RENDERED",
    limitations:Object.freeze([
      "RULE_BASED_PHONE_TO_VISEME_APPROXIMATION",
      "DH47_ALIGNMENT_SCORES_UNCALIBRATED",
      "NO_FACIAL_MESH_DEFORMATION",
      "SINGING_ARTICULATION_REQUIRES_REAL_AUDIO_VALIDATION"
    ])
  });
}

/**
 * Optional bridge to DH-18 without coupling this PR to the still-unmerged DH-18 stack.
 * Supply the actual createHumanAnimationClip export when DH-18 is integrated.
 */
export function createDH48AnimationClip(alignment, createHumanAnimationClip, options={}) {
  if(typeof createHumanAnimationClip!=="function")fail("DH48_DH18_CLIP_FACTORY_REQUIRED");
  const timeline=buildDH48VisemeTimeline(alignment,options);
  return createHumanAnimationClip({
    version:"aivault-human-animation-v1",
    durationSeconds:timeline.durationSeconds,
    loop:false,
    visemeTracks:timeline.visemeTracks,
    sourceAudioSha256:timeline.sourceAudioSha256,
    sourceMotion:"DH47_FORCED_ALIGNMENT_TO_DH48_NATIVE_VISEME_BRIDGE"
  });
}
