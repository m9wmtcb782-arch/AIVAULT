import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { snapshot } from '../tools/regression-snapshot.mjs';
import { buildArtifact } from '../tools/build-weights.mjs';
import { evaluate } from '../tools/weights-eval.mjs';
import { resolveWeights, verifyArtifact, defaultWeights, FIXED_SHA256, chooseWeightMode } from '../src/weights.mjs';
import { reasonTianheng } from '../src/reason.mjs';
import { parseMofTaxBudgetCsv } from '../src/parse.mjs';
import { createBlindSession } from '../src/blind.mjs';
import { buildReport } from '../src/report.mjs';
import { buildReportHtml } from '../src/pdf-report.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const MOD = resolve(HERE, '..');
const ROOT = resolve(MOD, '../..');
const ART = JSON.parse(readFileSync(join(MOD, 'weights/tianheng-weights.v1.json'), 'utf8'));
const GOLDEN = JSON.parse(readFileSync(join(HERE, 'fixtures-regression/fixed-mode.main-afa6467.json'), 'utf8'));

test('回歸：固定模式（預設）在 40 個真實資料情境與 main（afa6467）的發現、危險指數完全相同', async () => {
  const now = await snapshot(MOD);
  assert.equal(Object.keys(GOLDEN.scenarios).length, 40);
  for (const [k, v] of Object.entries(GOLDEN.scenarios)) assert.deepEqual(now[k], v, k);
});

test('回歸：明確傳入固定權重，結果也與 main 相同', async () => {
  const now = await snapshot(MOD, { reasonOptions: { weights: resolveWeights(ART, { mode: 'fixed' }) } });
  for (const [k, v] of Object.entries(GOLDEN.scenarios)) assert.deepEqual(now[k], v, k);
});

test('權重檔：可由真實資料重建且 SHA-256 完全相同；各段雜湊驗證；竄改會被拒絕', () => {
  const rebuilt = buildArtifact();
  assert.equal(rebuilt.sha256, ART.sha256);
  assert.equal(verifyArtifact(ART), true);
  assert.equal(ART.fixed.sha256, FIXED_SHA256);
  assert.ok(JSON.stringify(ART).length < 20000, '權重檔要小');
  const bad = JSON.parse(JSON.stringify(ART)); bad.learned.w[0] += 1e-12;
  assert.throws(() => verifyArtifact(bad), { code: 'WEIGHTS_SHA' });
  const bad2 = JSON.parse(JSON.stringify(ART)); bad2.fixed.params.risk_factors.level_weight = 0.7;
  assert.throws(() => verifyArtifact(bad2), { code: 'WEIGHTS_SHA' });
});

test('每次執行都記錄模式、權重版本 SHA-256 與理由', () => {
  const csv = readFileSync(join(ROOT, 'data/national-audit/raw/MOF-TAX-BUDGET-ACTUAL-16910.csv'), 'utf8');
  const parsed = parseMofTaxBudgetCsv(csv, { retrieved_at: '2026-11-29T10:27:54+08:00' });
  const src = [{ source: { source_id: 'MOF' }, parsed }];
  const d = reasonTianheng(src);
  assert.equal(d.weights.mode, 'fixed');
  assert.equal(d.weights.version_sha256, FIXED_SHA256);
  assert.ok(d.weights.reason);
  const m = reasonTianheng(src, { weights: resolveWeights(ART, { mode: 'mutable' }) });
  assert.equal(m.weights.mode, 'mutable');
  assert.equal(m.weights.version_sha256, ART.learned.sha256);
  const o = reasonTianheng(src, { weights: resolveWeights(ART, { mode: 'on_demand', overlay: 'strict10' }) });
  assert.equal(o.weights.mode, 'on_demand');
  assert.equal(o.weights.version_sha256, ART.overlays.strict10.effective_sha256);
  assert.equal(o.weights.base_sha256, ART.learned.sha256);
  assert.ok(o.findings.some((f) => f.kind === 'learned_early_warning' && f.status_tag === 'MODEL_PREDICTION' && f.anomaly === false));
  // 應需求用完後，再跑變動，結果與第一次變動逐字相同（主權重沒被疊加層改到）
  const m2 = reasonTianheng(src, { weights: resolveWeights(ART, { mode: 'mutable' }) });
  assert.equal(JSON.stringify(m2.findings), JSON.stringify(m.findings));
});

