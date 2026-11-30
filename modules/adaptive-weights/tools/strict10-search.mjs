#!/usr/bin/env node
/**
 * 「偏離預算 >10 個百分點」事前預警：誠實搜尋。
 * 協定（事先固定，寫在結果檔）：
 *  1. 每個候選的決策門檻只用訓練期內的時間序列交叉驗證選（訓 92–99→測 100–103；訓 92–103→測 104–107），不碰 108 以後。
 *  2. 以 92–107 年訓練，在驗證 108–110 年評分；依驗證正確率挑一個（同分看驗證 log loss）。固定規則也是候選之一。
 *  3. 選定後才算測試 111–114 年；所有候選的測試數字只是揭露，不拿來重選。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMofTaxBudgetCsv } from '../../tianheng-blind-sim/src/parse.mjs';
import { featuresFromRecordsV2, FEATURE_NAMES, FEATURE_NAMES_V2 } from '../tasks/tianheng-tax.mjs';
import { initLogistic, fit, predict } from '../src/logistic.mjs';
import { initMlp, fitMlp, predictMlp } from '../src/mlp.mjs';
import { logLoss, auc, thresholdReport, pairedBootstrap, round } from '../src/metrics.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../../..');
const SEED = 20261129;

export function loadRows() {
  const manifest = JSON.parse(readFileSync(join(ROOT, 'data/national-audit/manifest.json'), 'utf8'));
  const entry = manifest.datasets.find((d) => d.id === 'MOF-TAX-BUDGET-ACTUAL-16910');
  const raw = readFileSync(join(ROOT, 'data/national-audit/raw', entry.original_filename));
  if (createHash('sha256').update(raw).digest('hex') !== entry.sha256) throw new Error('SHA 不符');
  const parsed = parseMofTaxBudgetCsv(raw.toString('utf8'), { retrieved_at: entry.downloaded_at });
  return featuresFromRecordsV2(parsed.records).rows.filter((r) => r.y != null);
}

export const inYears = (rows, a, b) => rows.filter((r) => r.year >= a && r.year <= b);
function std(train, key) {
  const d = train[0][key].length, n = train.length;
  const mu = new Array(d).fill(0), sd = new Array(d).fill(0);
  for (const r of train) for (let j = 0; j < d; j++) mu[j] += r[key][j] / n;
  for (const r of train) for (let j = 0; j < d; j++) sd[j] += (r[key][j] - mu[j]) ** 2 / n;
  for (let j = 0; j < d; j++) sd[j] = Math.sqrt(sd[j]) || 1;
  return { mu, sd, X: (rows) => rows.map((r) => r[key].map((v, j) => (v - mu[j]) / sd[j])) };
}
const classWeights = (y) => { const pos = y.reduce((s, v) => s + v, 0), n = y.length; return y.map((v) => (v ? n / (2 * pos) : n / (2 * (n - pos)))); };

/** 候選：fitPredict(train, rows) → 機率。 */
export function candidates(label = 'y_strict') {
  const C = [];
  const persist = label === 'y_strict' ? (r) => Math.abs(r.x[0]) > 0.1 : (r) => r.x[3] === 1;
  C.push({ id: 'persistence_rule', family: '固定規則', desc: label === 'y_strict' ? '去年偏離 >10 個百分點就預測今年也會（固定，不學）' : '去年被固定門檻判異常就預測今年也會（固定，不學）', fixed_threshold: 0.5, fitPredict: (_tr, rows) => rows.map((r) => (persist(r) ? 0.99 : 0.01)) });
  if (label === 'y') C.push({ id: 'learned_v1', family: '現行變動 v1', desc: '#109 的變動權重（10 特徵，門檻 0.5）', fixed_threshold: 0.5, fitPredict: (tr, rows) => {
    const s = std(tr, 'x');
    return Array.from(predict(fit(initLogistic(FEATURE_NAMES.length, SEED), s.X(tr), tr.map((r) => r.y), { epochs: 600, lr: 0.05, l2: 1e-2 }).params, s.X(rows)));
  } });
  if (label === 'y_strict') C.push({ id: 'overlay_v1', family: '現行應需求 v1', desc: '#109 的 strict10 疊加層：規則異常主權重＋delta（10 特徵，門檻 0.5）', fixed_threshold: 0.5, fitPredict: (tr, rows) => {
    const s = std(tr, 'x'); const X = s.X(tr);
    const base = fit(initLogistic(FEATURE_NAMES.length, SEED), X, tr.map((r) => r.y), { epochs: 600, lr: 0.05, l2: 1e-2 }).params;
    const d = fit(base, X, tr.map((r) => r.y_strict), { epochs: 600, lr: 0.05, l2: 1e-2, delta: true }).params;
    return Array.from(predict({ w: base.w.map((v, j) => v + d.w[j]), b: [base.b[0] + d.b[0]] }, s.X(rows)));
  } });
  for (const key of ['x', 'x2']) for (const l2 of [1e-3, 1e-2, 1e-1, 1]) for (const cw of [false, true]) {
    C.push({ id: `logit_${key === 'x' ? 'v1' : 'v2'}_l2=${l2}${cw ? '_balanced' : ''}`, family: key === 'x' ? '邏輯斯 10 特徵' : '邏輯斯 23 特徵', fitPredict: (tr, rows) => {
      const s = std(tr, key); const y = tr.map((r) => r[label]);
      const m = fit(initLogistic(tr[0][key].length, SEED), s.X(tr), y, { epochs: 800, lr: 0.05, l2, weights: cw ? classWeights(y) : null }).params;
      return Array.from(predict(m, s.X(rows)));
    } });
  }
  for (const h of [4, 8]) for (const l2 of [1e-2, 1e-1]) for (const cw of [false, true]) {
    C.push({ id: `mlp_v2_h=${h}_l2=${l2}${cw ? '_balanced' : ''}`, family: '小型神經網路 23 特徵', fitPredict: (tr, rows) => {
      const s = std(tr, 'x2'); const y = tr.map((r) => r[label]);
      const m = fitMlp(initMlp(FEATURE_NAMES_V2.length, h, SEED), s.X(tr), y, { epochs: 800, lr: 0.01, l2, weights: cw ? classWeights(y) : null });
      return Array.from(predictMlp(m, s.X(rows)));
    } });
  }
  // 與固定規則組合：固定規則說會偏離 → 1；否則看模型（模型＝23 特徵邏輯斯 l2=0.1）
  for (const l2 of [1e-2, 1e-1]) C.push({ id: `combo_persistence_or_logit_v2_l2=${l2}`, family: '固定規則＋模型', fitPredict: (tr, rows) => {
    const s = std(tr, 'x2'); const y = tr.map((r) => r[label]);
    const m = fit(initLogistic(FEATURE_NAMES_V2.length, SEED), s.X(tr), y, { epochs: 800, lr: 0.05, l2 }).params;
    const p = predict(m, s.X(rows));
    return rows.map((r, i) => (persist(r) ? Math.max(0.99, p[i]) : p[i]));
  } });
  return C;
}

