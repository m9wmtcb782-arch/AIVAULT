import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync, accessSync, constants } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const AUDIT = join(ROOT, 'data/national-audit');

test('National Audit 倉庫：manifest 與原始檔 SHA-256 一致且原始檔不可寫', () => {
  const manifest = JSON.parse(readFileSync(join(AUDIT, 'manifest.json'), 'utf8'));
  assert.equal(manifest.name, 'National Audit Public Dataset Repository');
  assert.ok(manifest.datasets.length >= 7);
  for (const d of manifest.datasets) {
    for (const field of ['name', 'agency', 'official_url', 'period', 'downloaded_at', 'original_filename', 'format', 'sha256', 'category', 'parseable', 'simulated', 'version']) {
      assert.ok(field in d, `missing ${field} on ${d.id}`);
    }
    const raw = join(AUDIT, 'raw', d.original_filename);
    const buf = readFileSync(raw);
    const sha = createHash('sha256').update(buf).digest('hex');
    assert.equal(sha, d.sha256, d.id);
    assert.equal(statSync(raw).size, d.bytes);
    assert.throws(() => accessSync(raw, constants.W_OK));
    assert.equal(d.parseable, true);
    if (d.parsed_file) assert.ok(statSync(join(AUDIT, d.parsed_file)).isFile());
  }
});

test('已產生的 17 章繁中 PDF 可被 pdftotext 讀出且含必要章節', () => {
  const pdf = join(AUDIT, 'reports/tianheng-blind-sim-report.pdf');
  assert.ok(statSync(pdf).size > 50_000);
  const r = spawnSync('pdftotext', ['-enc', 'UTF-8', pdf, '-'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  const t = r.stdout;
  const chapters = ['一、封面、報告編號、生成時間', '二、目的與範圍', '三、資料來源、年度、網址', '四、原始檔清單與 SHA-256', '五、天衡的結果', '六、審計部 AI 的結果', '七、交叉比對結果', '八、雙方共同發現', '九、只有天衡發現', '十、只有審計部 AI 發現', '十一、重大差異', '十二、漏查、誤判與資料不足', '十三、風險分級圖表', '十四、重大案件的證據與引用', '十五、改善建議與人工覆核清單', '十六、模型版本、參數、執行紀錄', '十七、限制與免責聲明'];
  for (const c of chapters) assert.ok(t.includes(c), c);
  assert.ok(t.includes('測試模型'));
  assert.ok(t.includes('BLOCKED'));
  assert.ok(t.includes('SHA-256'));
  assert.ok(t.replace(/\s/g, '').length > 4000);
  assert.equal(t.includes('\ufffd'), false);
});

test('114 年總決算審定彙總：解析列與官方 PDF 原文相符', () => {
  const pdf = join(AUDIT, 'raw/NAO-114-各級政府總決算修正及審定數額彙總.pdf');
  const parsed = JSON.parse(readFileSync(join(AUDIT, 'parsed/NAO-114-各級政府總決算修正及審定數額彙總.json'), 'utf8'));
  assert.equal(parsed.sha256, 'ac80d0344d5843152ab66721919a1a14e6b02cc6262d8a7a5e68461a39398f95');
  assert.equal(parsed.record_count, 24);
  const central = parsed.records.find((r) => r.government === '中央');
  assert.equal(central.revenue_audited, 3179601069573);
  assert.equal(central.expenditure_audited, 2933211941962);
  assert.equal(central.balance_audited, 246389127611);
  assert.equal(central.budget, null);
  const r = spawnSync('pdftotext', ['-enc', 'UTF-8', '-layout', pdf, '-'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /3,179,601,069,573/);
  assert.match(r.stdout, /2,933,211,941,962/);
  assert.match(r.stdout, /246,389,127,611/);
  const sha = createHash('sha256').update(readFileSync(pdf)).digest('hex');
  assert.equal(sha, parsed.sha256);
});
