#!/usr/bin/env node
/**
 * 由通過閘門的月度 strict10 排序模型（mlp_h=8_l2=0.01_balanced）寫出版本化權重檔。
 * 資料：使用者選定的靜態快照 110/1–115/10。訓練資料與規格和閘門完全相同（訓練 111–112；同一程式、同一種子），所以權重就是閘門評估過的那一組。
 * 舊 v1（90/1 起全期、訓練 92–107）已移到 weights/superseded/，不再使用。
 * 閘門證據直接取自 results/monthly-gate.json（驗證決定、驗證與測試 AUC、整群區間）。決定性：重跑 SHA 相同。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadMonthly, PROTOCOL } from '../../adaptive-weights/tools/monthly-gate.mjs';
import { MONTHLY_FEATURE_NAMES } from '../../adaptive-weights/tasks/tianheng-monthly.mjs';
import { initMlp, fitMlp } from '../../adaptive-weights/src/mlp.mjs';
import { fingerprintGroups, sha256Hex } from '../../adaptive-weights/src/sha256.mjs';
import { canonical } from '../src/weights.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../../..');
export const MONTHLY_RANK_PATH = join(ROOT, 'modules/tianheng-blind-sim/weights/tianheng-monthly-rank.v2.json');
const MODEL_ID = 'mlp_h=8_l2=0.01_balanced';
const HP = { h: 8, l2: 1e-2, epochs: 600, lr: 0.01, class_weight: 'balanced' };

export function trainMonthlyRank(trainRows, seed = PROTOCOL.seed) {
  const d = trainRows[0].x.length, n = trainRows.length; const mu = new Array(d).fill(0), sd = new Array(d).fill(0);
  for (const r of trainRows) for (let j = 0; j < d; j++) mu[j] += r.x[j] / n;
  for (const r of trainRows) for (let j = 0; j < d; j++) sd[j] += (r.x[j] - mu[j]) ** 2 / n;
  for (let j = 0; j < d; j++) sd[j] = Math.sqrt(sd[j]) || 1;
  const y = trainRows.map((r) => r.y_strict); const pos = y.reduce((s, v) => s + v, 0);
  const w = y.map((v) => (v ? n / (2 * pos) : n / (2 * (n - pos))));
  const m = fitMlp(initMlp(d, HP.h, seed), trainRows.map((r) => r.x.map((v, j) => (v - mu[j]) / sd[j])), y, { epochs: HP.epochs, lr: HP.lr, l2: HP.l2, weights: w });
  return { mu, sd, m };
}

export function buildMonthlyRankArtifact() {
  const ds = loadMonthly();
  const rows = ds.rows.filter((r) => r.y != null && r.year >= PROTOCOL.split.train[0] && r.year <= PROTOCOL.split.train[1]);
  const { mu, sd, m } = trainMonthlyRank(rows);
  const gate = JSON.parse(readFileSync(join(ROOT, 'modules/adaptive-weights/results/monthly-gate.json'), 'utf8'));
  const t = gate.tasks.find((x) => x.metric === 'auc' && x.chosen === MODEL_ID && x.decision === 'adjust');
  if (!t) throw new Error('閘門結果沒有採用這個模型，不寫出權重檔');
  const ch = t.challengers.find((c) => c.id === MODEL_ID);
  const params = { W1: Array.from(m.W1), b1: Array.from(m.b1), w2: Array.from(m.w2), b2: Array.from(m.b2) };
  const doc = {
    format: 'tianheng-monthly-rank-v1',
    task: 'strict10_ranking_monthly',
    data_window: PROTOCOL.data_window,
    status: '研究原型：測試模型，不是完成的模型；排序是模型推論，不是事實或違法判定。',
    model: { kind: 'mlp_tanh_1hidden', id: MODEL_ID, d: MONTHLY_FEATURE_NAMES.length, h: HP.h, feature_names: [...MONTHLY_FEATURE_NAMES], mu, sd, params, sha256: fingerprintGroups({ W1: m.W1, b1: m.b1, w2: m.w2, b2: m.b2 }), hyperparameters: HP, seed: PROTOCOL.seed, train_years: PROTOCOL.split.train },
    gate_evidence: {
      decision: t.decision, task: t.task, metric: 'auc',
      validation_years: PROTOCOL.split.val, validation_auc: ch.val, fixed_pace_rule_validation_auc: Math.round(t.champion.val * 1e4) / 1e4, validation_diff_ci: ch.ci95, ci_note: 'Bonferroni 校正（k=8）整群（稅目×年度）bootstrap',
      test_years: PROTOCOL.split.test, test_auc_after_decision: t.test_after_decision.chosen.auc, fixed_pace_rule_test_auc: t.test_after_decision.fixed_pace_rule.auc, test_diff_ci95: t.test_after_decision.diff_vs_fixed.ci95,
      reasons: t.reasons, limitation: `資料只有 ${PROTOCOL.data_window}：驗證只有 1 年（${PROTOCOL.split.val[0]}）、測試只有 1 年（${PROTOCOL.split.test[0]}）。測試差異區間 [${t.test_after_decision.diff_vs_fixed.ci95.join(', ')}]${t.test_after_decision.diff_vs_fixed.ci95[0] > 0 ? '' : ' 包含 0，測試年未證明優於固定步調規則'}。只校正同稅目同年的相關；同年各稅目共同景氣的相關未校正，區間可能偏窄。`
    },
    provenance: { monthly_dataset: 'MOF-TAX-MONTHLY-I2401', annual_dataset: 'MOF-TAX-BUDGET-ACTUAL-16910', label: '該稅目全年實徵偏離全年預算超過 10 個百分點（16910 真實值）', prediction_months: '每年 1–11 月；特徵只用當年已公布月份與以前', official_findings_used: false }
  };
  doc.sha256 = sha256Hex(canonical(doc));
  return doc;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const doc = buildMonthlyRankArtifact();
  writeFileSync(MONTHLY_RANK_PATH, JSON.stringify(doc, null, 2) + '\n');
  console.log(JSON.stringify({ sha256: doc.sha256, model: doc.model.sha256, bytes: JSON.stringify(doc, null, 2).length, gate: doc.gate_evidence }, null, 1));
}
