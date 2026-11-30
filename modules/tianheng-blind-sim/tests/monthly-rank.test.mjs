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
import { decide } from '../tools/auto-update-weights.mjs';
import { trim, ORIGINAL, WINDOW } from '../../../scripts/national-audit/trim_tax_monthly.mjs';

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
  assert.equal(art.data_window, '110/1–115/10');
  assert.deepEqual([g.validation_years[0], g.test_years[0]], [113, 114]);
  assert.match(g.limitation, /包含 0/);
  assert.ok(MONTHLY_RANK_PATH.endsWith('tianheng-monthly-rank.v2.json'));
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
  assert.ok(mr.label.startsWith(MONTHLY_RANK_LABEL)); assert.match(mr.label, /110\/1–115\/10/);
  assert.equal(mr.model_version_sha256, art.model.sha256);
  assert.equal(mr.artifact_sha256, art.sha256);
  assert.equal(mr.as_of, '115/10');
  assert.equal(mr.items.length, 24);
  assert.ok(mr.items.every((x, i) => x.rank === i + 1 && x.status_tag === 'MODEL_PREDICTION' && (i === 0 || mr.items[i - 1].p >= x.p)));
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
  assert.match(ch16, /AUC 0\.9873/); assert.match(ch16, /110\/1–115\/10/);
  assert.match(ch16, /特種貨物及勞務稅/);
  const plain = await buildReport({ sources: s, tianheng: { findings: run.findings, reasoning_steps: run.reasoning_steps }, comparison: { results: [], nao_origin: 'TEST_FIXTURE', nao_is_test_fixture: true }, log: [] });
  assert.equal(plain.monthly_ranking, undefined);
  assert.equal(buildReportHtml(plain).includes('按月年中預警排序'), false);
});

test('沒有排程：工作流程與 main 相同；變動權重重算只手動、資料沒變就跳過；不再有月度自動更新', () => {
  assert.equal(execFileSync('git', ['diff', '--stat', 'origin/main', '--', '.github/workflows'], { cwd: ROOT }).toString().trim(), '');
  assert.equal(decide({ write: false }).skipped, true);
  const src = readFileSync(join(ROOT, 'modules/tianheng-blind-sim/tools/auto-update-weights.mjs'), 'utf8');
  assert.equal(src.includes('decideMonthly'), false); assert.match(src, /手動、離線/);
  assert.equal(existsSync(join(ROOT, 'scripts/national-audit/fetch_mof_stats.py')), false);
  const st = JSON.parse(readFileSync(join(ROOT, 'modules/tianheng-blind-sim/weights/auto/state.json'), 'utf8'));
  assert.equal('last_monthly_key' in st, false);
});

test('靜態快照：只保留 110/1–115/10（使用者選擇），manifest 記原始來源與 16910 核對 129/129', () => {
  assert.deepEqual(WINDOW, { from: [110, 1], to: [115, 10] });
  assert.equal(mm.period, '民國110年1月至115年10月');
  assert.equal(mm.snapshot.static, true); assert.equal(mm.snapshot.months, 70);
  assert.match(mm.snapshot.trimmed_by_user_choice, /使用者/);
  assert.equal(mm.snapshot.original_download.sha256, ORIGINAL.sha256);
  assert.match(mm.snapshot.original_download.official_url, /^https:\/\/web02\.mof\.gov\.tw\//);
  assert.equal(mm.reconciliation.item_years_checked, 129); assert.equal(mm.reconciliation.matched, 129); assert.deepEqual(mm.reconciliation.mismatches, []);
  assert.equal(mm.reconciliation.against_sha256, ma.sha256);
  // 由原始全期檔（git 歷史 0ede800）重新裁切，逐位元組相同
  const orig = execFileSync('git', ['show', `${ORIGINAL.commit}:data/national-audit/raw/MOF-TAX-MONTHLY-I2401.csv`], { cwd: ROOT, maxBuffer: 1 << 24 });
  assert.equal(sha(trim(orig)), mm.sha256);
});

test('驗證腳本：按月資料 0 錯誤', () => {
  const out = execFileSync('node', [join(ROOT, 'scripts/national-audit/validate_tax_monthly.mjs')], { cwd: ROOT }).toString();
  const j = JSON.parse(out.trim().split("\n").pop()); assert.equal((j.errors || []).length ?? j.errors, 0); assert.equal(j.reconciliation.matched, 129); assert.equal(j.reconciliation.item_years_checked, 129);
});

test('網頁追加區：模式選擇與按月排序區塊存在；既有 1–296 行未改', () => {
  const cur = readFileSync(join(ROOT, 'ai-tax-jarvis-command.html'), 'utf8');
  const main = execFileSync('git', ['show', 'origin/main:ai-tax-jarvis-command.html'], { cwd: ROOT }).toString('utf8');
  assert.equal(cur.split('\n').slice(0, 296).join('\n'), main.split('\n').slice(0, 296).join('\n'));
  const add = cur.slice(cur.indexOf('id="thbs-mode-monthly"'));
  for (const id of ['thbs-mode-picks', 'thbs-mode-tradeoff', 'thbs-monthly-table', 'thbs-monthly-reload']) assert.ok(add.includes(`id="${id}"`), id);
  for (const v of ['fixed', 'mutable', 'on_demand', 'recall_priority']) assert.ok(add.includes(`name="thbs-mode" value="${v}"`), v);
  assert.match(add, /value="fixed" checked/);
  assert.match(add, /只讀倉庫內已提交的靜態快照/);
  assert.equal(add.includes('national_audit_tax_monthly'), false);
  assert.equal(/fetch\([^)]*mof\.gov\.tw/.test(add), false);
  assert.match(add, /tianheng-monthly-rank\.v2\.json/);
  assert.match(add, /MODEL_PREDICTION/);
  assert.match(cur, /window\.__thbsReasonOptions/);
  assert.match(cur, /monthly_ranking: run\.monthly_ranking/);
  assert.equal(/console\.log\([^)]*key/i.test(add), false);
});

test('年度範圍顯示：單一年度只寫一次（113，不是 113–113），真範圍保留 111–112；報告、PDF、網頁一致', async () => {
  const { yearRange } = await import('../src/pdf-report.mjs');
  assert.equal(yearRange([113, 113]), '113'); assert.equal(yearRange([111, 112]), '111–112'); assert.equal(yearRange(null), '');
  const s = sources();
  const run = reasonTianheng(s, { monthly: { artifact: art, sources: s } });
  const rep = await buildReport({ sources: s, tianheng: { findings: run.findings, reasoning_steps: run.reasoning_steps, weights: run.weights, monthly_ranking: run.monthly_ranking }, comparison: { results: [], nao_origin: 'TEST_FIXTURE', nao_is_test_fixture: true }, log: [] });
  const html = buildReportHtml(rep);
  assert.equal(/113–113|114–114/.test(html), false);
  assert.match(html, /驗證 113 年 AUC/); assert.match(html, /測試 114 年 AUC/);
  const page = readFileSync(join(ROOT, 'ai-tax-jarvis-command.html'), 'utf8');
  assert.equal(/\(g\.(validation|test)_years \|\| \[\]\)\.join/.test(page), false);
  assert.match(page, /\[\.\.\.new Set\(g\.validation_years \|\| \[\]\)\]\.join\('–'\)/);
});
