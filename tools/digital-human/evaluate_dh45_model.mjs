#!/usr/bin/env node
/**
 * Evaluate a DH-44 model against a rights-cleared DH-39 held-out manifest.
 * Usage: node tools/digital-human/evaluate_dh45_model.mjs model.json heldout-manifest.json report.json
 */
import { readFile, writeFile } from "node:fs/promises";
import { evaluateDH45FromManifest } from "../../digital-human/native-phoneme/dh45-native-model-evaluation.mjs";

const [modelPath,heldoutPath,reportPath]=process.argv.slice(2);
if(!modelPath||!heldoutPath||!reportPath){
 console.error("Usage: node tools/digital-human/evaluate_dh45_model.mjs model.json heldout-manifest.json report.json");
 process.exitCode=2;
}else{
 const model=JSON.parse(await readFile(modelPath,"utf8"));
 const manifest=JSON.parse(await readFile(heldoutPath,"utf8"));
 const report=evaluateDH45FromManifest(model,manifest);
 await writeFile(reportPath,JSON.stringify(report,null,2)+"\n","utf8");
 console.log(JSON.stringify({status:"evaluated",characterAccuracy:report.characterAccuracy,
  exactSentenceAccuracy:report.exactSentenceAccuracy,examples:report.examples,
  totalCharacters:report.totalCharacters,unresolvedCharacters:report.unresolvedCharacters,
  leakageCheck:report.leakageCheck,speakerIndependent:report.speakerIndependent,
  rejectedSamples:report.rejectedSamples}));
}
