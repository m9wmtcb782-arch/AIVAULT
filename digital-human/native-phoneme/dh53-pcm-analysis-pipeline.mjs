/**
 * DH-53 integration: HPSS decomposition followed by DH-42 spectrum analysis.
 * This reports harmonic-like and transient-like features; it does not identify vocals.
 */
import { analyzeSpectrum } from "./dh42-cpu-spectrum-core.mjs";
import { separateHarmonicPercussiveCpu } from "./dh53-cpu-hpss-preprocessor.mjs";
export function analyzeDH53Pcm({sampleId,audioSha256,pcm,sampleRate,separationOptions={},featureOptions={}}){
 if(typeof sampleId!=="string"||!sampleId.trim())throw new TypeError("DH53_SAMPLE_ID_REQUIRED");
 if(typeof audioSha256!=="string"||!/^[a-f0-9]{64}$/i.test(audioSha256))throw new TypeError("DH53_SOURCE_AUDIO_SHA256_REQUIRED");
 const separation=separateHarmonicPercussiveCpu(pcm,{sampleRate,...separationOptions});
 const harmonicFeatures=analyzeSpectrum(separation.harmonic,{sampleRate,...featureOptions});
 const percussiveFeatures=analyzeSpectrum(separation.percussive,{sampleRate,...featureOptions});
 return {
  schemaVersion:"1.0.0",method:"DH53_Hpss_PLUS_DH42_FEATURE_ANALYSIS",
  sampleId,audioSha256,sampleRate,durationMs:separation.durationMs,
  separation:{method:separation.method,diagnostics:separation.diagnostics,
   harmonicPcm:separation.harmonic,percussivePcm:separation.percussive},
  features:{harmonicLike:harmonicFeatures,transientLike:percussiveFeatures},
  modelInference:false,voiceIsolation:false,requiresHumanReview:true,
  limitations:["The harmonic-like stem is not a vocal stem; sustained instruments remain.",
   "The transient-like stem may contain consonants and percussion.",
   "No speaker, lyric, phoneme, or accompaniment source identity is inferred."]
 };
}