export function pickThreshold(y, p, metric = 'accuracy') {
  let best = 0.5, bestAcc = -1;
  for (let k = 5; k <= 95; k++) { const t = k / 100; const a = thresholdReport(y, p, t)[metric] ?? -1; if (a > bestAcc + 1e-12 || (Math.abs(a - bestAcc) < 1e-12 && Math.abs(t - 0.5) < Math.abs(best - 0.5))) { bestAcc = a; best = t; } }
  return best;
}
const summarize = (y, p, thr) => { const t = thresholdReport(y, p, thr); return { accuracy: round(t.accuracy, 4), balanced_accuracy: round(t.balanced_accuracy, 4), f1: round(t.f1, 4), auc: round(auc(y, p), 4), logloss: round(logLoss(y, p), 4), threshold: thr }; };

export function search() {
  const rows = loadRows();
  const train = inYears(rows, 92, 107), val = inYears(rows, 108, 110), test = inYears(rows, 111, 114);
  const yv = val.map((r) => r.y_strict), yt = test.map((r) => r.y_strict);
  const folds = [[inYears(rows, 92, 99), inYears(rows, 100, 103)], [inYears(rows, 92, 103), inYears(rows, 104, 107)]];
  const results = [];
  for (const c of candidates()) {
    let thr = c.fixed_threshold;
    let cv = null;
    if (thr == null) {
      const py = [], pp = [];
      for (const [a, b] of folds) { const p = c.fitPredict(a, b); b.forEach((r, i) => { py.push(r.y_strict); pp.push(p[i]); }); }
      thr = pickThreshold(py, pp);
      cv = summarize(py, pp, thr);
    }
    const pv = c.fitPredict(train, val);
    results.push({ c, thr, cv, val: summarize(yv, pv, thr) });
  }
  // 依驗證挑選（尚未看測試）
  const ranked = [...results].sort((a, b) => b.val.accuracy - a.val.accuracy || a.val.logloss - b.val.logloss);
  const selected = ranked[0];
  const selection = { protocol: '門檻由 92–107 年內時間序列交叉驗證選；依驗證 108–110 正確率挑選，同分比 log loss；固定規則也參加。', selected: selected.c.id, selected_val: selected.val, decided_before_test: true };
  // 揭露：所有候選的測試數字
  const testPreds = {};
  for (const r of results) { const p = r.c.fitPredict(train, test); testPreds[r.c.id] = p; r.test = summarize(yt, p, r.thr); }
  const pers = results.find((r) => r.c.id === 'persistence_rule');
  const boot = pairedBootstrap(yt, testPreds[selected.c.id], testPreds.persistence_rule, { thrA: selected.thr, thrB: 0.5, B: 5000, seed: SEED });
  const bestVsPers = results.filter((r) => r.c.id !== 'persistence_rule').map((r) => ({ id: r.c.id, boot: pairedBootstrap(yt, testPreds[r.c.id], testPreds.persistence_rule, { thrA: r.thr, thrB: 0.5, B: 2000, seed: SEED }) }));
  return {
    task: '偏離預算 >10 個百分點事前預警（財政部 16910 真實資料，只用前三年與當年預算）',
    counts: { train: train.length, val: val.length, test: test.length, positives: { train: train.reduce((s, r) => s + r.y_strict, 0), val: yv.reduce((s, v) => s + v, 0), test: yt.reduce((s, v) => s + v, 0) } },
    selection,
    selected_test: selected.test,
    persistence_test: pers.test,
    paired_bootstrap_selected_vs_persistence: boot,
    variants: results.map((r) => ({ id: r.c.id, family: r.c.family, desc: r.c.desc || null, threshold: r.thr, inner_cv: r.cv, val: r.val, test: r.test })),
    all_vs_persistence_test_bootstrap: bestVsPers.map((x) => ({ id: x.id, acc_diff_ci95: x.boot.acc_diff_A_minus_B_ci95.map((v) => round(v, 4)), p_acc_not_better: round(x.boot.p_A_not_better, 4), auc_diff_ci95: x.boot.auc_diff_A_minus_B_ci95.map((v) => round(v, 4)), p_auc_not_better: round(x.boot.p_auc_A_not_better, 4) }))
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const t0 = performance.now();
  const r = search();
  r.wall_ms = Math.round(performance.now() - t0);
  writeFileSync(join(HERE, '../results/strict10-search.json'), JSON.stringify(r, null, 2) + '\n');
  console.log('selected', r.selection.selected, 'val', JSON.stringify(r.selection.selected_val));
  console.log('TEST selected', JSON.stringify(r.selected_test));
  console.log('TEST persistence', JSON.stringify(r.persistence_test));
  console.log('boot', JSON.stringify(r.paired_bootstrap_selected_vs_persistence));
  for (const v of r.variants) console.log(v.id.padEnd(44), 'thr', v.threshold, '| val', v.val.accuracy, v.val.balanced_accuracy, v.val.auc, v.val.logloss, '| test', v.test.accuracy, v.test.balanced_accuracy, v.test.f1, v.test.auc, v.test.logloss);
  for (const b of r.all_vs_persistence_test_bootstrap) console.log('vsPers', b.id.padEnd(44), JSON.stringify(b));
  console.log('ms', r.wall_ms);
}
