#!/usr/bin/env node
/**
 * Train the AIVAULT DH-46 acoustic phone model from a DH-39 manifest
 * containing local DH-42 features. No audio upload or external service.
 *
 * Usage:
 * node tools/digital-human/train_dh46_acoustic_model.mjs corpus-with-acoustic.json model.json
 */
import { readFile, writeFile } from "node:fs/promises";
import { trainDH46FromSamples } from "../../digital-human/native-phoneme/dh46-native-acoustic-neural-core.mjs";

const [manifestPath,modelPath]=process.argv.slice(2);
if(!manifestPath||!modelPath){
 console.error("Usage: node tools/digital-human/train_dh46_acoustic_model.mjs corpus-with-acoustic.json model.json");
 process.exitCode=2;
}else{
 const manifest=JSON.parse(await readFile(manifestPath,"utf8"));
 if(!manifest||!Array.isArray(manifest.samples))throw new TypeError("DH39_MANIFEST_SAMPLES_REQUIRED");
 const {model,datasetSummary}=trainDH46FromSamples(manifest.samples,{epochs:30,hiddenSize:64,learningRate:0.01});
 await writeFile(modelPath,JSON.stringify(model,null,2)+"\n","utf8");
 console.log(JSON.stringify({status:"trained",schema:model.schema,architecture:model.architecture,
  training:model.training,datasetSummary}));
}
