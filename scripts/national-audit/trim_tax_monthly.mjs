#!/usr/bin/env node
/**
 * 手動、離線：把財政部 i2401 按月原始 CSV（全期 90/1–115/10）裁成使用者選定的近 5 年快照 110/1–115/10。
 * 使用者 2026-11-29 選擇：考量後端資料容量，只保留近幾年。原始行逐位元組保留（只刪除範圍外的月份行），可對照原始檔驗證。
 * 用法：node scripts/national-audit/trim_tax_monthly.mjs <全期原始 CSV 路徑>
 * 不連網、不連資料庫。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const WINDOW = Object.freeze({ from: [110, 1], to: [115, 10] });
export const ORIGINAL = Object.freeze({ sha256: '3334fc380146ff16d65432514ac0f461489171e14e8c0b313382496025377b20', bytes: 112639, period: '民國90年1月至115年10月', months: 310, commit: '0ede8003755ef4ad7b5c5dd82403802e9eaf6c4e' });
const sha = (b) => createHash('sha256').update(b).digest('hex');

export function trim(buf) {
  if (sha(buf) !== ORIGINAL.sha256) throw new Error('不是原始全期檔（SHA-256 不符）');
  const text = buf.toString('utf8'); const lines = text.split('\r\n');
  const keep = lines.filter((l, i) => {
    if (i === 0 || l === '') return true;
    const m = /^"(\d+)年\s*(\d+)月"/.exec(l); if (!m) throw new Error('無法解析：' + l.slice(0, 20));
    const k = Number(m[1]) * 100 + Number(m[2]);
    return k >= WINDOW.from[0] * 100 + WINDOW.from[1] && k <= WINDOW.to[0] * 100 + WINDOW.to[1];
  });
  return Buffer.from(keep.join('\r\n'), 'utf8');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const out = trim(readFileSync(process.argv[2]));
  writeFileSync(join(ROOT, 'data/national-audit/raw/MOF-TAX-MONTHLY-I2401.csv'), out);
  console.log(JSON.stringify({ bytes: out.length, sha256: sha(out) }));
}
