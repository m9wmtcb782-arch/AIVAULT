#!/usr/bin/env node
/**
 * 解析財政部 i2401 按月實徵淨額原始 CSV → data/national-audit/parsed/MOF-TAX-MONTHLY-I2401.rows.json
 * 並產生「提案」SQL（只寫檔，不連資料庫）：data/national-audit/sql/MOF-TAX-MONTHLY-I2401.upsert.sql
 * 「－」保留為缺值，不補 0。
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMonthlyCsv } from '../../modules/adaptive-weights/tasks/tianheng-monthly.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = join(ROOT, 'data/national-audit');
const man = JSON.parse(readFileSync(join(DATA, 'manifest.json'), 'utf8'));
const d = man.datasets.find((x) => x.id === 'MOF-TAX-MONTHLY-I2401');
const raw = readFileSync(join(DATA, 'raw', d.original_filename));
const sha = createHash('sha256').update(raw).digest('hex');
if (sha !== d.sha256) throw new Error('SHA 不符');
const { columns, months } = parseMonthlyCsv(raw.toString('utf8'));
const rows = [];
for (const m of months) for (const c of columns) { const v = m.values[c]; if (v != null) rows.push([m.year, m.month, c, v]); }
const doc = { kind: 'mof-tax-monthly-i2401', dataset_id: d.id, source_sha256: sha, unit: '千元', fields: ['fiscal_year_roc', 'month', 'tax_item', 'actual_net_thousand'], period: [months[0].year + '/' + months[0].month, months.at(-1).year + '/' + months.at(-1).month], months: months.length, tax_items: columns.length, missing_marked_dash_kept_null: months.length * columns.length - rows.length, rows };
writeFileSync(join(DATA, 'parsed/MOF-TAX-MONTHLY-I2401.rows.json'), JSON.stringify(doc) + '\n');
mkdirSync(join(DATA, 'sql'), { recursive: true });
const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
const parts = ['-- 提案（PROPOSED）：未在正式資料庫執行。需先套用 supabase/migrations/20261129180000_national_audit_tax_monthly.sql，人工審閱後才可執行。', `-- 來源：${d.official_url}`, `-- SHA-256：${sha}；${rows.length} 列`, 'begin;'];
for (let i = 0; i < rows.length; i += 500) {
  parts.push('insert into public.national_audit_tax_monthly (dataset_id, fiscal_year, month, tax_item, actual_net_thousand, source_sha256) values');
  parts.push(rows.slice(i, i + 500).map((r) => `(${q(d.id)},${r[0]},${r[1]},${q(r[2])},${r[3]},${q(sha)})`).join(',\n'));
  parts.push('on conflict (dataset_id, fiscal_year, month, tax_item) do update set actual_net_thousand = excluded.actual_net_thousand, source_sha256 = excluded.source_sha256;');
}
parts.push('commit;');
writeFileSync(join(DATA, 'sql/MOF-TAX-MONTHLY-I2401.upsert.sql'), parts.join('\n') + '\n');
console.log(JSON.stringify({ rows: rows.length, months: months.length, tax_items: columns.length, missing: doc.missing_marked_dash_kept_null }));
