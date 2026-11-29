import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync, readdirSync } from 'node:fs';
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
    // 原始檔「不可改寫」由 SHA-256 與 git 追蹤保證；檔案系統唯讀權限不會被 git 保存，
    // 新 clone 一定是可寫的，所以不能拿 W_OK 當測試條件（之前在全新 checkout 會失敗）。
    const tracked = spawnSync('git', ['ls-files', '--error-unmatch', join('data/national-audit/raw', d.original_filename)], { cwd: ROOT, encoding: 'utf8' });
    if (tracked.status === 0) {
      const dirty = spawnSync('git', ['diff', '--quiet', 'HEAD', '--', join('data/national-audit/raw', d.original_filename)], { cwd: ROOT });
      assert.equal(dirty.status, 0, `原始檔被改過：${d.original_filename}`);
    }
    assert.equal(d.parseable, true);
    if (d.parsed_file) assert.ok(statSync(join(AUDIT, d.parsed_file)).isFile());
  }
});


test('每個解析列的 source_sha256 都存在於 manifest 來源檔指紋', () => {
  const manifest = JSON.parse(readFileSync(join(AUDIT, 'manifest.json'), 'utf8'));
  const shas = new Set((manifest.datasets || []).map((d) => String(d.sha256 || '').toLowerCase()).filter(Boolean));
  assert.ok(shas.size >= 1);
  const files = readdirSync(join(AUDIT, 'parsed'), { recursive: true }).filter((n) => String(n).endsWith('.json') && !String(n).endsWith('.meta.json'));
  let rows = 0;
  for (const rel of files) {
    const doc = JSON.parse(readFileSync(join(AUDIT, 'parsed', rel), 'utf8'));
    const recs = Array.isArray(doc.records) ? doc.records : [];
    recs.forEach((r, i) => {
      if (!r || typeof r !== 'object') return;
      const sha = String(r.source_sha256 || '').toLowerCase();
      assert.ok(/^[0-9a-f]{64}$/.test(sha), `${rel} 第 ${i + 1} 列缺少有效 source_sha256`);
      assert.ok(shas.has(sha), `${rel} 第 ${i + 1} 列 source_sha256 對不到 manifest：${sha}`);
      rows++;
    });
  }
  assert.ok(rows >= 12, `應檢查到 #98 等解析列，實際 ${rows}`);
});

test('已產生的繁中 PDF 每頁皆有測試／示範標示，並含正式產生器章節', () => {
  const pdf = join(AUDIT, 'reports/tianheng-blind-sim-report.pdf');
  assert.ok(statSync(pdf).size > 50_000);
  const info = spawnSync('pdfinfo', [pdf], { encoding: 'utf8' });
  assert.equal(info.status, 0);
  const pages = Number((info.stdout.match(/Pages:\s+(\d+)/) || [])[1]);
  assert.ok(pages >= 6, 'pages=' + pages);
  for (let i = 1; i <= pages; i++) {
    const r = spawnSync('pdftotext', ['-enc', 'UTF-8', '-f', String(i), '-l', String(i), pdf, '-'], { encoding: 'utf8' });
    assert.equal(r.status, 0, 'pdftotext page ' + i);
    assert.match(r.stdout, /測試模型|EXAMPLE／測試資料|示範資料/, '第 ' + i + ' 頁缺少測試／示範標示');
    assert.equal(r.stdout.includes('\ufffd'), false);
  }
  const all = spawnSync('pdftotext', ['-enc', 'UTF-8', pdf, '-'], { encoding: 'utf8' });
  assert.equal(all.status, 0);
  const text = all.stdout;
  const chapters = ['封面、編號與時間', '目的與範圍', '資料來源與 SHA-256', '天衡的結果', '審計部 AI 的結果', '五類比對結果', '漏查與誤判', '風險圖表', '重大案件的證據', '建議與人工覆核清單', '模型、參數與紀錄', '限制與免責'];
  for (const c of chapters) assert.ok(text.includes(c), c);
  assert.ok(text.includes('測試模型'));
  assert.ok(text.includes('BLOCKED'));
  assert.ok(text.includes('SHA-256'));
  assert.ok(text.replace(/\s/g, '').length > 4000);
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
