#!/usr/bin/env node
/** Parse official raw MOF CSV / DGBAS XML into documents the loader can upsert. */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMofTaxBudgetCsv, parseDgbasFinalBriefXml } from '../../modules/tianheng-blind-sim/src/parse.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const AUDIT = join(ROOT, 'data/national-audit');
const man = JSON.parse(readFileSync(join(AUDIT, 'manifest.json'), 'utf8'));

function entry(id) {
  const d = man.datasets.find((x) => x.id === id);
  if (!d) throw new Error('manifest missing ' + id);
  return d;
}

function rawPath(d) {
  const name = d.original_filename || d.filename;
  return join(AUDIT, 'raw', name);
}

const docs = [];
{
  const d = entry('MOF-TAX-BUDGET-ACTUAL-16910');
  const text = readFileSync(rawPath(d), 'utf8');
  const parsed = parseMofTaxBudgetCsv(text, { retrieved_at: d.downloaded_at });
  docs.push({
    id: d.id,
    kind: parsed.kind,
    unit: parsed.unit,
    records: parsed.records,
    source_sha256: d.sha256,
    official_page: d.official_page,
    official_url: d.official_url || d.url,
    table_name: d.name,
    filename: d.original_filename || d.filename,
    fiscal_year: null
  });
}
{
  const d = entry('DGBAS-CENTRAL-FINAL-177589-BRIEF');
  const text = readFileSync(rawPath(d), 'utf8');
  const parsed = parseDgbasFinalBriefXml(text, { retrieved_at: d.downloaded_at });
  docs.push({
    id: d.id,
    kind: parsed.kind,
    unit: parsed.unit,
    records: parsed.records,
    source_sha256: d.sha256,
    official_page: d.official_page,
    official_url: d.official_url || d.url,
    table_name: d.name,
    filename: d.original_filename || d.filename,
    fiscal_year: parsed.records[0]?.fiscal_year || d.year
  });
}
process.stdout.write(JSON.stringify(docs));
