/**
 * DH-45 — rights-gated, leakage-aware evaluation for the AIVAULT native pronunciation model.
 * Held-out samples must be separately reviewed and explicitly permitted for evaluation.
 */
import { validateCorpusManifest } from "./dh39-corpus-schema.mjs";
import { inferDH44, DH44_MODEL_SCHEMA } from "./dh44-native-pronunciation-model.mjs";
import { parsePinyinSyllable } from "./dh37-native-phoneme-core.mjs";

const HAN=/^\p{Script=Han}$/u;
const charsOf=text=>Array.from(String(text).normalize("NFC"));

function evaluateExamples(model,examples){
  if(!model||model.schema!==DH44_MODEL_SCHEMA)throw new TypeError("valid DH-44 model required");
  if(!Array.isArray(examples)||!examples.length)throw new TypeError("non-empty held-out examples required");
  const trainedIds=new Set(model.training?.sourceSampleIds??[]);
  const trainedHashes=new Set(model.training?.sourceAudioSha256??[]);
  const seenIds=new Set(),seenHashes=new Set();
  let total=0,correct=0,unresolved=0,exactSentences=0;
  const confusion=Object.create(null),perCharacter=Object.create(null),speakerIds=new Set();
  for(let rowIndex=0;rowIndex<examples.length;rowIndex++){
    const row=examples[rowIndex];
    if(typeof row.sourceSampleId!=="string"||!row.sourceSampleId.trim())throw new TypeError("held-out example "+rowIndex+" requires sourceSampleId");
    if(trainedIds.has(row.sourceSampleId))throw new Error("evaluation leakage: sample "+row.sourceSampleId+" was used for training");
    if(seenIds.has(row.sourceSampleId))throw new Error("duplicate held-out sample: "+row.sourceSampleId);
    seenIds.add(row.sourceSampleId);
    if(typeof row.sourceAudioSha256!=="string"||! /^[a-f0-9]{64}$/i.test(row.sourceAudioSha256))throw new TypeError("held-out example "+rowIndex+" requires sourceAudioSha256");
    if(trainedHashes.has(row.sourceAudioSha256))throw new Error("evaluation leakage: audio hash was used for training");
    if(seenHashes.has(row.sourceAudioSha256))throw new Error("duplicate held-out audio hash");
    seenHashes.add(row.sourceAudioSha256);
    if(row.speakerId)speakerIds.add(row.speakerId);
    const chars=charsOf(row.text),gold=row.pronunciations;
    if(!chars.length||!Array.isArray(gold)||chars.length!==gold.length)throw new RangeError("held-out example "+rowIndex+" requires one gold Pinyin label per character");
    for(let i=0;i<gold.length;i++){
      if(!HAN.test(chars[i])||!parsePinyinSyllable(gold[i]).ok)throw new TypeError("invalid Han/Pinyin label at example "+rowIndex+", unit "+i);
    }
    const predicted=inferDH44(model,row.text).tokens;
    let sentenceCorrect=true;
    for(let i=0;i<chars.length;i++){
      const actual=gold[i],guess=predicted[i]?.pinyin??"<UNRESOLVED>";
      total++;
      if(guess===actual)correct++;else sentenceCorrect=false;
      if(guess==="<UNRESOLVED>")unresolved++;
      (confusion[actual]??=Object.create(null))[guess]=(confusion[actual]?.[guess]??0)+1;
      const stat=perCharacter[chars[i]]??={total:0,correct:0,unresolved:0};
      stat.total++;if(guess===actual)stat.correct++;if(guess==="<UNRESOLVED>")stat.unresolved++;
    }
    if(sentenceCorrect)exactSentences++;
  }
  const perCharacterResult={};
  for(const [char,stat] of Object.entries(perCharacter).sort(([a],[b])=>a.localeCompare(b)))perCharacterResult[char]={...stat,accuracy:stat.correct/stat.total};
  const confusionResult={};
  for(const [gold,counts] of Object.entries(confusion).sort(([a],[b])=>a.localeCompare(b)))confusionResult[gold]=Object.fromEntries(Object.entries(counts).sort(([a],[b])=>a.localeCompare(b)));
  // DH-44 intentionally omits speaker identifiers from model artifacts.
  // Without an independently supplied training-speaker manifest, overlap cannot be computed.
  return {
    schema:"aivault.dh45.evaluation.v2",modelSchema:model.schema,
    examples:examples.length,totalCharacters:total,correctCharacters:correct,
    characterAccuracy:total?correct/total:0,
    exactSentenceAccuracy:examples.length?exactSentences/examples.length:0,
    exactSentences,unresolvedCharacters:unresolved,
    leakageCheck:"PASSED_SAMPLE_AND_AUDIO_HASH_DISJOINTNESS",
    speakerOverlap:null,
    speakerOverlapStatus:"NOT_CHECKED_MODEL_OMITS_SPEAKER_IDENTIFIERS",
    speakerIndependent:null,
    speakerIndependenceStatus:"NOT_VERIFIED_MODEL_DOES_NOT_RETAIN_SPEAKER_IDENTIFIERS",
    perCharacter:perCharacterResult,confusion:confusionResult
  };
}

/**
 * The only public evaluation entry point compiles a DH-39 manifest.
 * Samples must be approved, consented, and explicitly scoped for evaluation.
 */
export function evaluateDH45FromManifest(model,manifest){
  const checked=validateCorpusManifest(manifest);
  if(!checked.ok){const error=new Error("DH-39 held-out manifest validation failed; evaluation refused");error.validation=checked;throw error}
  const examples=[],rejected=[];
  for(const sample of manifest.samples){
    if(sample.annotation.status!=="approved"){rejected.push({sampleId:sample.sampleId,reason:"NOT_APPROVED"});continue}
    if(sample.rights.consentConfirmed!==true||!String(sample.rights.usageScope).toLowerCase().includes("evaluation")){
      rejected.push({sampleId:sample.sampleId,reason:"EVALUATION_RIGHTS_OR_CONSENT_MISSING"});continue;
    }
    const chars=charsOf(sample.transcript.text),units=sample.annotation.units;
    if(chars.length!==units.length)throw new Error("Sample "+sample.sampleId+": evaluation requires one reviewed unit per Han character");
    const pronunciations=[];
    for(let i=0;i<chars.length;i++){
      if(!HAN.test(chars[i]))throw new Error("Sample "+sample.sampleId+": evaluation text must contain Han characters only");
      const unit=units[i];
      if(unit.text.normalize("NFC")!==chars[i])throw new Error("Sample "+sample.sampleId+": annotation text mismatch at unit "+i);
      const base=String(unit.pinyin??"").trim().toLowerCase().replace(/u:/g,"ü");
      const syllable=base+String(unit.tone);
      if(!parsePinyinSyllable(syllable).ok)throw new Error("Sample "+sample.sampleId+": invalid reviewed Pinyin at unit "+i);
      pronunciations.push(syllable);
    }
    examples.push({text:sample.transcript.text,pronunciations,sourceSampleId:sample.sampleId,
      sourceAudioSha256:sample.audio.sha256,speakerId:sample.recording.speakerId});
  }
  if(!examples.length)throw new Error("No approved, consented, evaluation-scoped held-out samples are available");
  const report=evaluateExamples(model,examples);
  return {...report,rejectedSamples:rejected,rightsGate:"DH39_APPROVED_EVALUATION_SCOPE"};
}
