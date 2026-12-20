import { AIVAULT_VISEMES, createHumanAnimationClip } from './animation-core.mjs';

const fail = message => { throw new TypeError(message); };
const VISemeSILENCE = 'sil';
const MAP = Object.freeze({
  // ARPABET consonants
  P:'PP', B:'PP', M:'PP', F:'FF', V:'FF', TH:'TH', DH:'TH',
  T:'DD', D:'DD', K:'kk', G:'kk', CH:'CH', JH:'CH',
  S:'SS', Z:'SS', SH:'SS', ZH:'SS', N:'nn', NG:'nn', L:'nn',
  R:'RR', ER:'RR', W:'U', Y:'I', HH:'aa',
  // ARPABET vowels
  AA:'aa', AO:'O', AE:'E', AH:'aa', EH:'E', EY:'E',
  IH:'I', IY:'I', AY:'I', OW:'O', OY:'O', UH:'U', UW:'U',
  // IPA common phones
  'p':'PP','b':'PP','m':'PP','ɸ':'FF','f':'FF','v':'FF',
  'θ':'TH','ð':'TH','t':'DD','d':'DD','k':'kk','g':'kk',
  'tʃ':'CH','dʒ':'CH','ʃ':'SS','ʒ':'SS','s':'SS','z':'SS',
  'n':'nn','ŋ':'nn','ɹ':'RR','r':'RR','ɾ':'RR','l':'nn',
  'a':'aa','ɑ':'aa','æ':'E','ɛ':'E','e':'E','ɪ':'I','i':'I',
  'ɨ':'I','ɔ':'O','o':'O','ʊ':'U','u':'U','ə':'aa',
  // Mandarin Pinyin initials / finals (bopomofo/phoneme aligner may emit these)
  'b':'PP','p':'PP','m':'PP','f':'FF','d':'DD','t':'DD',
  'g':'kk','k':'kk','h':'kk','j':'CH','q':'CH','zh':'CH',
  'ch':'CH','sh':'SS','x':'SS','z':'SS','c':'SS','s':'SS',
  'a':'aa','o':'O','e':'E','ê':'E','i':'I','u':'U','ü':'U',
  'ai':'I','ei':'E','ao':'O','ou':'U','an':'aa','en':'E',
  'ang':'aa','eng':'E','ong':'O','ia':'I','ie':'E','iao':'O',
  'iu':'U','ian':'E','in':'I','iang':'aa','ing':'I','iong':'O',
  'ua':'aa','uo':'O','uai':'I','ui':'U','uan':'U','un':'U',
  'uang':'aa','ueng':'E','üe':'E','üan':'E','ün':'U',
  'sil':VISemeSILENCE,'sp':VISemeSILENCE,'pau':VISemeSILENCE,
  'silence':VISemeSILENCE,'<sil>':VISemeSILENCE
});
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
function resolve(symbol, customMap) {
  const raw=String(symbol??'').trim();
  if(!raw) fail('phoneme symbol 不可空白');
  const key=raw.normalize('NFC');
  const upper=key.toUpperCase();
  const value=customMap?.[key]??customMap?.[upper]??MAP[key]??MAP[upper];
  if(value===undefined) fail('未支援的音素，請提供 customMap：'+raw);
  if(!AIVAULT_VISEMES.includes(value)) fail('音素映射必須是 DH-18 定義的 viseme：'+raw);
  return value;
}
function envelope(t,start,end,attack,release) {
  if(t<start||t>end) return 0;
  const a=attack>0?clamp((t-start)/attack,0,1):1;
  const r=release>0?clamp((end-t)/release,0,1):1;
  return Math.min(a,r);
}

/**
 * Converts an externally aligned phoneme timeline into DH-18 viseme tracks.
 * It does NOT perform ASR, forced alignment, audio decoding or phoneme recognition.
 */
export function phonemesToVisemeTracks(input, options={}) {
  const duration=input?.durationSeconds;
  if(!Number.isFinite(duration)||duration<=0||duration>600) fail('durationSeconds 必須介於 0 至 600 秒');
  if(!Array.isArray(input.phonemes)||input.phonemes.length>20000) fail('phonemes 必須是最多 20000 筆的陣列');
  if(input.sourceAudioSha256!=null&&!/^[a-f0-9]{64}$/i.test(input.sourceAudioSha256)) fail('sourceAudioSha256 必須是 64 位十六進位 SHA-256');
  const attack=options.attackSeconds??0.025, release=options.releaseSeconds??0.045;
  if(!Number.isFinite(attack)||attack<0||attack>0.12||!Number.isFinite(release)||release<0||release>0.2) fail('attack/release 超出安全範圍');
  const customMap=options.customMap??{};
  const events=input.phonemes.map((p,index)=>{
    if(!Number.isFinite(p.start)||!Number.isFinite(p.end)||p.start<0||p.end<=p.start||p.end>duration) fail('音素時間區間無效，索引 '+index);
    const viseme=resolve(p.symbol,customMap);
    return Object.freeze({start:p.start,end:p.end,viseme,symbol:String(p.symbol),confidence:p.confidence??null});
  }).sort((a,b)=>a.start-b.start||a.end-b.end);
  const times=new Set([0,duration]);
  for(const e of events){times.add(e.start);times.add(Math.min(e.end,e.start+attack));times.add(Math.max(e.start,e.end-release));times.add(e.end);}
  const timeline=[...times].sort((a,b)=>a-b);
  const visemeTracks=[];
  for(const viseme of AIVAULT_VISEMES){
    const keyframes=timeline.map(time=>{
      const weight=events.reduce((max,e)=>e.viseme===viseme?Math.max(max,envelope(time,e.start,e.end,attack,release)):max,0);
      return {time,weight:Number(weight.toFixed(6))};
    });
    // Keep tracks with actual activity only; the DH-18 sampler supplies zero defaults.
    if(keyframes.some(k=>k.weight>0)) visemeTracks.push({channel:viseme,keyframes});
  }
  const clip=createHumanAnimationClip({
    version:'aivault-human-animation-v1',durationSeconds:duration,
    loop:false,visemeTracks,sourceAudioSha256:input.sourceAudioSha256??null,
    sourceMotion:'PHONEME_ALIGNMENT_TO_VISEME_CPU_RULE_MAP'
  });
  return Object.freeze({
    version:'aivault-phoneme-viseme-v1',
    durationSeconds:duration,
    visemeTracks:clip.visemeTracks,
    phonemeCount:events.length,
    mappedPhonemes:events.length,
    unmappedPhonemes:0,
    sourceAudioSha256:input.sourceAudioSha256??null,
    alignmentStatus:'INPUT_ALIGNMENT_TRUSTED_NOT_RECOGNIZED',
    limitations:Object.freeze(['NO_AUDIO_DECODING','NO_ASR_OR_FORCED_ALIGNMENT','RULE_BASED_VISeme_MAPPING','NO_FACE_MESH_DEFORMATION'])
  });
}

export function validatePhonemeTimeline(input, options={}) {
  const result=phonemesToVisemeTracks(input,options);
  return Object.freeze({valid:true,phonemeCount:result.phonemeCount,visemeTrackCount:result.visemeTracks.length,durationSeconds:result.durationSeconds,alignmentStatus:result.alignmentStatus});
}
