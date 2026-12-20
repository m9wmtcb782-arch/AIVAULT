#!/usr/bin/env node
/**
 * Train the AIVAULT DH-41 model from an approved DH-39 corpus manifest.
 * Usage: node tools/digital-human/train_dh41_anpe.mjs corpus-manifest.json model.json
 */
import { readFile, writeFile } from "node:fs/promises";
import { compileDH41Corpus, trainDH41 } from "../../digital-human/native-phoneme/dh41-anpe-training.mjs";

const [input,output]=process.argv.slice(2);
if(!input||!output){
  console.error("Usage: node tools/digital-human/train_dh41_anpe.mjs corpus-manifest.json model.json");
  process.exitCode=2;
}else{
  const manifest=JSON.parse(await readFile(input,"utf8"));
  const compiled=compileDH41Corpus(manifest);
  const model=trainDH41(compiled.examples,{epochs:24});
  await writeFile(output,JSON.stringify(model,null,2)+"\n","utf8");
  console.log(JSON.stringify({status:"trained",architecture:model.architecture,...model.training,
    rejectedSamples:compiled.rejectedSamples}));
}
