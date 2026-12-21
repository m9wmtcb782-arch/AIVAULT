#!/usr/bin/env node
/**
 * Evaluate a DH-46 acoustic model against a DH-39 held-out manifest.
 * Usage: node tools/digital-human/evaluate_dh47_acoustic_model.mjs model.json heldout-manifest.json report.json
 */
import { readFile, writeFile } from "node:fs/promises";
import { evaluateDH47AcousticModel } from "../../digital-human/native-phoneme/dh47-acoustic-model-evaluation.mjs";

const [modelPath,manifestPath,reportPath]=process.argv.slice(2);
if(!modelPath||!manifestPath||!reportPath){
 console.error("Usage: node tools/digital-human/evaluate_dh47_acoustic_model.mjs model.json heldout-manifest.json report.json");
 process.exitCode=2;
}else{
 const model=JSON.parse(await readFile(modelPath,"utf8"));
 const manifest=JSON.parse(await readFile(manifestPath,"utf8"));
 if(!manifest||!Array.isArray(manifest.samples))throw new TypeError("DH39_MANIFEST_SAMPLES_REQUIRED");
 const report=evaluateDH47AcousticModel(model,manifest.samples);
 await writeFile(reportPath,JSON.stringify(report,null,2)+"\n","utf8");
 console.log(JSON.stringify({status:"evaluated",frameAccuracy:report.frameAccuracy,
  acceptedFrameAccuracy:report.acceptedFrameAccuracy,coverage:report.coverage,
  exactSampleAccuracy:report.exactSampleAccuracy,samples:report.samples,
  totalFrames:report.totalFrames,rejectedFrames:report.rejectedFrames,
  leakageCheck:report.leakageCheck}));
}