test('自動選模式：無需求→固定；要求預警→變動；特定任務→應需求；沒有對應疊加層不臨時訓練', () => {
  assert.equal(chooseWeightMode({}, ART).mode, 'fixed');
  assert.equal(chooseWeightMode({ early_warning: true }, ART).mode, 'mutable');
  assert.equal(chooseWeightMode({ task: 'strict10' }, ART).mode, 'on_demand');
  const none = chooseWeightMode({ task: 'unknown' }, ART);
  assert.equal(none.mode, 'fixed');
  assert.match(none.reasons.join(''), /不臨時訓練/);
  const failed = JSON.parse(JSON.stringify(ART)); failed.learned.gate.pass = false;
  assert.equal(chooseWeightMode({ early_warning: true }, failed).mode, 'fixed');
});

test('網頁單年度資料（沒有前幾年）在變動模式下不預測、不補值', () => {
  const csv = readFileSync(join(ROOT, 'data/national-audit/raw/MOF-TAX-BUDGET-ACTUAL-16910.csv'), 'utf8');
  const parsed = parseMofTaxBudgetCsv(csv, { retrieved_at: '2026-11-29T10:27:54+08:00' });
  const one = { ...parsed, records: parsed.records.filter((r) => r.fiscal_year === '114') };
  const run = reasonTianheng([{ source: { source_id: 'MOF' }, parsed: one }], { weights: resolveWeights(ART, { mode: 'mutable' }) });
  assert.equal(run.early_warning.scored, 0);
  assert.ok(run.early_warning.insufficient_history > 0);
  assert.ok(run.findings.every((f) => f.kind !== 'learned_early_warning'));
});

test('引擎端到端的測試年度指標與訓練時一致（接線正確），且有固定對照', () => {
  const r = evaluate();
  assert.equal(r.labelled_rows, 103);
  assert.deepEqual(r.modes.mutable.early_warning_task.rule_anomaly, ART.learned.metrics.trained.test);
  assert.deepEqual(r.modes.on_demand_strict10.early_warning_task.strict10, ART.overlays.strict10.metrics.with_overlay_test);
  assert.deepEqual(r.modes.fixed.early_warning_task.rule_anomaly, ART.learned.metrics.fixed_rule_persistence_test);
  for (const y of ['111', '112', '113', '114']) {
    assert.equal(r.modes.mutable.per_year[y].rule_findings, r.modes.fixed.per_year[y].rule_findings);
    assert.equal(r.modes.mutable.per_year[y].risk_index_rule_findings, r.modes.fixed.per_year[y].risk_index_rule_findings);
  }
});

test('盲測會話與報告／PDF 記錄權重模式與版本；不得帶入官方意見', async () => {
  const s = createBlindSession({ actor: 't' });
  const csv = readFileSync(join(ROOT, 'data/national-audit/raw/MOF-TAX-BUDGET-ACTUAL-16910.csv'), 'utf8');
  const t = await s.runTianheng({ weights: resolveWeights(ART, { mode: 'mutable' }) }).catch((e) => e);
  assert.equal(t.code, 'EMPTY_DATA');
  const rep = await buildReport({ sources: [], tianheng: { findings: [] } });
  assert.equal(rep.weights.mode, 'fixed');
  assert.equal(rep.weights.version_sha256, FIXED_SHA256);
  const html = buildReportHtml({ ...rep, metrics: {} });
  assert.match(html, /權重模式：固定；權重版本 SHA-256：[0-9a-f]{64}/);
  assert.throws(() => reasonTianheng([{ parsed: { kind: 'x', records: [] } }], { weights: defaultWeights(), baseline: {} }), { code: 'BLIND_VIOLATION' });
  void csv;
});
