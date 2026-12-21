/**
 * DH-45 — Deterministic held-out evaluation for AIVAULT native phonetic models.
 * Caller must provide separately collected, reviewed evaluation examples.
 */
import { inferDH44, DH44_MODEL_SCHEMA } from "./dh44-native-pronunciation-model.mjs";
import { parsePinyinSyllable } from "./dh37-native-phoneme-core.mjs";

function charsOf(text){return Array.from(String(text).normalize("NFC"));}
function sortedObject(value){
  return Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)));
}

export function evaluateDH45(model,examples){
  if(!model||model.schema!==DH44_MODEL_SCHEMA) throw new TypeError("valid DH-44 model required");
  if(!Array.isArray(examples)||!examples.length) throw new TypeError("non-empty held-out examples required");
  const trainedIds=new Set(model.training?.sourceSampleIds??[]);
  const seenIds=new Set();
  let total=0,correct=0,unresolved=0,exactSentences=0;
  const confusion=Object.create(null),perCharacter=Object.create(null);
  for(let rowIndex=0;rowIndex<examples.length;rowIndex++){
    const row=examples[rowIndex];
    if(typeof row.sourceSampleId!=="string"||!row.sourceSampleId.trim()){
      throw new TypeError("held-out example "+rowIndex+" requires sourceSampleId");
    }
    if(trainedIds.has(row.sourceSampleId)) throw new Error("evaluation leakage: sample "+row.sourceSampleId+" was used for training");
    if(seenIds.has(row.sourceSampleId)) throw new Error("duplicate held-out sample: "+row.sourceSampleId);
    seenIds.add(row.sourceSampleId);
    const chars=charsOf(row.text),gold=row.pronunciations;
    if(!chars.length||!Array.isArray(gold)||chars.length!==gold.length) throw new RangeError("held-out example "+rowIndex+" requires one gold Pinyin label per character");
    for(let i=0;i<gold.length;i++) if(!parsePinyinSyllable(gold[i]).ok) throw new TypeError("invalid gold Pinyin label at example "+rowIndex+", unit "+i);
    const predicted=inferDH44(model,row.text).tokens;
    let sentenceCorrect=true;
    for(let i=0;i<chars.length;i++){
      const actual=gold[i],guess=predicted[i]?.pinyin??"<UNRESOLVED>";
      total++;
      if(guess===actual) correct++; else sentenceCorrect=false;
      if(guess==="<UNRESOLVED>") unresolved++;
      (confusion[actual]??=Object.create(null))[guess]=(confusion[actual]?.[guess]??0)+1;
      const stat=perCharacter[chars[i]]??={total:0,correct:0,unresolved:0};
      stat.total++;
      if(guess===actual) stat.correct++;
      if(guess==="<UNRESOLVED>") stat.unresolved++;
    }
    if(sentenceCorrect) exactSentences++;
  }
  const perCharacterResult={};
  for(const [char,stat] of Object.entries(perCharacter).sort(([a],[b])=>a.localeCompare(b))){
    perCharacterResult[char]={...stat,accuracy:stat.correct/stat.total};
  }
  const confusionResult={};
  for(const [gold,counts] of Object.entries(confusion).sort(([a],[b])=>a.localeCompare(b))){
    confusionResult[gold]=sortedObject(counts);
  }
  return {
    schema:"aivault.dh45.evaluation.v1",
    modelSchema:model.schema,
    examples:examples.length,totalCharacters:total,correctCharacters:correct,
    characterAccuracy:total?correct/total:0,
    exactSentenceAccuracy:examples.length?exactSentences/examples.length:0,
    exactSentences,unresolvedCharacters:unresolved,
    leakageCheck:"PASSED_DISJOINT_SAMPLE_IDS",
    perCharacter:perCharacterResult,
    confusion:confusionResult
  };
}
