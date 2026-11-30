#!/usr/bin/env node
/**
 * 「抓出問題優先」（recall_priority）權重檔：使用者明確選擇才用，系統不會自動選。
 * 規格（與手動重算程式的唯一挑戰者相同，事先固定）：邏輯斯、10 個事前特徵、l2=0.01、類別平衡、
 * 門檻依訓練期內時間序列 CV 的平衡正確率選（不碰驗證／測試）。以 92–107 年訓練。
 * 量測數字：驗證 108–110、測試 111–114 的召回率與誤報率，與固定規則並列；並記錄驗證閘門結果（不會因此改成自動採用）。
 * 決定性：同資料重跑 SHA 相同。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTaxDataset, FEATURE_NAMES, TAX_RULE } from '../../adaptive-weights/tasks/tianheng-tax.mjs';
import { initLogistic, fit, predict } from '../../adaptive-weights/src/logistic.mjs';
import { thresholdReport, auc, round } from '../../adaptive-weights/src/metrics.mjs';
import { championChallenger } from '../../adaptive-weights/src/champion.mjs';
import { fingerprintGroups, sha256Hex } from '../../adaptive-weights/src/sha256.mjs';
import { canonical, RECALL_TRADEOFF_LABEL } from '../src/weights.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../../..');
export const RECALL_PATH = join(ROOT, 'modules/tianheng-blind-sim/weights/tianheng-weights.recall.v1.json');
const SEED = 20261129;
const HP = { epochs: 800, lr: 0.05, l2: 1e-2, class_weight: 'balanced' };
const inYears = (rows, a, b) => rows.filter((r) => r.year >= a && r.year <= b);
function std(train) {
  const d = train[0].x.length, n = train.length; const mu = new Array(d).fill(0), sd = new Array(d).fill(0);
  for (const r of train) for (let j = 0; j < d; j++) mu[j] += r.x[j] / n;
  for (const r of train) for (let j = 0; j < d; j++) sd[j] += (r.x[j] - mu[j]) ** 2 / n;
  for (let j = 0; j < d; j++) sd[j] = Math.sqrt(sd[j]) || 1;
  return { mu, sd, X: (rows) => rows.map((r) => r.x.map((v, j) => (v - mu[j]) / sd[j])) };
}
const cw = (y) => { const n = y.length, p = y.reduce((s, v) => s + v, 0); return y.map((v) => (v ? n / (2 * p) : n / (2 * (n - p)))); };
function train(rows) { const s = std(rows); const y = rows.map((r) => r.y); const m = fit(initLogistic(FEATURE_NAMES.length, SEED), s.X(rows), y, { epochs: HP.epochs, lr: HP.lr, l2: HP.l2, weights: cw(y) }).params; return { s, m, score: (rr) => Array.from(predict(m, s.X(rr))) }; }
const rep = (y, p, thr) => { const r = thresholdReport(y, p, thr); return { n: y.length, positives: r.tp + r.fn, threshold: thr, recall: round(r.recall, 4), false_alarm_rate: round(1 - r.specificity, 4), precision: round(r.precision, 4), balanced_accuracy: round(r.balanced_accuracy, 4), accuracy: round(r.accuracy, 4), auc: round(auc(y, p), 4), caught: r.tp, missed: r.fn, false_alarms: r.fp }; };

export function buildRecallArtifact() {
  const manifest = JSON.parse(readFileSync(join(ROOT, 'data/national-audit/manifest.json'), 'utf8'));
  const entry = manifest.datasets.find((d) => d.id === 'MOF-TAX-BUDGET-ACTUAL-16910');
  const raw = readFileSync(join(ROOT, 'data/national-audit/raw', entry.original_filename));
  const sha = createHash('sha256').update(raw).digest('hex');
  if (sha !== entry.sha256) throw new Error('原始檔 SHA 不符');
  const rows = buildTaxDataset(raw.toString('utf8'), { retrieved_at: entry.downloaded_at }).rows.filter((r) => r.y != null);
  const py = [], pp = [];
  for (const [[a, b], [c, d]] of [[[92, 99], [100, 103]], [[92, 103], [104, 107]]]) { const m = train(inYears(rows, a, b)); const te = inYears(rows, c, d); m.score(te).forEach((p, i) => { py.push(te[i].y); pp.push(p); }); }
  let thr = 0.5, bv = -1;
  for (let k = 5; k <= 95; k++) { const t = k / 100; const v = thresholdReport(py, pp, t).balanced_accuracy ?? -1; if (v > bv + 1e-12 || (Math.abs(v - bv) < 1e-12 && Math.abs(t - 0.5) < Math.abs(thr - 0.5))) { bv = v; thr = t; } }
  const tr = inYears(rows, 92, 107), va = inYears(rows, 108, 110), te = inYears(rows, 111, 114);
  const model = train(tr);
  const fixed = (rr) => rr.map((r) => (r.x[3] ? 0.99 : 0.01));
  const yv = va.map((r) => r.y), yt = te.map((r) => r.y);
  const gate = championChallenger({ task: '抓出問題優先（規則異常事前預警）', y: yv, metric: 'balanced_accuracy', champion: { id: 'fixed', p: fixed(va), thr: 0.5 }, challengers: [{ id: 'recall_priority', p: model.score(va), thr }], margin: 0.02, alpha: 0.05, B: 5000, seed: SEED, max_recall_drop: 0.05 });
  const learned = {
    kind: 'logistic_regression_early_warning', feature_names: [...FEATURE_NAMES],
    standardizer: { mu: model.s.mu, sd: model.s.sd }, w: Array.from(model.m.w), b: Array.from(model.m.b),
    sha256: fingerprintGroups({ w: model.m.w, b: model.m.b }), early_warning_threshold: thr, risk_bins: { high: 0.8, medium: 0.65 },
    provenance: { data_source: entry.original_filename, data_sha256: sha, official_url: entry.official_url, label_definition: `達成率 < ${TAX_RULE.shortfall_below}% 或 >= ${TAX_RULE.overshoot_at_or_above}%`, train_years: [92, 107], seed: SEED, hyperparameters: HP, threshold_by: 'inner_cv_balanced_accuracy（訓 92–99→測 100–103；訓 92–103→測 104–107）', official_findings_used: false }
  };
  const doc = {
    format: 'tianheng-weights-recall-v1',
    mode: 'recall_priority',
    selectable_only_by_user: true,
    tradeoff_label: RECALL_TRADEOFF_LABEL,
    status: '研究原型：測試模型，不是完成的模型；預警是模型推論，不是事實或違法判定。',
    learned,
    measured: {
      validation_108_110: { recall_priority: rep(yv, model.score(va), thr), fixed: rep(yv, fixed(va), 0.5) },
      test_111_114: { recall_priority: rep(yt, model.score(te), thr), fixed: rep(yt, fixed(te), 0.5) },
      validation_gate: { decision: gate.decision, reasons: gate.reasons, ci95: gate.challengers[0].ci95.map((v) => round(v, 4)), checks: gate.challengers[0].checks },
      note: '固定模式本身沒有事前預警；對照用「去年被固定門檻判異常→預測今年異常」。測試數字只揭露，沒有拿來調整。'
    }
  };
  doc.sha256 = sha256Hex(canonical(doc));
  return doc;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const doc = buildRecallArtifact();
  writeFileSync(RECALL_PATH, JSON.stringify(doc, null, 2) + '\n');
  console.log(JSON.stringify({ sha256: doc.sha256, learned: doc.learned.sha256, threshold: doc.learned.early_warning_threshold, measured: doc.measured }, null, 1));
}
