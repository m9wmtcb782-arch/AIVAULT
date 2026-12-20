#!/usr/bin/env node
/**
 * Train ANPE from a user-owned JSON corpus.
 * Usage: node tools/digital-human/train_anpe.mjs corpus.json model.json
 */
import { readFile, writeFile } from "node:fs/promises";
import { trainANPE } from "../../digital-human/anpe-runtime.mjs";

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error("Usage: node tools/digital-human/train_anpe.mjs corpus.json model.json");
  process.exitCode = 2;
} else {
  const corpus = JSON.parse(await readFile(input, "utf8"));
  const model = trainANPE(corpus, { epochs: 24 });
  await writeFile(output, JSON.stringify(model, null, 2) + "\n", "utf8");
  console.log(JSON.stringify({ status: "trained", architecture: model.architecture, ...model.training }));
}
