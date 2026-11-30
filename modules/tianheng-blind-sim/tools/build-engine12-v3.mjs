#!/usr/bin/env node
/**
 * v3 候選：把 12 推理引擎（src/engine12.mjs 資料化版本）融入月度 strict10 小模型。
 * 切分與 v2 相同：訓練 111–112、驗證 113、測試 114；同一 MLP 超參數與種子。
 * 候選（只用驗證年挑選）：
 *   A 特徵融合：v2 14 特徵＋12 引擎特徵 → MLP
 *   B 堆疊：第二層邏輯斯，只用訓練期內 111→112 的 v2 樣本外分數＋12 引擎訓練
 *   C 分數加權：(1−w)·v2 + w·引擎共識，w∈{0..1} 只在驗證年挑
 * 閘門（同 v2 精神）：驗證 AUC 比 v2 高 ≥ 0.02 且整群 bootstrap 差異下界 > 0 才「採用」，否則寫出檔案但標「未通過，不採用」。
 * 測試年只在挑選後算一次。不切換引擎、不改頁面。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMofTaxBudgetCsv } from '../src/parse.mjs';
import { ENGINE12, engine12Features, totalYoyMap } from '../src/engine12.mjs';
import { loadMonthly, PROTOCOL, champion } from '../../adaptive-weights/tools/monthly-gate.mjs';
import { MONTHLY_FEATURE_NAMES } from '../../adaptive-weights/tasks/tianheng-monthly.mjs';
import { initMlp, fitMlp, predictMlp } from '../../adaptive-weights/src/mlp.mjs';
import { initLogistic, fit as fitLogit, predict as predictLogit } from '../../adaptive-weights/src/logistic.mjs';
import { auc, round } from '../../adaptive-weights/src/metrics.mjs';
import { fingerprintGroups, sha256Hex } from '../../adaptive-weights/src/sha256.mjs';
import { canonical } from '../src/weights.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../../..');
const OUT = join(HERE, '../weights/tianheng-monthly-rank.v3-engine12.json');
const RES = join(HERE, '../results/engine12-v3-eval.json');
const SEED = PROTOCOL.seed, B = 2000, L = 'y_strict', MARGIN = 0.02;
const HP = { h: 8, l2: 1e-2, epochs: 600, lr: 0.01, class_weight: 'balanced' };

const stdz = (Xtr) => { const k = Xtr[0].length, n = Xtr.length; const mu = new Array(k).fill(0), sd = new Array(k).fill(0); for (const x of Xtr) for (let j = 0; j < k; j++) mu[j] += x[j] / n; for (const x of Xtr) for (let j = 0; j < k; j++) sd[j] += (x[j] - mu[j]) ** 2 / n; for (let j = 0; j < k; j++) sd[j] = Math.sqrt(sd[j]) || 1; return { mu, sd, z: (X) => X.map((x) => x.map((v, j) => (v - mu[j]) / sd[j])) }; };
const cw = (y) => { const p = y.reduce((s, v) => s + v, 0), n = y.length; return y.map((v) => (v ? n / (2 * p) : n / (2 * (n - p)))); };
function mlp(Xtr, ytr) { const s = stdz(Xtr); const m = fitMlp(initMlp(Xtr[0].length, HP.h, SEED), s.z(Xtr), ytr, { epochs: HP.epochs, lr: HP.lr, l2: HP.l2, weights: cw(ytr) }); return { s, m, p: (X) => Array.from(predictMlp(m, s.z(X))) }; }
function boot(y, pa, pb, cl) {
  const g = new Map(); cl.forEach((c, i) => { if (!g.has(c)) g.set(c, []); g.get(c).push(i); }); const G = [...g.values()];
  let s0 = SEED >>> 0; const rnd = () => { s0 = (s0 * 1664525 + 1013904223) >>> 0; return s0 / 4294967296; }; const ds = [];
  for (let b = 0; b < B; b++) { const ix = G.map(() => G[Math.floor(rnd() * G.length)]).flat(); const yy = ix.map((i) => y[i]); const a = auc(yy, ix.map((i) => pa[i])), c = auc(yy, ix.map((i) => pb[i])); if (a != null && c != null) ds.push(a - c); }
  ds.sort((a, b) => a - b); return { diff: round(auc(y, pa) - auc(y, pb), 4), ci95: [round(ds[Math.floor(0.025 * ds.length)], 4), round(ds[Math.floor(0.975 * ds.length)], 4)] };
}

export function buildEngine12V3() {
  const ds = loadMonthly();
  const man = JSON.parse(readFileSync(join(ROOT, 'data/national-audit/manifest.json'), 'utf8'));
  const a = man.datasets.find((d) => d.id === 'MOF-TAX-BUDGET-ACTUAL-16910');
  const ann = parseMofTaxBudgetCsv(readFileSync(join(ROOT, 'data/national-audit/raw', a.original_filename), 'utf8'), { retrieved_at: a.downloaded_at }).records;
  const A = new Map(ann.map((r) => [`${Number(r.fiscal_year)}|${r.item}`, r]));
  const TY = totalYoyMap(ds.rows);
  const rows = ds.rows.filter((r) => r[L] != null).map((r) => ({ ...r, e: engine12Features(r, A, TY) }));
  const yr = (lo, hi) => rows.filter((r) => r.year >= lo && r.year <= hi);
  const tr = yr(...PROTOCOL.split.train), va = yr(...PROTOCOL.split.val), te = yr(...PROTOCOL.split.test);
  const Y = (s) => s.map((r) => r[L]); const cl = (s) => s.map((r) => r.cluster);
  const fx = (r) => [...r.x, ...r.e], fv2 = (r) => r.x;
  const fixed = champion(L);
  const v2 = mlp(tr.map(fv2), Y(tr)); const pv2 = [v2.p(va.map(fv2)), v2.p(te.map(fv2))];
  // A
  const mA = mlp(tr.map(fx), Y(tr)); const pA = [mA.p(va.map(fx)), mA.p(te.map(fx))];
  // B
  const t111 = yr(111, 111), t112 = yr(112, 112);
  const oof = mlp(t111.map(fv2), Y(t111)).p(t112.map(fv2));
  const lg = (p) => Math.log(Math.max(1e-6, p) / Math.max(1e-6, 1 - p));
  const sx = (s, p) => s.map((r, i) => [lg(p[i]), ...r.e]);
  const X2 = sx(t112, oof); const s2 = stdz(X2);
  const st = fitLogit(initLogistic(X2[0].length, SEED), s2.z(X2), Y(t112), { epochs: 800, lr: 0.05, l2: 1e-2, weights: cw(Y(t112)) }).params;
  const pB = [Array.from(predictLogit(st, s2.z(sx(va, pv2[0])))), Array.from(predictLogit(st, s2.z(sx(te, pv2[1]))))];
  // C
  let w = 0, best = -1; const grid = [];
  for (let k = 0; k <= 10; k++) { const ww = k / 10; const v = auc(Y(va), pv2[0].map((p, i) => (1 - ww) * p + ww * va[i].e[11])); grid.push({ w: ww, val_auc: round(v, 4) }); if (v > best + 1e-9) { best = v; w = ww; } }
  const pC = [pv2[0].map((p, i) => (1 - w) * p + w * va[i].e[11]), pv2[1].map((p, i) => (1 - w) * p + w * te[i].e[11])];
  // 只看驗證挑選
  const cands = { A_feature_fusion: pA, B_stacking: pB, C_blend: pC };
  const valRank = Object.entries(cands).map(([id, p]) => ({ id, val_auc: round(auc(Y(va), p[0]), 4), val_vs_v2: boot(Y(va), p[0], pv2[0], cl(va)) })).sort((x, y) => y.val_auc - x.val_auc);
  const chosen = valRank[0];
  const passed = chosen.val_vs_v2.diff >= MARGIN && chosen.val_vs_v2.ci95[0] > 0;
  // 決定後才算測試
  const pf = [fixed(va), fixed(te)];
  const row = (id, p) => ({ id, val_auc: round(auc(Y(va), p[0]), 4), test_auc: round(auc(Y(te), p[1]), 4), val_vs_v2: boot(Y(va), p[0], pv2[0], cl(va)), test_vs_v2: boot(Y(te), p[1], pv2[1], cl(te)), val_vs_fixed: boot(Y(va), p[0], pf[0], cl(va)), test_vs_fixed: boot(Y(te), p[1], pf[1], cl(te)) });
  const results = [row('fixed', pf), row('v2', pv2), ...Object.entries(cands).map(([id, p]) => row(id, p))];
  // 逐引擎消融（A 拿掉一個引擎）
  const ablation = ENGINE12.map((E, j) => { const f = (r) => [...r.x, ...r.e.filter((_, k) => k !== j)]; const m = mlp(tr.map(f), Y(tr)); return { id: E.id, name: E.name, ...row('A−' + E.key, [m.p(va.map(f)), m.p(te.map(f))]) }; });

  const status = passed ? '通過驗證閘門（仍是研究原型，未切換引擎）' : '未通過驗證閘門：驗證年沒有比 v2 高 0.02 且區間下界 > 0，所以不採用；只供審閱，不切換引擎。';
  const model = { kind: 'mlp_tanh_1hidden', id: 'mlp_h=8_l2=0.01_balanced+engine12', d: MONTHLY_FEATURE_NAMES.length + 12, h: HP.h, feature_names: [...MONTHLY_FEATURE_NAMES, ...ENGINE12.map((e) => e.key)], mu: mA.s.mu, sd: mA.s.sd, params: { W1: Array.from(mA.m.W1), b1: Array.from(mA.m.b1), w2: Array.from(mA.m.w2), b2: Array.from(mA.m.b2) }, sha256: fingerprintGroups({ W1: mA.m.W1, b1: mA.m.b1, w2: mA.m.w2, b2: mA.m.b2 }), hyperparameters: HP, seed: SEED, train_years: PROTOCOL.split.train };
  const stacker = { kind: 'logistic', inputs: ['logit(v2)', ...ENGINE12.map((e) => e.key)], trained_on: '112（v2 以 111 訓練的樣本外分數）', mu: s2.mu, sd: s2.sd, w: Array.from(st.w), b: Array.from(st.b) };
  const doc = {
    format: 'tianheng-monthly-rank-v3-engine12-candidate', task: 'strict10_ranking_monthly', data_window: PROTOCOL.data_window, status, adopted: passed,
    engine12_manifest: { source_code: 'modules/tianheng-blind-sim/src/engine12.mjs', names_match_page_ENGINES: true, note: '頁面 ENGINES 的固定分數不讀資料、無法學習；此處每個引擎改成逐稅目逐月的真實資料計算，名稱與 id 與頁面一致。只用預測當月以前已公布的資料。', engines: ENGINE12, fusion: { chosen_on_validation: chosen.id, candidates: ['A_feature_fusion：12 引擎輸出接在 v2 的 14 個特徵後面，第 15–26 個輸入', 'B_stacking：第二層邏輯斯（stacker 參數如下）', `C_blend：(1−w)·v2＋w·引擎 12 共識，驗證挑出 w=${w}`] } },
    model, stacker, blend: { w, grid_val: grid },
    gate: { rule: `驗證 AUC − v2 ≥ ${MARGIN} 且整群 bootstrap 95% 下界 > 0`, validation_ranking: valRank, passed },
    provenance: { monthly_dataset: 'MOF-TAX-MONTHLY-I2401', annual_dataset: 'MOF-TAX-BUDGET-ACTUAL-16910', official_findings_used: false, test_used_for_selection: false }
  };
  doc.sha256 = sha256Hex(canonical(doc));
  const res = { format: 'tianheng-engine12-v3-eval-v1', protocol: { split: PROTOCOL.split, label: L, bootstrap: `整群（稅目×年度）B=${B}，未做多重比較校正`, test_used_for_selection: false }, counts: { train: tr.length, val: va.length, test: te.length, val_clusters: new Set(cl(va)).size, test_clusters: new Set(cl(te)).size }, chosen: chosen.id, passed, blend_w: w, results, ablation, artifact_sha256: doc.sha256, model_sha256: model.sha256 };
  return { doc, res };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { doc, res } = buildEngine12V3();
  writeFileSync(OUT, JSON.stringify(doc, null, 2) + '\n'); writeFileSync(RES, JSON.stringify(res, null, 2) + '\n');
  for (const x of res.results) console.log(x.id.padEnd(18), x.val_auc, x.test_auc, 'v2 val', JSON.stringify(x.val_vs_v2), 'v2 test', JSON.stringify(x.test_vs_v2), 'fx test', JSON.stringify(x.test_vs_fixed), 'fx val', JSON.stringify(x.val_vs_fixed));
  for (const x of res.ablation) console.log(x.id, x.name, x.val_auc, x.test_auc);
  console.log('chosen', res.chosen, 'passed', res.passed, 'w', res.blend_w, doc.sha256.slice(0, 12), JSON.stringify(res.counts));
}
