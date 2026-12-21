/**
 * DH-53 integration: HPSS decomposition followed by DH-42 spectrum analysis.
 * This reports harmonic-like and transient-like features; it does not identify vocals.
 */
import { analyzeSpectrum } from "./dh42-cpu-spectrum-core.mjs";
import { separateHarmonicPercussiveCpu } from "./dh53-cpu-hpss-preprocessor.mjs";
export function analyzeDH53Pcm({sampleId,audioSha256,pcm,sampleRate,separationOptions={},featureOptions={}}){
 if(typeof sampleId!=="string"||!sampleId.trim())throw new TypeError("DH53_SAMPLE_ID_REQUIRED");
 if(typeof audioSha256!=="string"||!/^[a-f0-9]{64}$/i.test(audioSha256))throw new TypeError("DH53_SOURCE_AUDIO_SHA256_REQUIRED");
 if(!Number.isInteger(sampleRate)||sampleRate<8000||sampleRate>96000)throw new RangeError("DH53_SAMPLE_RATE_INVALID");
 if(!separationOptions||typeof separationOptions!=="object"||Array.isArray(separationOptions)||
    !featureOptions||typeof featureOptions!=="object"||Array.isArray(featureOptions))
  throw new TypeError("DH53_PIPELINE_OPTIONS_INVALID");
 const separation=separateHarmonicPercussiveCpu(pcm,{...separationOptions,sampleRate});
 const sourceAudioSha256=audioSha256.toLowerCase();
 const harmonicFeatures={...analyzeSpectrum(separation.harmonic,{...featureOptions,sampleRate}),sourceAudioSha256};
 const percussiveFeatures={...analyzeSpectrum(separation.percussive,{...featureOptions,sampleRate}),sourceAudioSha256};
 return {
  schemaVersion:"1.0.0",method:"DH53_Hpss_PLUS_DH42_FEATURE_ANALYSIS",
  sampleId,audioSha256:sourceAudioSha256,sourceAudioSha256,sampleRate,durationMs:separation.durationMs,
  separation:{method:separation.method,diagnostics:separation.diagnostics,
   harmonicPcm:separation.harmonic,percussivePcm:separation.percussive},
  features:{harmonicLike:harmonicFeatures,transientLike:percussiveFeatures},
  modelInference:false,voiceIsolation:false,requiresHumanReview:true,
  limitations:["The harmonic-like stem is not a vocal stem; sustained instruments remain.",
   "The transient-like stem may contain consonants and percussion.",
   "No speaker, lyric, phoneme, or accompaniment source identity is inferred."]
 };
}
