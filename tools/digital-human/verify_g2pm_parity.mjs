#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { loadG2pmConvertedAssets } from '../../digital-human/g2pm-asset-loader.mjs';

const [assetsPath, referencePath] = process.argv.slice(2);
if (!assetsPath || !referencePath) {
  process.stderr.write('Usage: node tools/digital-human/verify_g2pm_parity.mjs <converted-assets.json> <official-reference.json>\\n');
  process.exit(2);
}

const EXPECTED_SOURCE = '30f71c4bcb62d9ffef80fb598cce942faea682d9';
const EXPECTED_ASSETS = {
  'char2idx.pkl': '6a13d290353ebcec0950ecd6c5c2d7579177f0d1',
  'class2idx.pkl': '336e8a419d8d86e9df33d8780834ecb0818d15de',
  'digest_cedict.pkl': '7a5e07fd35f556ab037335d3fd6c32555f66f1d8',
  'np_ckpt.pkl': 'ea8198781ee8c6dc589720fcd7048729a41def43'
};

const [assetsText, referenceText] = await Promise.all([
  readFile(assetsPath, 'utf8'),
  readFile(referencePath, 'utf8')
]);
const loaded = loadG2pmConvertedAssets(JSON.parse(assetsText));
const reference = JSON.parse(referenceText);
if (reference.schemaVersion !== 1 ||
    reference.upstreamRevision !== loaded.metadata.upstreamRevision ||
    !Array.isArray(reference.results) || reference.results.length === 0) {
  throw new Error('Official reference schema or upstream revision mismatch');
}
const provenance = reference.upstreamProvenance;
if (!provenance || provenance.source?.gitBlobSha1 !== EXPECTED_SOURCE ||
    !provenance.assets || Object.keys(provenance.assets).length !== 4) {
  throw new Error('Official oracle provenance is missing or does not match pinned source');
}
for (const [name, expectedSha] of Object.entries(EXPECTED_ASSETS)) {
  if (provenance.assets[name]?.gitBlobSha1 !== expectedSha) {
    throw new Error('Official oracle asset provenance mismatch: ' + name);
  }
}

let mismatches = 0;
for (const row of reference.results) {
  if (typeof row.text !== 'string' || !Array.isArray(row.output) ||
      typeof row.tone !== 'boolean' || typeof row.charSplit !== 'boolean') {
    throw new Error('Malformed reference row');
  }
  const actual = loaded.runtime.convert(row.text, {
    tone: row.tone,
    charSplit: row.charSplit
  });
  const expected = row.output;
  const limit = Math.max(actual.length, expected.length);
  let first = -1;
  for (let i = 0; i < limit; i++) {
    if (actual[i] !== expected[i]) { first = i; break; }
  }
  if (first !== -1) {
    mismatches++;
    process.stdout.write(JSON.stringify({
      status: 'MISMATCH',
      text: row.text,
      firstMismatchIndex: first,
      expected: expected[first] ?? null,
      actual: actual[first] ?? null,
      expectedLength: expected.length,
      actualLength: actual.length
    }) + '\\n');
  }
}

const matched = mismatches === 0;
const weightsVerified = loaded.metadata.weightsVerified === true;
const status = !matched ? 'FAIL' : weightsVerified ? 'PASS' : 'MATCH_UNVERIFIED_WEIGHTS';
const result = {
  status,
  cases: reference.results.length,
  mismatches,
  upstreamRevision: reference.upstreamRevision,
  upstreamSourceGitBlobSha1: provenance.source.gitBlobSha1,
  weightsVerified
};
process.stdout.write(JSON.stringify(result, null, 2) + '\\n');
if (!matched) process.exitCode = 1;
else if (!weightsVerified) process.exitCode = 2;
