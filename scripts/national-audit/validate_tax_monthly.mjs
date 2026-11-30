#!/usr/bin/env node
/**
 * 手動、離線驗證財政部按月快照（110/1–115/10）：原始檔 SHA＝manifest、列檔 SHA＝原始檔、
 * 快照內每個完整年度（110–114）每個稅目 12 個月合計＝16910 年度實徵。不符就失敗（exit 1）。不連網。
 * 加 --write 時把核對結果寫進 manifest 的 reconciliation 欄。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMofTaxBudgetCsv } from '../../modules/tianheng-blind-sim/src/parse.mjs';
import { parseMonthlyCsv, ALIASES } from '../../modules/adaptive-weights/tasks/tianheng-monthly.mjs';

const DATA = join(resolve(dirname(fileURLToPath(import.meta.url)), '../..'), 'data/national-audit');
const manPath = join(DATA, 'manifest.json');
const man = JSON.parse(readFileSync(manPath, 'utf8'));
const get = (id) => man.datasets.find((d) => d.id === id);
const errs = [];
const m = get('MOF-TAX-MONTHLY-I2401'), a = get('MOF-TAX-BUDGET-ACTUAL-16910');
const rawM = readFileSync(join(DATA, 'raw', m.original_filename)), rawA = readFileSync(join(DATA, 'raw', a.original_filename));
const sha = (b) => createHash('sha256').update(b).digest('hex');
if (sha(rawM) !== m.sha256) errs.push('i2401 原始檔 SHA 與 manifest 不符');
if (sha(rawA) !== a.sha256) errs.push('16910 原始檔 SHA 與 manifest 不符');
if (!/^https:\/\/web02\.mof\.gov\.tw\//.test(m.official_url)) errs.push('i2401 不是財政部官方網址');
const rows = JSON.parse(readFileSync(join(DATA, m.parsed_rows_file), 'utf8'));
if (rows.source_sha256 !== m.sha256) errs.push('列檔 source_sha256 與原始檔不符（請重跑 parse_tax_monthly.mjs）');
if (rows.rows.length !== m.parsed_record_count) errs.push(`列數 ${rows.rows.length} ≠ manifest ${m.parsed_record_count}`);
const p = parseMonthlyCsv(rawM.toString('utf8'));
const ann = parseMofTaxBudgetCsv(rawA.toString('utf8'), { retrieved_at: a.downloaded_at }).records;
const M = new Map(p.months.map((r) => [`${r.year}|${r.month}`, r.values]));
const years = [...new Set(p.months.map((r) => r.year))].filter((y) => M.has(`${y}|12`) && M.has(`${y}|1`));
let checked = 0, matched = 0; const mismatches = [], no_column = new Set();
for (let r of ann) {
  const fy = Number(r.fiscal_year); if (!years.includes(fy) || r.actual_thousand == null) continue;
  const cands = (ALIASES[r.item] || [r.item]).filter((c) => p.columns.includes(c));
  if (!cands.length) { no_column.add(r.item); continue; }
  checked++; r = { ...r, fiscal_year: fy };
  const ok = cands.some((c) => { let s = 0; for (let k = 1; k <= 12; k++) s += M.get(`${r.fiscal_year}|${k}`)[c] ?? 0; return Math.abs(s - r.actual_thousand) <= 1; });
  if (ok) matched++; else mismatches.push(`${r.fiscal_year}|${r.item}`);
}
if (mismatches.length) errs.push(`月合計與 16910 不符：${mismatches.join('、')}`);
const reconciliation = { against: 'MOF-TAX-BUDGET-ACTUAL-16910', against_sha256: a.sha256, years: [years[0], years.at(-1)], item_years_checked: checked, matched, mismatches, tolerance_thousand: 1, items_without_monthly_column: [...no_column], note: '每個完整年度 12 個月合計＝16910 年度實徵淨額（營業稅對應「營業稅(未指定用途)」）。115 年未滿 12 個月不核對。' };
if (process.argv.includes('--write')) { m.reconciliation = reconciliation; writeFileSync(manPath, JSON.stringify(man, null, 2) + '\n'); }
console.log(JSON.stringify({ months: p.months.length, tax_items: p.columns.length, period: [p.months[0], p.months.at(-1)].map((x) => `${x.year}/${x.month}`), rows: rows.rows.length, reconciliation, errors: errs }));
process.exit(errs.length ? 1 : 0);
