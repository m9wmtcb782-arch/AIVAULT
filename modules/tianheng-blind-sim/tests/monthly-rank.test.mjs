import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildMonthlyRankArtifact, MONTHLY_RANK_PATH } from '../tools/build-monthly-rank.mjs';
import { verifyMonthlyRankArtifact, monthlySourceFromRowsFile, monthlyRanking, MONTHLY_RANK_LABEL } from '../src/monthly-rank.mjs';
import { parseMofTaxBudgetCsv } from '../src/parse.mjs';
import { reasonTianheng } from '../src/reason.mjs';
import { buildReport } from '../src/report.mjs';
import { buildReportHtml } from '../src/pdf-report.mjs';
import { decide, decideMonthly, MONTHLY_POLICY } from '../tools/auto-update-weights.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const D = join(ROOT, 'data/national-audit');
const man = JSON.parse(readFileSync(join(D, 'manifest.json'), 'utf8'));
const ma = man.datasets.find((d) => d.id === 'MOF-TAX-BUDGET-ACTUAL-16910');
const mm = man.datasets.find((d) => d.id === 'MOF-TAX-MONTHLY-I2401');
const art = JSON.parse(readFileSync(MONTHLY_RANK_PATH, 'utf8'));
const rawA = readFileSync(join(D, 'raw', ma.original_filename));
const sha = (b) => createHash('sha256').update(b).digest('hex');

function sources() {
  const rows = JSON.parse(readFileSync(join(D, mm.parsed_rows_file), 'utf8'));
  return [
    { source: { source_id: ma.id, content_sha256: sha(rawA), dataset_page: ma.official_page }, parsed: parseMofTaxBudgetCsv(rawA.toString('utf8'), { retrieved_at: ma.downloaded_at }) },
    monthlySourceFromRowsFile(rows, { dataset_page: mm.official_page })
  ];
}
const strip = (r) => { const x = structuredClone(r); delete x.generated_at; delete x.monthly_ranking; return x; };

test('按月排序權重檔可重建（決定性），雜湊驗證與閘門證據正確', () => {
  const b = buildMonthlyRankArtifact();
  assert.equal(b.sha256, art.sha256);
  assert.equal(verifyMonthlyRankArtifact(art), true);
  const bad = structuredClone(art); bad.model.params.b2[0] += 1e-9;
  assert.throws(() => verifyMonthlyRankArtifact(bad), /雜湊/);
  const g = art.gate_evidence;
  assert.equal(g.decision, 'adjust');
  assert.ok(g.validation_auc > g.fixed_pace_rule_validation_auc);
  assert.ok(g.validation_diff_ci[0] > 0);
  assert.match(g.limitation, /未校正/);
});

test('原始檔 SHA-256 與 manifest 一致；列檔指向同一份原始檔', () => {
  assert.equal(sha(rawA), ma.sha256);
  assert.equal(sha(readFileSync(join(D, 'raw', mm.original_filename))), mm.sha256);
  assert.equal(JSON.parse(readFileSync(join(D, mm.parsed_rows_file), 'utf8')).source_sha256, mm.sha256);
});

test('引擎：只有帶入 options.monthly 才產生排序；findings 與固定模式逐字相同', () => {
  const s = sources();
  const a = reasonTianheng(s), b = reasonTianheng(s, { monthly: { artifact: art, sources: s } });
  assert.equal(a.monthly_ranking, undefined);
  assert.deepEqual(strip(b), strip(a));
  const mr = b.monthly_ranking;
  assert.equal(mr.status, 'OK');
  assert.equal(mr.status_tag, 'MODEL_PREDICTION');
  assert.equal(mr.label, MONTHLY_RANK_LABEL);
  assert.equal(mr.model_version_sha256, art.model.sha256);
  assert.equal(mr.artifact_sha256, art.sha256);
  assert.equal(mr.as_of, '115/10');
  assert.equal(mr.items.length, 24);
  assert.ok(mr.items.every((x, i) => x.rank === i + 1 && x.status_tag === 'MODEL_PREDICTION' && (i === 0 || mr.items[i - 1].p >= x.p)));
  assert.equal(mr.items[0].item, '特種貨物及勞務稅');
});

test('按月排序：沒有按月來源時 BLOCKED，不編造', () => {
  const s = sources();
  const r = monthlyRanking([s[0]], art);
  assert.equal(r.status, 'BLOCKED'); assert.deepEqual(r.items, []);
});

