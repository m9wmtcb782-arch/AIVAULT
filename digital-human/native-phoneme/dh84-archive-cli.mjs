#!/usr/bin/env node
/**
 * DH-84: offline Node.js CLI for DH-78 -> DH-82 -> DH-83 archive handoff.
 * No network, service credentials, database, or persistent backend access.
 */
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createDh82AuditArchive } from "./dh82-audit-archive.mjs";
import {
  exportDh83PortableArchive,
  importDh83PortableArchive,
  classifyDh83Import
} from "./dh83-portable-archive-transfer.mjs";

const USAGE = `DH-84 offline archive CLI (Node.js 22+)

Create:
  node dh84-archive-cli.mjs create --reviews reviews.json --out archive.dh83.json
    [--adjudications adjudications.json] [--distances distances.json]
    [--exported-at ISO_UTC] [--overwrite]

Verify:
  node dh84-archive-cli.mjs verify --archive archive.dh83.json
    [--expected-root SHA256]

Classify:
  node dh84-archive-cli.mjs classify --existing archive-a.json --incoming archive-b.json

Inputs and outputs stay on the local machine. Create refuses to overwrite unless --overwrite is explicit.
`;
function assert(ok, message) { if (!ok) throw new Error(message); }
function parseArgs(argv) {
  const command = argv[0];
  const options = {};
  for (let i = 1; i < argv.length; i++) {
    const key = argv[i];
    assert(key.startsWith("--"), "Unexpected argument: " + key);
    assert(!Object.hasOwn(options, key), "Duplicate option: " + key);
    if (key === "--overwrite") { options[key] = true; continue; }
    const value = argv[++i];
    assert(value && !value.startsWith("--"), "Missing value for " + key);
    options[key] = value;
  }
  return { command, options };
}
async function readJson(file) {
  let text;
  try { text = await readFile(file, "utf8"); }
  catch (error) { throw new Error("Cannot read " + file + ": " + error.message); }
  try { return JSON.parse(text); }
  catch { throw new Error("Invalid JSON file: " + file); }
}
function listFromDocument(value, keys, label) {
  if (Array.isArray(value)) return value;
  for (const key of keys) if (value && Array.isArray(value[key])) return value[key];
  throw new Error(label + " must be a JSON array or an object containing " + keys.join(" or "));
}
function requireOption(options, key) {
  assert(typeof options[key] === "string" && options[key].trim(), "Required option missing: " + key);
  return options[key];
}
function rejectUnknown(options, allowed) {
  for (const key of Object.keys(options)) assert(allowed.includes(key), "Unsupported option: " + key);
}
async function create(options) {
  rejectUnknown(options, ["--reviews","--out","--adjudications","--distances","--exported-at","--overwrite"]);
  const reviewsPath = resolve(requireOption(options, "--reviews"));
  const outPath = resolve(requireOption(options, "--out"));
  const adjudicationsPath = options["--adjudications"] ? resolve(options["--adjudications"]) : null;
  const distancesPath = options["--distances"] ? resolve(options["--distances"]) : null;
  assert(outPath !== reviewsPath && outPath !== adjudicationsPath && outPath !== distancesPath,
    "Output path must not overwrite an input file");
  const reviewDocument = await readJson(reviewsPath);
  assert(reviewDocument && reviewDocument.schema === "DH78_REVIEW_EVENTS_V1",
    "Reviews file must use schema DH78_REVIEW_EVENTS_V1");
  assert(Array.isArray(reviewDocument.events) && reviewDocument.events.length > 0,
    "Reviews file must contain a non-empty events array");
  const adjudications = adjudicationsPath
    ? listFromDocument(await readJson(adjudicationsPath), ["adjudications","events"], "Adjudications")
    : [];
  const distances = distancesPath
    ? listFromDocument(await readJson(distancesPath), ["distances"], "Distances")
    : [];
  const exportedAt = options["--exported-at"] || reviewDocument.exportedAt;
  const archive = createDh82AuditArchive({
    reviewEvents: reviewDocument.events, adjudications, distances, exportedAt
  });
  const portable = exportDh83PortableArchive(archive);
  try {
    await writeFile(outPath, portable, { encoding:"utf8", flag:options["--overwrite"] ? "w" : "wx" });
  } catch (error) {
    if (error.code === "EEXIST") throw new Error("Output already exists; use --overwrite only if replacement is intended");
    throw error;
  }
  return {
    status:"CREATED", output:outPath, rootHash:archive.integrity.rootHash,
    recordCount:archive.integrity.recordCount, pairCount:archive.dh81Ledger.pairCount,
    exportedPairCount:archive.dh77Export.pairs.length,
    pendingDistanceCount:archive.dh77Export.pendingDistance.length,
    unresolvedPairCount:archive.dh77Export.unresolvedPairs.length
  };
}
async function verify(options) {
  rejectUnknown(options, ["--archive","--expected-root"]);
  const archivePath = requireOption(options, "--archive");
  const serialized = await readFile(archivePath, "utf8");
  const imported = importDh83PortableArchive(serialized, {
    expectedRootHash: options["--expected-root"]
  });
  return {
    status:imported.status, file:resolve(archivePath), byteLength:imported.byteLength,
    payloadSha256:imported.payloadSha256, ...imported.verification
  };
}
async function classify(options) {
  rejectUnknown(options, ["--existing","--incoming"]);
  const existingPath = requireOption(options, "--existing");
  const incomingPath = requireOption(options, "--incoming");
  const [existingText, incomingText] = await Promise.all([
    readFile(existingPath, "utf8"), readFile(incomingPath, "utf8")
  ]);
  const existing = importDh83PortableArchive(existingText).archive;
  const incoming = importDh83PortableArchive(incomingText).archive;
  return {
    ...classifyDh83Import(existing, incoming),
    existingRootHash:existing.integrity.rootHash,
    incomingRootHash:incoming.integrity.rootHash
  };
}
async function main() {
  const { command, options } = parseArgs(process.argv.slice(2));
  if (!command || command === "help" || command === "--help") {
    process.stdout.write(USAGE);
    return;
  }
  let result;
  if (command === "create") result = await create(options);
  else if (command === "verify") result = await verify(options);
  else if (command === "classify") result = await classify(options);
  else throw new Error("Unknown command: " + command + "\\n" + USAGE);
  process.stdout.write(JSON.stringify(result, null, 2) + "\\n");
}
main().catch(error => {
  process.stderr.write(JSON.stringify({ error:error.message }) + "\\n");
  process.exitCode = 1;
});
