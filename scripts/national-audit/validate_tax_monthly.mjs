#!/usr/bin/env node
/** 驗證財政部按月資料：原始檔 SHA＝manifest、列檔 SHA＝原始檔、每年 12 個月合計＝16910 年度實徵（逐項）。不符就失敗（exit 1）。 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMofTaxBudgetCsv } from '../../modules/tianheng-blind-sim/src/parse.mjs';
import { buildMonthlyDataset, parseMonthlyCsv } from '../../modules/adaptive-weights/tasks/tianheng-monthly.mjs';

const DATA = join(resolve(dirname(fileURLToPath(import.meta.url)), '../..'), 'data/national-audit');
const man = JSON.parse(readFileSync(join(DATA, 'manifest.json'), 'utf8'));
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
const ds = buildMonthlyDataset(rawM.toString('utf8'), parseMofTaxBudgetCsv(rawA.toString('utf8'), { retrieved_at: a.downloaded_at }).records);
if (ds.stats.prev_year_mismatch || ds.stats.cur_year_mismatch) errs.push(`月合計與 16910 不符：前一年 ${ds.stats.prev_year_mismatch}、當年 ${ds.stats.cur_year_mismatch}`);
console.log(JSON.stringify({ months: p.months.length, tax_items: p.columns.length, period: [p.months[0], p.months.at(-1)].map((x) => `${x.year}/${x.month}`), rows: rows.rows.length, item_years_checked: ds.stats.cur_year_checked, errors: errs }));
process.exit(errs.length ? 1 : 0);
