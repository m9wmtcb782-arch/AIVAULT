#!/usr/bin/env node
/**
 * 按月年中預警：冠軍／挑戰者閘門（只看驗證），之後才算測試一次。
 *
 * 事先固定（在看驗證結果前寫定）：
 *  - 資料：使用者選定的靜態快照 110/1–115/10（考量後端容量裁切）。特徵需要前一年完整 12 個月，
 *    所以有標籤的年度只有 111–114（115 年全年未知）。
 *  - 切分（依年度）：訓練 111–112、驗證 113、測試 114；預測時點每年 1..11 月。
 *    舊版（90/1 起全期）是訓練 92–107、驗證 108–110、測試 111–114，已不能用。
 *  - 門檻：只用訓練期內時間序列 CV（訓 111→測 112），依任務指標選。
 *  - 冠軍（固定，不學）：季節性步調規則——依去年同期占全年比推估全年達成率，再套天衡既有門檻。
 *  - 挑戰者（k=8）：邏輯斯 l2∈{0.01,0.1,1}×{一般,類別平衡}；小型神經網路 h=8、l2∈{0.01,0.1}、類別平衡。
 *  - 閘門：+0.02、Bonferroni 校正「整群（稅目×年度）bootstrap」下界 > 0、偵測任務召回率不比冠軍低超過 0.05；
 *    列彼此相關，不做 McNemar。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMofTaxBudgetCsv } from '../../tianheng-blind-sim/src/parse.mjs';
import { buildMonthlyDataset, MONTHLY_FEATURE_NAMES } from '../tasks/tianheng-monthly.mjs';
import { ruleLabel } from '../tasks/tianheng-tax.mjs';
import { initLogistic, fit, predict } from '../src/logistic.mjs';
import { initMlp, fitMlp, predictMlp } from '../src/mlp.mjs';
import { thresholdReport, auc, logLoss, round } from '../src/metrics.mjs';
import { championChallenger } from '../src/champion.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../../..');
const SEED = 20261129;
export const PROTOCOL = Object.freeze({
  data_window: '110/1–115/10',
  split: { train: [111, 112], val: [113, 113], test: [114, 114] },
  inner_cv: [[[111, 111], [112, 112]]],
  prediction_months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  champion: 'pace_rule（固定：季節性步調推估全年達成率＋天衡既有門檻）',
  challengers: 'logit l2∈{0.01,0.1,1}×{plain,balanced}；mlp h=8 l2∈{0.01,0.1} balanced（k=8）',
  gate: { margin: 0.02, alpha: 0.05, B: 2000, bootstrap: 'cluster(item×year)', mcnemar: 'n/a（列相關）', max_recall_drop_detection: 0.05 },
  seed: SEED
});

function sha(p) { return createHash('sha256').update(readFileSync(p)).digest('hex'); }
export function loadMonthly() {
  const man = JSON.parse(readFileSync(join(ROOT, 'data/national-audit/manifest.json'), 'utf8'));
  const get = (id) => man.datasets.find((d) => d.id === id);
  const a = get('MOF-TAX-BUDGET-ACTUAL-16910'), m = get('MOF-TAX-MONTHLY-I2401');
  const pa = join(ROOT, 'data/national-audit/raw', a.original_filename), pm = join(ROOT, 'data/national-audit/raw', m.original_filename);
  if (sha(pa) !== a.sha256 || sha(pm) !== m.sha256) throw new Error('原始檔 SHA 與 manifest 不符');
  const ann = parseMofTaxBudgetCsv(readFileSync(pa, 'utf8'), { retrieved_at: a.downloaded_at }).records;
  return buildMonthlyDataset(readFileSync(pm, 'utf8'), ann);
}
const inYears = (rows, a, b) => rows.filter((r) => r.year >= a && r.year <= b);
function std(train) {
  const d = train[0].x.length, n = train.length; const mu = new Array(d).fill(0), sd = new Array(d).fill(0);
  for (const r of train) for (let j = 0; j < d; j++) mu[j] += r.x[j] / n;
  for (const r of train) for (let j = 0; j < d; j++) sd[j] += (r.x[j] - mu[j]) ** 2 / n;
  for (let j = 0; j < d; j++) sd[j] = Math.sqrt(sd[j]) || 1;
  return { mu, sd, X: (rows) => rows.map((r) => r.x.map((v, j) => (v - mu[j]) / sd[j])) };
}
const classWeights = (y) => { const pos = y.reduce((s, v) => s + v, 0), n = y.length; return y.map((v) => (v ? n / (2 * pos) : n / (2 * (n - pos)))); };

export function champion(label) {
  return label === 'y_strict'
    ? (rows) => rows.map((r) => (Math.abs(r.pace_achievement_pct - 100) > 10 ? 0.99 : 0.01))
    : (rows) => rows.map((r) => (ruleLabel(r.pace_achievement_pct) ? 0.99 : 0.01));
}
export function challengers(label) {
  const C = [];
  for (const l2 of [1e-2, 1e-1, 1]) for (const cw of [false, true]) C.push({ id: `logit_l2=${l2}${cw ? '_balanced' : ''}`, fitPredict: (tr, rows) => {
    const s = std(tr); const y = tr.map((r) => r[label]);
    const m = fit(initLogistic(MONTHLY_FEATURE_NAMES.length, SEED), s.X(tr), y, { epochs: 800, lr: 0.05, l2, weights: cw ? classWeights(y) : null }).params;
    return Array.from(predict(m, s.X(rows)));
  }, model: (tr) => { const s = std(tr); const y = tr.map((r) => r[label]); return { s, m: fit(initLogistic(MONTHLY_FEATURE_NAMES.length, SEED), s.X(tr), y, { epochs: 800, lr: 0.05, l2, weights: cw ? classWeights(y) : null }).params }; } });
  for (const l2 of [1e-2, 1e-1]) C.push({ id: `mlp_h=8_l2=${l2}_balanced`, fitPredict: (tr, rows) => {
    const s = std(tr); const y = tr.map((r) => r[label]);
    const m = fitMlp(initMlp(MONTHLY_FEATURE_NAMES.length, 8, SEED), s.X(tr), y, { epochs: 600, lr: 0.01, l2, weights: classWeights(y) });
    return Array.from(predictMlp(m, s.X(rows)));
  } });
  return C;
}
function pickThreshold(y, p, metric) {
  let best = 0.5, bv = -1;
  for (let k = 5; k <= 95; k++) { const t = k / 100; const v = metric === 'auc' ? 0 : (thresholdReport(y, p, t)[metric] ?? -1); if (v > bv + 1e-12 || (Math.abs(v - bv) < 1e-12 && Math.abs(t - 0.5) < Math.abs(best - 0.5))) { bv = v; best = t; } }
  return best;
}
const rep = (y, p, thr) => { const r = thresholdReport(y, p, thr); return { n: y.length, positives: y.reduce((s, v) => s + v, 0), threshold: thr, accuracy: round(r.accuracy, 4), balanced_accuracy: round(r.balanced_accuracy, 4), recall: round(r.recall, 4), false_alarm_rate: round(1 - r.specificity, 4), precision: round(r.precision, 4), f1: round(r.f1, 4), auc: round(auc(y, p), 4), logloss: round(logLoss(y, p), 4), tp: r.tp, fn: r.fn, fp: r.fp, tn: r.tn }; };

function clusterBootDiff(y, pa, pb, thrA, thrB, clusters, metric, B, seed) {
  const g = new Map(); clusters.forEach((c, i) => { if (!g.has(c)) g.set(c, []); g.get(c).push(i); }); const groups = [...g.values()];
  let s0 = seed >>> 0; const rnd = () => { s0 = (s0 * 1664525 + 1013904223) >>> 0; return s0 / 4294967296; };
  const f = (yy, p, t) => (metric === 'auc' ? auc(yy, p) : thresholdReport(yy, p, t)[metric]);
  const ds = [];
  for (let b = 0; b < B; b++) { const idx = groups.map(() => groups[Math.floor(rnd() * groups.length)]).flat(); const yy = idx.map((i) => y[i]); const a = f(yy, idx.map((i) => pa[i]), thrA), c = f(yy, idx.map((i) => pb[i]), thrB); if (a != null && c != null) ds.push(a - c); }
  ds.sort((a, b) => a - b);
  return { ci95: [round(ds[Math.floor(0.025 * ds.length)], 4), round(ds[Math.floor(0.975 * ds.length)], 4)], p_not_better: round(ds.filter((d) => d <= 0).length / ds.length, 4), clusters: groups.length };
}

export function runMonthlyGate() {
  const ds = loadMonthly();
  const rows = ds.rows.filter((r) => r.y != null);
  const P = PROTOCOL;
  const train = inYears(rows, ...P.split.train), val = inYears(rows, ...P.split.val), test = inYears(rows, ...P.split.test);
  const tasks = [
    { task: '【偵測優先】月度 rule_anomaly 平衡正確率', label: 'y', metric: 'balanced_accuracy', guard: 0.05, primary: true },
    { task: '【偵測優先】月度 strict10 平衡正確率', label: 'y_strict', metric: 'balanced_accuracy', guard: 0.05, primary: true },
    { task: '月度 rule_anomaly 正確率', label: 'y', metric: 'accuracy' },
    { task: '月度 strict10 正確率', label: 'y_strict', metric: 'accuracy' },
    { task: '月度 strict10 排序（AUC）', label: 'y_strict', metric: 'auc' }
  ];
  const out = [];
  for (const t of tasks) {
    const yv = val.map((r) => r[t.label]), yt = test.map((r) => r[t.label]);
    const champ = champion(t.label);
    const cs = challengers(t.label).map((c) => {
      let thr = 0.5;
      if (t.metric !== 'auc') { const py = [], pp = []; for (const [[a, b], [c2, d]] of P.inner_cv) { const te = inYears(rows, c2, d); c.fitPredict(inYears(rows, a, b), te).forEach((p, i) => { py.push(te[i][t.label]); pp.push(p); }); } thr = pickThreshold(py, pp, t.metric); }
      return { ...c, thr, pVal: c.fitPredict(train, val) };
    });
    const pcv = champ(val);
    const decision = championChallenger({ task: t.task, y: yv, metric: t.metric, champion: { id: 'pace_rule', p: pcv, thr: 0.5 }, challengers: cs.map((c) => ({ id: c.id, p: c.pVal, thr: c.thr })), margin: P.gate.margin, alpha: P.gate.alpha, B: P.gate.B, seed: SEED, max_recall_drop: t.guard ?? null, clusters: val.map((r) => r.cluster) });
    // 決定後才看測試
    const chosen = cs.find((c) => c.id === decision.chosen);
    const pft = champ(test);
    const pct = chosen ? chosen.fitPredict(train, test) : pft;
    const thrC = chosen ? chosen.thr : 0.5;
    const persist = test.map((r) => (t.label === 'y_strict' ? (Math.abs(r.x[7]) > 0.1 ? 0.99 : 0.01) : (r.x[10] ? 0.99 : 0.01)));
    const byMonth = {};
    for (const m of P.prediction_months) { const ix = test.map((r, i) => (r.month === m ? i : -1)).filter((i) => i >= 0); byMonth[m] = { chosen: rep(ix.map((i) => yt[i]), ix.map((i) => pct[i]), thrC), fixed: rep(ix.map((i) => yt[i]), ix.map((i) => pft[i]), 0.5) }; }
    let ungated = null;
    if (t.primary || t.metric === 'auc') {
      const best = [...decision.challengers].sort((a, b) => b.val - a.val)[0];
      const bc = cs.find((c) => c.id === best.id); const pb = bc.fitPredict(train, test);
      ungated = { note: '僅揭露：未通過閘門就不採用', id: best.id, val: round(best.val, 4), test: rep(yt, pb, bc.thr), test_diff_vs_fixed: clusterBootDiff(yt, pb, pft, bc.thr, 0.5, test.map((r) => r.cluster), t.metric, 2000, SEED) };
    }
    out.push({
      primary: !!t.primary, ...decision,
      challengers: decision.challengers.map((c) => ({ ...c, val: round(c.val, 4), diff: round(c.diff, 4), ci95: c.ci95.map((v) => round(v, 4)) })),
      val_fixed: rep(yv, pcv, 0.5),
      test_after_decision: { chosen: rep(yt, pct, thrC), fixed_pace_rule: rep(yt, pft, 0.5), persistence_reference: rep(yt, persist, 0.5), by_month: byMonth,
        diff_vs_fixed: chosen ? clusterBootDiff(yt, pct, pft, thrC, 0.5, test.map((r) => r.cluster), t.metric, 2000, SEED) : null },
      ungated_val_best_disclosure: ungated
    });
  }
  return { protocol: P, data: { stats: ds.stats, counts: { train: train.length, val: val.length, test: test.length, clusters: { train: new Set(train.map((r) => r.cluster)).size, val: new Set(val.map((r) => r.cluster)).size, test: new Set(test.map((r) => r.cluster)).size } } }, tasks: out };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const t0 = Date.now(); const r = runMonthlyGate();
  writeFileSync(join(HERE, '../results/monthly-gate.json'), JSON.stringify(r, null, 2) + '\n');
  console.log(JSON.stringify(r.data));
  for (const t of r.tasks) {
    console.log('==', t.task, '→', t.decision, t.chosen);
    for (const s of t.reasons) console.log('   ', s);
    console.log('   VAL fixed ', JSON.stringify(t.val_fixed));
    for (const c of [...t.challengers].sort((a, b) => b.val - a.val).slice(0, 3)) console.log('   top', c.id, 'thr', c.thr, c.val, c.diff, JSON.stringify(c.ci95), c.recall ? JSON.stringify(c.recall) : '', JSON.stringify(c.checks));
    console.log('   TEST chosen', JSON.stringify(t.test_after_decision.chosen));
    console.log('   TEST fixed ', JSON.stringify(t.test_after_decision.fixed_pace_rule));
    console.log('   TEST persist', JSON.stringify(t.test_after_decision.persistence_reference));
    if (t.test_after_decision.diff_vs_fixed) console.log('   diff', JSON.stringify(t.test_after_decision.diff_vs_fixed));
    if (t.ungated_val_best_disclosure) console.log('   UNGATED', JSON.stringify(t.ungated_val_best_disclosure));
  }
  console.log('ms', Date.now() - t0);
}
