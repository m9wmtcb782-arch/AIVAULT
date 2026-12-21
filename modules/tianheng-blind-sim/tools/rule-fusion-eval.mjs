#!/usr/bin/env node
/**
 * 天衡：規則引擎融入 v2 月度排序模型的離線評估（只評估，不改引擎、不改頁面）。
 *
 * 1) 頁面「12 推理模型模組（規則模擬）」：ai-tax-jarvis-command.html 的 ENGINES 陣列，12 個固定分數，
 *    不讀任何資料、每個稅目都一樣（常數），時間軸是種子亂數的模擬事件。程式從頁面原文讀出 12 項，
 *    當成特徵加進模型，實測是否有任何資訊。
 * 2) 真正會讀資料的天衡規則引擎（src/reason.mjs）裡，能在年中預測時點合法算出的稅收規則，改成特徵：
 *    - R1 達成率分級規則（<50 重大／<70 高／<85 中／>=150 超收）套在「步調推估全年達成率」
 *    - R2 同一分級規則套在「前一年實際達成率」
 *    - R3 跨年度規則（|年增率|>=20 中、>=35 高）套在「累計至當月年增率」
 *    - R4 同一跨年度規則套在「前一年 vs 前兩年全年實徵」
 *    洩漏對照（不可採用）：R1 套在「當年全年實際達成率」＝標籤年終值。
 * 切分與 v2 完全相同：訓練 111–112、驗證 113、測試 114；標籤 y_strict；同一 MLP 超參數與種子。
 * 融合權重只用驗證年挑；測試年只在全部決定後算一次。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMofTaxBudgetCsv } from '../src/parse.mjs';
import { loadMonthly, PROTOCOL, champion } from '../../adaptive-weights/tools/monthly-gate.mjs';
import { initMlp, fitMlp, predictMlp } from '../../adaptive-weights/src/mlp.mjs';
import { initLogistic, fit as fitLogit, predict as predictLogit } from '../../adaptive-weights/src/logistic.mjs';
import { auc, round } from '../../adaptive-weights/src/metrics.mjs';
import { FIXED_PARAMS } from '../src/weights.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../../..');
const SEED = PROTOCOL.seed; const B = 2000; const LABEL = 'y_strict';
const T = FIXED_PARAMS.thresholds;

export function readPageEngines() {
  const html = readFileSync(join(ROOT, 'ai-tax-jarvis-command.html'), 'utf8');
  const m = /const ENGINES = \[([\s\S]*?)\];/.exec(html);
  if (!m) throw new Error('頁面找不到 ENGINES');
  return [...m[1].matchAll(/\{id:(\d+),name:"([^"]+)",score:(\d+),level:"(\w+)"\}/g)].map((x) => ({ id: +x[1], name: x[2], score: +x[3], level: x[4] }));
}
const achTier = (pct) => (pct == null ? 0 : pct < T.tax_achievement_critical ? 3 : pct < T.tax_achievement_high ? 2 : pct < T.tax_achievement_medium ? 1 : pct >= T.tax_overshoot_medium ? 1 : 0);
const yoyTier = (yoyPct) => (yoyPct == null || !Number.isFinite(yoyPct) ? 0 : Math.abs(yoyPct) >= T.yoy_high ? 2 : Math.abs(yoyPct) >= T.yoy_medium ? 1 : 0);

export const RULES = [
  { id: 'R1_ach_tier_pace', zh: '達成率分級規則×步調推估全年達成率', f: (r) => achTier(r.pace_achievement_pct) },
  { id: 'R2_ach_tier_prev', zh: '達成率分級規則×前一年實際達成率', f: (r, A) => achTier(A.get(`${r.year - 1}|${r.item}`)?.achievement_pct) },
  { id: 'R3_yoy_tier_ytd', zh: '跨年度規則×累計至當月年增率', f: (r) => yoyTier(100 * r.x[2]) },
  { id: 'R4_yoy_tier_prev', zh: '跨年度規則×前一年 vs 前兩年全年實徵', f: (r, A) => { const a = A.get(`${r.year - 1}|${r.item}`)?.actual_thousand, b = A.get(`${r.year - 2}|${r.item}`)?.actual_thousand; return a != null && b > 0 ? yoyTier(100 * (a / b - 1)) : 0; } }
];
const LEAK = { id: 'LEAK_ach_tier_actual', zh: '（洩漏對照）達成率分級規則×當年全年實際達成率', f: (r) => achTier(r.achievement_pct) };

function stdz(tr, k) { const n = tr.length; const mu = new Array(k).fill(0), sd = new Array(k).fill(0); for (const x of tr) for (let j = 0; j < k; j++) mu[j] += x[j] / n; for (const x of tr) for (let j = 0; j < k; j++) sd[j] += (x[j] - mu[j]) ** 2 / n; for (let j = 0; j < k; j++) sd[j] = Math.sqrt(sd[j]) || 1; return (X) => X.map((x) => x.map((v, j) => (v - mu[j]) / sd[j])); }
const cw = (y) => { const p = y.reduce((s, v) => s + v, 0), n = y.length; return y.map((v) => (v ? n / (2 * p) : n / (2 * (n - p)))); };
function mlpFitPredict(Xtr, ytr, Xs) { const z = stdz(Xtr, Xtr[0].length); const m = fitMlp(initMlp(Xtr[0].length, 8, SEED), z(Xtr), ytr, { epochs: 600, lr: 0.01, l2: 1e-2, weights: cw(ytr) }); return Xs.map((X) => Array.from(predictMlp(m, z(X)))); }

function clusterBoot(y, pa, pb, clusters) {
  const g = new Map(); clusters.forEach((c, i) => { if (!g.has(c)) g.set(c, []); g.get(c).push(i); }); const groups = [...g.values()];
  let s0 = SEED >>> 0; const rnd = () => { s0 = (s0 * 1664525 + 1013904223) >>> 0; return s0 / 4294967296; };
  const ds = [];
  for (let b = 0; b < B; b++) { const idx = groups.map(() => groups[Math.floor(rnd() * groups.length)]).flat(); const yy = idx.map((i) => y[i]); const a = auc(yy, idx.map((i) => pa[i])), c = auc(yy, idx.map((i) => pb[i])); if (a != null && c != null) ds.push(a - c); }
  ds.sort((a, b) => a - b);
  return { diff: round(auc(y, pa) - auc(y, pb), 4), ci95: [round(ds[Math.floor(0.025 * ds.length)], 4), round(ds[Math.floor(0.975 * ds.length)], 4)], p_not_better: round(ds.filter((d) => d <= 0).length / ds.length, 4) };
}

export function runRuleFusionEval() {
  const ds = loadMonthly();
  const man = JSON.parse(readFileSync(join(ROOT, 'data/national-audit/manifest.json'), 'utf8'));
  const a = man.datasets.find((d) => d.id === 'MOF-TAX-BUDGET-ACTUAL-16910');
  const ann = parseMofTaxBudgetCsv(readFileSync(join(ROOT, 'data/national-audit/raw', a.original_filename), 'utf8'), { retrieved_at: a.downloaded_at }).records;
  const A = new Map(ann.map((r) => [`${Number(r.fiscal_year)}|${r.item}`, r]));
  const rows = ds.rows.filter((r) => r[LABEL] != null);
  const yr = (lo, hi) => rows.filter((r) => r.year >= lo && r.year <= hi);
  const [tr, va, te] = [yr(...PROTOCOL.split.train), yr(...PROTOCOL.split.val), yr(...PROTOCOL.split.test)];
  const Y = (s) => s.map((r) => r[LABEL]);
  const engines = readPageEngines();
  const feat = (rules, extraConst = false) => (r) => [...r.x, ...rules.map((q) => q.f(r, A)), ...(extraConst ? engines.map((e) => e.score) : [])];
  const fitSet = (fx) => mlpFitPredict(tr.map(fx), Y(tr), [va.map(fx), te.map(fx)]);

  const fixed = champion(LABEL);
  const P = { fixed: [fixed(va), fixed(te)] };
  P.v2 = fitSet(feat([]));
  P.v2_plus_12_page_modules = fitSet(feat([], true));
  P.F1_v2_plus_rules = fitSet(feat(RULES));
  const ablation = RULES.map((q) => ({ id: q.id, zh: q.zh, drop_one: fitSet(feat(RULES.filter((x) => x !== q))), add_one: fitSet(feat([q])) }));
  const ruleOnly = (s) => s.map((r) => RULES.reduce((t, q) => t + q.f(r, A), 0) / 8);
  // F2：分數加權融合 p = (1−w)·v2 + w·規則分數；w 只在驗證年挑（0..1，步 0.1；同分取較小 w）
  const rv = ruleOnly(va), rt = ruleOnly(te);
  let bestW = 0, bestA = -1; const grid = [];
  for (let k = 0; k <= 10; k++) { const w = k / 10; const v = auc(Y(va), P.v2[0].map((p, i) => (1 - w) * p + w * rv[i])); grid.push({ w, val_auc: round(v, 4) }); if (v > bestA + 1e-9) { bestA = v; bestW = w; } }
  P.F2_blend = [P.v2[0].map((p, i) => (1 - bestW) * p + bestW * rv[i]), P.v2[1].map((p, i) => (1 - bestW) * p + bestW * rt[i])];
  P.rules_only = [rv, rt];
  // F3：堆疊。第二層邏輯斯迴歸只用訓練期內「111 訓→112 預測」的 v2 樣本外分數＋R1–R4 來學；驗證／測試都沒用到。
  const t111 = yr(111, 111), t112 = yr(112, 112);
  const [oof112] = mlpFitPredict(t111.map(feat([])), Y(t111), [t112.map(feat([]))]);
  const lg = (p) => Math.log(Math.max(1e-6, p) / Math.max(1e-6, 1 - p));
  const sx = (s, p) => s.map((r, i) => [lg(p[i]), ...RULES.map((q) => q.f(r, A))]);
  const X2 = sx(t112, oof112); const z2 = stdz(X2, X2[0].length);
  const st = fitLogit(initLogistic(X2[0].length, SEED), z2(X2), Y(t112), { epochs: 800, lr: 0.05, l2: 1e-2, weights: cw(Y(t112)) }).params;
  P.F3_stacking = [Array.from(predictLogit(st, z2(sx(va, P.v2[0])))), Array.from(predictLogit(st, z2(sx(te, P.v2[1]))))];
  P.LEAK_control = fitSet(feat([LEAK]));

  const cl = [va.map((r) => r.cluster), te.map((r) => r.cluster)];
  const row = (id, p) => ({ id, val_auc: round(auc(Y(va), p[0]), 4), test_auc: round(auc(Y(te), p[1]), 4),
    val_vs_v2: clusterBoot(Y(va), p[0], P.v2[0], cl[0]), test_vs_v2: clusterBoot(Y(te), p[1], P.v2[1], cl[1]),
    val_vs_fixed: clusterBoot(Y(va), p[0], P.fixed[0], cl[0]), test_vs_fixed: clusterBoot(Y(te), p[1], P.fixed[1], cl[1]) });
  const ids = ['fixed', 'v2', 'v2_plus_12_page_modules', 'rules_only', 'F1_v2_plus_rules', 'F2_blend', 'F3_stacking', 'LEAK_control'];
  const identical12 = P.v2_plus_12_page_modules.every((arr, k) => arr.every((p, i) => Math.abs(p - P.v2[k][i]) < 1e-12));
  return {
    format: 'tianheng-rule-fusion-eval-v1',
    protocol: { data_window: PROTOCOL.data_window, split: PROTOCOL.split, label: LABEL + '（全年實徵偏離全年預算超過 10 個百分點，16910 真實值）', metric: 'AUC', bootstrap: `整群（稅目×年度）bootstrap B=${B}，未做多重比較校正`, model: 'mlp h=8 l2=0.01 balanced epochs=600（與 v2 相同）', seed: SEED, test_used_for_selection: false },
    counts: { train: tr.length, val: va.length, test: te.length, val_pos: Y(va).reduce((s, v) => s + v, 0), test_pos: Y(te).reduce((s, v) => s + v, 0), val_clusters: new Set(cl[0]).size, test_clusters: new Set(cl[1]).size },
    page_12_modules: { source: 'ai-tax-jarvis-command.html const ENGINES', engines, per_item_input: false, note: '12 項是固定分數，不讀資料、所有稅目同值；時間軸是 seededRand 模擬事件。當特徵加入後標準化全為 0，不帶任何資訊；預測仍有微小差異，只因輸入維度改變使神經網路初始亂數不同（可當作雜訊大小的參考）。', predictions_identical_to_v2: identical12 },
    rules: RULES.map((q) => ({ id: q.id, zh: q.zh })),
    blend_grid_val: grid, blend_w_chosen_on_val: bestW,
    results: ids.map((id) => row(id, P[id])),
    ablation: ablation.map((x) => ({ id: x.id, zh: x.zh, drop_one: row('F1−' + x.id, x.drop_one), add_one: row('v2+' + x.id, x.add_one) })),
    leakage: { control: LEAK.zh, note: '只當對照，證明若用標籤年終值會得到不實的高分；R1–R4 只用預測當月以前已公布的資料。' }
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = runRuleFusionEval();
  writeFileSync(join(HERE, '../results/rule-fusion-eval.json'), JSON.stringify(r, null, 2) + '\n');
  for (const x of r.results) console.log(x.id.padEnd(26), x.val_auc, x.test_auc, 'vs v2 val', JSON.stringify(x.val_vs_v2.ci95), 'test', x.test_vs_v2.diff, JSON.stringify(x.test_vs_v2.ci95), 'vs fixed test', x.test_vs_fixed.diff, JSON.stringify(x.test_vs_fixed.ci95));
  for (const x of r.ablation) console.log(x.id, 'drop', x.drop_one.val_auc, x.drop_one.test_auc, 'add', x.add_one.val_auc, x.add_one.test_auc, JSON.stringify(x.add_one.test_vs_v2.ci95));
  console.log('w', r.blend_w_chosen_on_val, 'identical12', r.page_12_modules.predictions_identical_to_v2, JSON.stringify(r.counts));
}
