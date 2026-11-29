#!/usr/bin/env node
/**
 * 以冠軍／挑戰者控制器決定每個任務要不要調整權重（只看驗證 108–110），之後才報測試 111–114 一次。
 * 事先固定設定：margin＝0.02、alpha＝0.05（Bonferroni）、bootstrap 5000 次。
 */
import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRows, candidates, pickThreshold, inYears } from './strict10-search.mjs';
import { championChallenger } from '../src/champion.mjs';
import { thresholdReport, auc, logLoss, pairedBootstrap, round } from '../src/metrics.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const SETTINGS = Object.freeze({ margin: 0.02, alpha: 0.05, B: 5000, seed: 20261129 });
// 偵測優先（使用者 2026-11-29：目的是找出財政部稅收問題）：主要指標＝平衡正確率，並要求召回率不比固定低超過 0.05。
export const DETECTION = Object.freeze({ metric: 'balanced_accuracy', max_recall_drop: 0.05 });

function prepare(rows, label, thrMetric = 'accuracy') {
  const train = inYears(rows, 92, 107), val = inYears(rows, 108, 110), test = inYears(rows, 111, 114);
  const folds = [[inYears(rows, 92, 99), inYears(rows, 100, 103)], [inYears(rows, 92, 103), inYears(rows, 104, 107)]];
  return candidates(label).map((c) => {
    let thr = c.fixed_threshold;
    if (thr == null) { const py = [], pp = []; for (const [a, b] of folds) { const p = c.fitPredict(a, b); b.forEach((r, i) => { py.push(r[label]); pp.push(p[i]); }); } thr = pickThreshold(py, pp, thrMetric); }
    return { id: c.id, c, thr, pVal: c.fitPredict(train, val), yVal: val.map((r) => r[label]), train, test };
  });
}

export function runController() {
  const rows = loadRows();
  const tasks = [
    { task: '【偵測優先】rule_anomaly 平衡正確率', label: 'y', metric: 'balanced_accuracy', thrMetric: 'balanced_accuracy', max_recall_drop: DETECTION.max_recall_drop, primary: true },
    { task: '【偵測優先】strict10 平衡正確率', label: 'y_strict', metric: 'balanced_accuracy', thrMetric: 'balanced_accuracy', max_recall_drop: DETECTION.max_recall_drop, primary: true },
    { task: 'rule_anomaly（規則異常事前預警）', label: 'y', metric: 'accuracy' },
    { task: 'strict10（偏離 >10 個百分點）', label: 'y_strict', metric: 'accuracy' },
    { task: 'strict10 排序（人工覆核優先順序）', label: 'y_strict', metric: 'auc' }
  ];
  const out = [];
  for (const t of tasks) {
    const cs = prepare(rows, t.label, t.thrMetric || 'accuracy');
    const champ = cs.find((c) => c.id === 'persistence_rule');
    const decision = championChallenger({ task: t.task, y: champ.yVal, metric: t.metric, champion: { id: champ.id, p: champ.pVal, thr: champ.thr }, challengers: cs.filter((c) => c !== champ).map((c) => ({ id: c.id, p: c.pVal, thr: c.thr })), ...SETTINGS, max_recall_drop: t.max_recall_drop ?? null });
    // 決定之後才看測試（一次）
    const chosen = cs.find((c) => c.id === decision.chosen);
    const yt = chosen.test.map((r) => r[t.label]);
    const pc = chosen.c.fitPredict(chosen.train, chosen.test), pf = champ.c.fitPredict(champ.train, champ.test);
    const rep = (p, thr) => { const r = thresholdReport(yt, p, thr); return { accuracy: round(r.accuracy, 4), balanced_accuracy: round(r.balanced_accuracy, 4), recall: round(r.recall, 4), specificity: round(r.specificity, 4), precision: round(r.precision, 4), f1: round(r.f1, 4), tp: r.tp, fn: r.fn, fp: r.fp, auc: round(auc(yt, p), 4), logloss: round(logLoss(yt, p), 4), threshold: thr }; };
    let ungated = null;
    if (t.primary) {
      // 揭露：若不做顯著性閘門、只照驗證分數挑第一名，測試會是多少（不拿來改決定）。
      const best = [...decision.challengers].sort((a, b) => b.val - a.val)[0];
      const bc = cs.find((c) => c.id === best.id); const pb = bc.c.fitPredict(bc.train, bc.test);
      const ba = (yy, p, thr) => thresholdReport(yy, p, thr).balanced_accuracy;
      let s0 = SETTINGS.seed; const rnd = () => { s0 = (s0 * 1664525 + 1013904223) >>> 0; return s0 / 4294967296; };
      const ds = [];
      for (let b = 0; b < 5000; b++) { const idx = yt.map(() => Math.floor(rnd() * yt.length)); const yy = idx.map((i) => yt[i]); const a = ba(yy, idx.map((i) => pb[i]), bc.thr), c = ba(yy, idx.map((i) => pf[i]), champ.thr); if (a != null && c != null) ds.push(a - c); }
      ds.sort((x, y) => x - y);
      ungated = { note: '僅揭露：未通過閘門，不採用', id: best.id, val: round(best.val, 4), test: rep(pb, bc.thr), test_ba_diff_vs_fixed_ci95: [round(ds[Math.floor(0.025 * ds.length)], 4), round(ds[Math.floor(0.975 * ds.length)], 4)], p_not_better: round(ds.filter((d) => d <= 0).length / ds.length, 4) };
    }
    out.push({
      primary: !!t.primary,
      ungated_val_best_disclosure: ungated,
      ...decision,
      challengers: decision.challengers.map((c) => ({ ...c, val: round(c.val, 4), diff: round(c.diff, 4), ci95: c.ci95.map((v) => round(v, 4)) })),
      test_after_decision: {
        chosen: rep(pc, chosen.thr),
        fixed_champion: rep(pf, champ.thr),
        paired_bootstrap_chosen_vs_fixed: decision.chosen === champ.id ? null : pairedBootstrap(yt, pc, pf, { thrA: chosen.thr, thrB: champ.thr, B: 5000, seed: SETTINGS.seed })
      }
    });
  }
  return { settings: SETTINGS, protocol: '只用驗證 108–110 決定；測試 111–114 在決定後計算一次，不回頭調整。', tasks: out };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = runController();
  writeFileSync(join(HERE, '../results/champion-challenger.json'), JSON.stringify(r, null, 2) + '\n');
  for (const t of r.tasks) {
    console.log('==', t.task, '→', t.decision, t.chosen);
    for (const x of t.reasons) console.log('   ', x);
    console.log('   TEST chosen', JSON.stringify(t.test_after_decision.chosen));
    console.log('   TEST fixed ', JSON.stringify(t.test_after_decision.fixed_champion));
    if (t.ungated_val_best_disclosure) console.log('   UNGATED', JSON.stringify(t.ungated_val_best_disclosure));
    if (t.test_after_decision.paired_bootstrap_chosen_vs_fixed) console.log('   boot', JSON.stringify(t.test_after_decision.paired_bootstrap_chosen_vs_fixed));
    const top = [...t.challengers].sort((a, b) => b.diff - a.diff).slice(0, 4);
    for (const c of top) console.log('   top', c.id, 'thr', c.thr, c.val, c.diff, JSON.stringify(c.ci95), c.mcnemar ? c.mcnemar.p.toFixed(4) : '', c.recall ? JSON.stringify(c.recall) : '', JSON.stringify(c.checks), c.pass);
  }
}
