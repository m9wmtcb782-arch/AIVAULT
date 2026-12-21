#!/usr/bin/env node
/**
 * Train the AIVAULT DH-46 CPU acoustic model.
 * Input JSON: { "samples": [DH-39 samples extended with local DH-42 acoustic features] }
 * Usage: node tools/digital-human/train_dh46_acoustic.mjs samples-with-features.json model.json
 */
import { readFile, writeFile } from "node:fs/promises";
import { compileDH46FrameDataset, trainDH46 } from "../../digital-human/native-phoneme/dh46-native-acoustic-neural-core.mjs";

const [input,output]=process.argv.slice(2);
if(!input||!output){
  console.error("Usage: node tools/digital-human/train_dh46_acoustic.mjs samples-with-features.json model.json");
  process.exitCode=2;
}else{
  const payload=JSON.parse(await readFile(input,"utf8"));
  const dataset=compileDH46FrameDataset(payload.samples,{contextRadius:2});
  const model=trainDH46(dataset,{epochs:30,hiddenSize:64,learningRate:.01});
  await writeFile(output,JSON.stringify(model,null,2)+"\n","utf8");
  console.log(JSON.stringify({status:"trained",architecture:model.architecture,
    training:model.training,classes:model.classes,featureSize:model.inputSize,
    melBins:model.melBins,contextRadius:model.contextRadius,
    rejectedSamples:dataset.rejectedSamples}));
}