test('報告與 PDF 第十六章：寫出排序、模型 SHA、閘門證據與 MODEL_PREDICTION', async () => {
  const s = sources();
  const run = reasonTianheng(s, { monthly: { artifact: art, sources: s } });
  const rep = await buildReport({ sources: s, tianheng: { findings: run.findings, reasoning_steps: run.reasoning_steps, weights: run.weights, early_warning: run.early_warning, monthly_ranking: run.monthly_ranking }, comparison: { results: [], nao_origin: 'TEST_FIXTURE', nao_is_test_fixture: true }, log: [] });
  assert.equal(rep.monthly_ranking.model_version_sha256, art.model.sha256);
  const html = buildReportHtml(rep);
  const ch16 = html.slice(html.indexOf('十六、模型版本'), html.indexOf('十七、限制'));
  assert.match(ch16, /按月年中預警排序/);
  assert.ok(ch16.includes(art.model.sha256));
  assert.ok(ch16.includes(art.sha256));
  assert.match(ch16, /MODEL_PREDICTION/);
  assert.match(ch16, /AUC 0\.9113/);
  assert.match(ch16, /特種貨物及勞務稅/);
  const plain = await buildReport({ sources: s, tianheng: { findings: run.findings, reasoning_steps: run.reasoning_steps }, comparison: { results: [], nao_origin: 'TEST_FIXTURE', nao_is_test_fixture: true }, log: [] });
  assert.equal(plain.monthly_ranking, undefined);
  assert.equal(buildReportHtml(plain).includes('按月年中預警排序'), false);
});

test('自動更新（月度）：資料沒變就跳過；年度 decide 仍跳過；政策是驗證集＋群集 bootstrap', () => {
  const m = decideMonthly({ write: false });
  assert.equal(m.skipped, true); assert.match(m.reason, /沒有變/);
  assert.equal(decide({ write: false }).skipped, true);
  assert.equal(MONTHLY_POLICY.metric, 'auc'); assert.match(MONTHLY_POLICY.bootstrap, /cluster/);
  const st = JSON.parse(readFileSync(join(ROOT, 'modules/tianheng-blind-sim/weights/auto/state.json'), 'utf8'));
  assert.ok(st.last_monthly_key.includes(mm.sha256));
  assert.equal(st.monthly_engine_default, 'tianheng-monthly-rank.v1.json');
});

test('排程工作流程：引用的腳本存在；只有一個 Pages 部署工作流程', () => {
  const wf = readFileSync(join(ROOT, '.github/workflows/national-audit-refresh.yml'), 'utf8');
  for (const p of ['scripts/national-audit/fetch_mof_stats.py', 'scripts/national-audit/validate_tax_monthly.mjs']) {
    assert.ok(wf.includes(p)); assert.ok(existsSync(join(ROOT, p)));
  }
  const files = execFileSync('git', ['ls-files', '.github/workflows'], { cwd: ROOT }).toString().trim().split('\n').concat(['.github/workflows/national-audit-refresh.yml']);
  const pages = [...new Set(files)].filter((f) => /deploy-pages|actions\/deploy-pages/.test(readFileSync(join(ROOT, f), 'utf8')));
  assert.equal(pages.length, 1);
});

test('抓取腳本只接受財政部官方網址', () => {
  const py = `import sys; sys.path.insert(0, ${JSON.stringify(join(ROOT, 'scripts/national-audit'))}); import fetch_mof_stats as f\ntry:\n  f.fetch('https://example.com/x.csv'); print('ACCEPTED')\nexcept ValueError as e: print('REJECTED')\nprint(f.i2401_url(__import__('datetime').datetime(2026,11,29)).startswith(f.HOST))`;
  const out = execFileSync('python3', ['-B', '-c', py]).toString();
  assert.match(out, /REJECTED/); assert.match(out, /True/);
});

test('驗證腳本：按月資料 0 錯誤', () => {
  const out = execFileSync('node', [join(ROOT, 'scripts/national-audit/validate_tax_monthly.mjs')], { cwd: ROOT }).toString();
  const j = JSON.parse(out.trim().split("\n").pop()); assert.equal((j.errors || []).length ?? j.errors, 0); assert.ok(j.item_years_checked > 500);
});

test('網頁追加區：模式選擇與按月排序區塊存在；既有 1–296 行未改', () => {
  const cur = readFileSync(join(ROOT, 'ai-tax-jarvis-command.html'), 'utf8');
  const main = execFileSync('git', ['show', 'origin/main:ai-tax-jarvis-command.html'], { cwd: ROOT }).toString('utf8');
  assert.equal(cur.split('\n').slice(0, 296).join('\n'), main.split('\n').slice(0, 296).join('\n'));
  const add = cur.slice(cur.indexOf('id="thbs-mode-monthly"'));
  for (const id of ['thbs-mode-picks', 'thbs-mode-tradeoff', 'thbs-monthly-table', 'thbs-monthly-reload']) assert.ok(add.includes(`id="${id}"`), id);
  for (const v of ['fixed', 'mutable', 'on_demand', 'recall_priority']) assert.ok(add.includes(`name="thbs-mode" value="${v}"`), v);
  assert.match(add, /value="fixed" checked/);
  assert.match(add, /本區改由倉庫解析檔讀取/);
  assert.match(add, /MODEL_PREDICTION/);
  assert.match(cur, /window\.__thbsReasonOptions/);
  assert.match(cur, /monthly_ranking: run\.monthly_ranking/);
  assert.equal(/console\.log\([^)]*key/i.test(add), false);
});
