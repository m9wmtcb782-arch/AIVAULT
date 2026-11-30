import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveWeights, chooseWeightMode, verifyRecallArtifact, RECALL_TRADEOFF_LABEL, describeWeights } from '../src/weights.mjs';
import { buildRecallArtifact } from '../tools/build-recall-weights.mjs';

const W = join(dirname(fileURLToPath(import.meta.url)), '../weights');
const v1 = JSON.parse(readFileSync(join(W, 'tianheng-weights.v1.json'), 'utf8'));
const rc = JSON.parse(readFileSync(join(W, 'tianheng-weights.recall.v1.json'), 'utf8'));

test('抓出問題優先：權重檔可重建（決定性）且雜湊正確', () => {
  assert.equal(buildRecallArtifact().sha256, rc.sha256);
  assert.equal(verifyRecallArtifact(rc), true);
  assert.equal(rc.tradeoff_label, '使用者選擇的取捨：少漏抓、較多誤報，未經驗證集證明優於固定');
  const bad = structuredClone(rc); bad.learned.w[0] += 1e-9;
  assert.throws(() => verifyRecallArtifact(bad), /雜湊/);
  const bad2 = structuredClone(rc); bad2.tradeoff_label = '已證明較好'; 
  assert.throws(() => verifyRecallArtifact(bad2));
});

test('抓出問題優先：只有使用者明確選才會用；預設與 auto 都不會選到', () => {
  assert.equal(resolveWeights(v1).mode, 'fixed');
  for (const req of [{}, { early_warning: true }, { task: 'recall_priority' }, { task: 'strict10' }, { recall: true }]) {
    const c = chooseWeightMode(req, v1);
    assert.notEqual(c.mode, 'recall_priority');
    assert.notEqual(resolveWeights(v1, { mode: 'auto', request: req, recall: rc }).mode, 'recall_priority');
  }
  assert.throws(() => resolveWeights(v1, { mode: 'recall_priority' }), /沒有提供/);
  const r = resolveWeights(v1, { mode: 'recall_priority', recall: rc });
  assert.equal(r.mode, 'recall_priority');
  assert.equal(r.tradeoff, RECALL_TRADEOFF_LABEL);
  assert.match(r.reason, /少漏抓、較多誤報/);
  assert.match(r.measured_summary, /召回率 0\.9091（固定 0\.5909）/);
  assert.match(r.measured_summary, /驗證閘門：未通過/);
  const d = describeWeights(r);
  assert.equal(d.tradeoff, RECALL_TRADEOFF_LABEL);
});

test('抓出問題優先量測數字誠實：驗證閘門未通過，測試召回較高但誤報也較高', () => {
  const t = rc.measured.test_111_114, v = rc.measured.validation_108_110;
  assert.equal(rc.measured.validation_gate.decision, 'keep_fixed');
  assert.ok(t.recall_priority.recall > t.fixed.recall && t.recall_priority.false_alarm_rate > t.fixed.false_alarm_rate);
  assert.ok(v.recall_priority.recall > v.fixed.recall && v.recall_priority.false_alarm_rate > v.fixed.false_alarm_rate);
});

test('抓出問題優先：執行紀錄、報告、PDF 都清楚標示取捨與量測數字', async () => {
  const { reasonTianheng } = await import('../src/reason.mjs');
  const { parseMofTaxBudgetCsv } = await import('../src/parse.mjs');
  const { buildReport } = await import('../src/report.mjs');
  const { buildReportHtml } = await import('../src/pdf-report.mjs');
  const csv = readFileSync(join(W, '../../../data/national-audit/raw/MOF-TAX-BUDGET-ACTUAL-16910.csv'), 'utf8');
  const parsed = parseMofTaxBudgetCsv(csv, { retrieved_at: '2026-11-29T10:27:54+08:00' });
  const src = [{ source: { source_id: 'MOF' }, parsed }];
  const run = reasonTianheng(src, { weights: resolveWeights(v1, { mode: 'recall_priority', recall: rc }) });
  assert.equal(run.weights.mode, 'recall_priority');
  assert.equal(run.weights.tradeoff, RECALL_TRADEOFF_LABEL);
  assert.equal(run.early_warning.tradeoff, RECALL_TRADEOFF_LABEL);
  const fx = reasonTianheng(src);
  assert.ok(run.early_warning.predicted_positive > 0);
  const preds = run.findings.filter((f) => f.kind === 'learned_early_warning');
  assert.ok(preds.length > 0 && preds.every((f) => f.anomaly === false && f.status_tag === 'MODEL_PREDICTION' && f.assumptions.some((a) => a.includes(RECALL_TRADEOFF_LABEL))));
  assert.equal(fx.findings.filter((f) => f.kind === 'learned_early_warning').length, 0);
  const rep = await buildReport({ sources: [], tianheng: run });
  assert.equal(rep.weights.tradeoff, RECALL_TRADEOFF_LABEL);
  const html = buildReportHtml({ ...rep, metrics: {} });
  assert.match(html, /權重模式：抓出問題優先（使用者選擇）/);
  assert.ok(html.includes(RECALL_TRADEOFF_LABEL));
  assert.match(html, /召回率 0\.9091（固定 0\.5909），誤報率 0\.321（固定 0\.0988）/);
});
