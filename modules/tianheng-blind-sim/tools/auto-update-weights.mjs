#!/usr/bin/env node
/**
 * 每週自動更新「變動」權重（草稿；由 .github/workflows/national-audit-refresh.yml 呼叫）。
 *
 * 只在官方 16910 原始檔 SHA-256 變了（或 --force）時才做事：
 *   1. 依目前最新有完整標籤的年度 L 動態切分：訓練 ≤ L-3、驗證 L-2..L；門檻只用訓練期內時間序列 CV 選（不碰驗證）。
 *   2. 事先固定的唯一挑戰者（k=1）：邏輯斯 10 特徵、l2=0.01、類別平衡、門檻依平衡正確率。
 *      （偵測優先：使用者 2026-11-29「目的是找出財政部稅收問題」。）
 *   3. 冠軍＝固定模式（固定規則：去年被固定門檻判異常→預測今年也異常）。
 *      採用條件：驗證平衡正確率至少高 0.02、成對 bootstrap 95% 下界 > 0、召回率不比固定低超過 0.05，
 *      而且舊任務不退步：在同一驗證窗，新權重的平衡正確率不低於「目前採用中的變動權重」超過 0.01。
 *   4. 任何一項不過就維持固定。無論結果如何都寫出版本化權重檔與決策紀錄（含理由）。
 * 不部署、不寫資料庫、不覆寫 v1 權重檔；引擎預設仍是固定模式。
 */
import { readFileSync, writeFileSync, existsSync, appendFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTaxDataset, FEATURE_NAMES, TAX_RULE } from '../../adaptive-weights/tasks/tianheng-tax.mjs';
import { initLogistic, fit, predict } from '../../adaptive-weights/src/logistic.mjs';
import { thresholdReport, auc, round } from '../../adaptive-weights/src/metrics.mjs';
import { championChallenger } from '../../adaptive-weights/src/champion.mjs';
import { fingerprintGroups, sha256Hex } from '../../adaptive-weights/src/sha256.mjs';
import { canonical, verifyArtifact } from '../src/weights.mjs';
import { loadMonthly } from '../../adaptive-weights/tools/monthly-gate.mjs';
import { trainMonthlyRank, MONTHLY_RANK_PATH } from './build-monthly-rank.mjs';
import { predictMlp } from '../../adaptive-weights/src/mlp.mjs';
import { verifyMonthlyRankArtifact } from '../src/monthly-rank.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../../..');
export const AUTO_DIR = join(ROOT, 'modules/tianheng-blind-sim/weights/auto');
const V1 = join(ROOT, 'modules/tianheng-blind-sim/weights/tianheng-weights.v1.json');
const SEED = 20261129;
export const POLICY = Object.freeze({
  challenger: { kind: 'logistic', features: 'v1(10)', l2: 1e-2, epochs: 800, lr: 0.05, class_weight: 'balanced', threshold_by: 'inner_cv_balanced_accuracy' },
  metric: 'balanced_accuracy', margin: 0.02, alpha: 0.05, B: 5000, max_recall_drop: 0.05, anchor_max_regress: 0.01
});

const inYears = (rows, a, b) => rows.filter((r) => r.year >= a && r.year <= b);
function std(train) {
  const d = train[0].x.length, n = train.length; const mu = new Array(d).fill(0), sd = new Array(d).fill(0);
  for (const r of train) for (let j = 0; j < d; j++) mu[j] += r.x[j] / n;
  for (const r of train) for (let j = 0; j < d; j++) sd[j] += (r.x[j] - mu[j]) ** 2 / n;
  for (let j = 0; j < d; j++) sd[j] = Math.sqrt(sd[j]) || 1;
  return { mu, sd, X: (rows) => rows.map((r) => r.x.map((v, j) => (v - mu[j]) / sd[j])) };
}
function classWeights(y) { const n = y.length, p = y.reduce((s, v) => s + v, 0); return y.map((v) => (v ? n / (2 * p) : n / (2 * (n - p)))); }
function train(rows) {
  const s = std(rows); const y = rows.map((r) => r.y);
  const m = fit(initLogistic(FEATURE_NAMES.length, SEED), s.X(rows), y, { epochs: POLICY.challenger.epochs, lr: POLICY.challenger.lr, l2: POLICY.challenger.l2, weights: classWeights(y) }).params;
  return { s, m, score: (rr) => Array.from(predict(m, s.X(rr))) };
}
function pickThr(y, p) {
  let best = 0.5, bv = -1;
  for (let k = 5; k <= 95; k++) { const t = k / 100; const v = thresholdReport(y, p, t).balanced_accuracy ?? -1; if (v > bv + 1e-12 || (Math.abs(v - bv) < 1e-12 && Math.abs(t - 0.5) < Math.abs(best - 0.5))) { bv = v; best = t; } }
  return best;
}
const rep = (y, p, thr) => { const r = thresholdReport(y, p, thr); return { n: y.length, positives: y.reduce((s, v) => s + v, 0), threshold: thr, balanced_accuracy: round(r.balanced_accuracy, 4), recall: round(r.recall, 4), specificity: round(r.specificity, 4), precision: round(r.precision, 4), accuracy: round(r.accuracy, 4), auc: round(auc(y, p), 4), tp: r.tp, fn: r.fn, fp: r.fp }; };

function loadData() {
  const manifest = JSON.parse(readFileSync(join(ROOT, 'data/national-audit/manifest.json'), 'utf8'));
  const entry = manifest.datasets.find((d) => d.id === 'MOF-TAX-BUDGET-ACTUAL-16910');
  const raw = readFileSync(join(ROOT, 'data/national-audit/raw', entry.original_filename));
  const sha = createHash('sha256').update(raw).digest('hex');
  if (sha !== entry.sha256) throw new Error('原始檔 SHA 與 manifest 不符，停止（不更新權重）');
  return { entry, sha, rows: buildTaxDataset(raw.toString('utf8'), { retrieved_at: entry.downloaded_at }).rows.filter((r) => r.y != null) };
}

/** 讀目前採用中的變動權重：state.json 指向的 auto 檔，沒有就用 v1。 */
function currentLearned(state) {
  if (state && state.adopted_file) {
    const d = JSON.parse(readFileSync(join(AUTO_DIR, state.adopted_file), 'utf8'));
    return { id: state.adopted_file, L: d.learned };
  }
  const d = JSON.parse(readFileSync(V1, 'utf8')); verifyArtifact(d);
  return { id: 'tianheng-weights.v1.json', L: d.learned };
}

export function decide({ force = false, write = true } = {}) {
  const statePath = join(AUTO_DIR, 'state.json');
  const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : null;
  const { entry, sha, rows } = loadData();
  if (!force && state && state.last_data_sha256 === sha) return { skipped: true, reason: `官方 16910 原始檔沒有變（SHA ${sha.slice(0, 12)}），不重訓。` };

  const L = Math.max(...rows.map((r) => r.year)), first = Math.min(...rows.map((r) => r.year));
  const split = { train: [first, L - 3], val: [L - 2, L], inner_cv: [[[first, L - 11], [L - 10, L - 7]], [[first, L - 7], [L - 6, L - 3]]] };
  const tr = inYears(rows, ...split.train), va = inYears(rows, ...split.val);
  const yv = va.map((r) => r.y);
  const py = [], pp = [];
  for (const [[a, b], [c, d]] of split.inner_cv) { const m = train(inYears(rows, a, b)); const te = inYears(rows, c, d); m.score(te).forEach((p, i) => { py.push(te[i].y); pp.push(p); }); }
  const thr = pickThr(py, pp);
  const cand = train(tr); const pc = cand.score(va);
  const pf = va.map((r) => (r.x[3] ? 0.99 : 0.01));
  const cur = currentLearned(state);
  const pcur = Array.from(predict({ w: Float64Array.from(cur.L.w), b: Float64Array.from(cur.L.b) }, va.map((r) => r.x.map((v, j) => (v - cur.L.standardizer.mu[j]) / cur.L.standardizer.sd[j]))));
  const curThr = cur.L.early_warning_threshold ?? 0.5;

  const gate = championChallenger({ task: '變動權重自動更新（規則異常事前預警，偵測優先）', y: yv, metric: POLICY.metric, champion: { id: 'fixed', p: pf, thr: 0.5 }, challengers: [{ id: 'retrained_mutable', p: pc, thr }], margin: POLICY.margin, alpha: POLICY.alpha, B: POLICY.B, seed: SEED, max_recall_drop: POLICY.max_recall_drop });
  const baNew = thresholdReport(yv, pc, thr).balanced_accuracy, baCur = thresholdReport(yv, pcur, curThr).balanced_accuracy;
  const anchor = { current: cur.id, current_val_ba: round(baCur, 4), new_val_ba: round(baNew, 4), pass: baNew >= baCur - POLICY.anchor_max_regress };
  const adopt = gate.decision === 'adjust' && anchor.pass;
  const reasons = [...gate.reasons, anchor.pass ? `舊任務不退步：新 ${anchor.new_val_ba} ≥ 目前（${cur.id}）${anchor.current_val_ba} − ${POLICY.anchor_max_regress}。` : `舊任務退步：新 ${anchor.new_val_ba} < 目前（${cur.id}）${anchor.current_val_ba} − ${POLICY.anchor_max_regress}，不採用。`, adopt ? '結論：採用新的變動權重（引擎預設仍為固定；auto 模式要另行核准才接上）。' : '結論：維持固定。'];

  const learned = {
    kind: 'logistic_regression_early_warning', feature_names: [...FEATURE_NAMES],
    standardizer: { mu: cand.s.mu, sd: cand.s.sd }, w: Array.from(cand.m.w), b: Array.from(cand.m.b),
    sha256: fingerprintGroups({ w: cand.m.w, b: cand.m.b }), early_warning_threshold: thr,
    provenance: { data_source: entry.original_filename, data_sha256: sha, official_url: entry.official_url, downloaded_at: entry.downloaded_at, label_definition: `達成率 < ${TAX_RULE.shortfall_below}% 或 >= ${TAX_RULE.overshoot_at_or_above}%`, split, seed: SEED, policy: POLICY, official_findings_used: false }
  };
  const doc = {
    format: 'tianheng-weights-auto-v1',
    status: adopt ? 'adopted_candidate' : 'rejected_keep_fixed',
    note: '研究原型：測試模型，不是完成的模型；預警是模型推論，不是事實或違法判定。',
    learned,
    validation: { years: split.val, fixed: rep(yv, pf, 0.5), new_mutable: rep(yv, pc, thr), current_mutable: { id: cur.id, ...rep(yv, pcur, curThr) } },
    gate: { decision: adopt ? 'adjust' : 'keep_fixed', reasons, challenger: gate.challengers[0], anchor }
  };
  doc.sha256 = sha256Hex(canonical(doc));
  const file = `tianheng-weights.auto.${sha.slice(0, 12)}.json`;
  const log = { at: new Date().toISOString(), data_sha256: sha, file, weights_sha256: doc.sha256, learned_sha256: learned.sha256, decision: doc.gate.decision, reasons };
  if (write) {
    mkdirSync(AUTO_DIR, { recursive: true });
    writeFileSync(join(AUTO_DIR, file), JSON.stringify(doc, null, 2) + '\n');
    appendFileSync(join(AUTO_DIR, 'decisions.jsonl'), JSON.stringify(log) + '\n');
    writeFileSync(statePath, JSON.stringify({ last_data_sha256: sha, last_file: file, adopted_file: adopt ? file : (state && state.adopted_file) || null, recommended_mode: adopt ? 'mutable' : 'fixed', engine_default: 'fixed' }, null, 2) + '\n');
  }
  return { skipped: false, file, doc, log };
}

/**
 * 月度 strict10 排序模型的自動更新（同一套冠軍／挑戰者閘門）：
 * 16910 或 i2401 任一 SHA 改變才執行。訓練 ≤ L−3、驗證 L−2..L；唯一挑戰者＝已採用的規格（mlp h=8、l2=0.01、類別平衡）重訓；
 * 冠軍＝固定步調規則；指標 AUC、整群（稅目×年度）bootstrap 95% 下界 > 0、至少 +0.02；
 * 舊任務不退步：同一驗證窗 AUC 不低於目前採用中的月度模型 0.01 以上。結果寫版本化檔與決策紀錄。
 */
export const MONTHLY_POLICY = Object.freeze({ challenger: 'mlp_h=8_l2=0.01_balanced（重訓）', champion: 'pace_rule', metric: 'auc', margin: 0.02, alpha: 0.05, B: 2000, bootstrap: 'cluster(item×year)', anchor_max_regress: 0.01 });
function scoreMonthly(model, rows) { return Array.from(predictMlp({ W1: Float64Array.from(model.params.W1), b1: Float64Array.from(model.params.b1), w2: Float64Array.from(model.params.w2), b2: Float64Array.from(model.params.b2), d: model.d, h: model.h }, rows.map((r) => r.x.map((v, j) => (v - model.mu[j]) / model.sd[j])))); }
export function decideMonthly({ force = false, write = true } = {}) {
  const statePath = join(AUTO_DIR, 'state.json');
  const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : {};
  const manifest = JSON.parse(readFileSync(join(ROOT, 'data/national-audit/manifest.json'), 'utf8'));
  const shaOf = (id) => manifest.datasets.find((d) => d.id === id).sha256;
  const key = `${shaOf('MOF-TAX-BUDGET-ACTUAL-16910')}+${shaOf('MOF-TAX-MONTHLY-I2401')}`;
  if (!force && state.last_monthly_key === key) return { skipped: true, reason: '16910 與 i2401 原始檔都沒有變，不重訓月度模型。' };
  const ds = loadMonthly();
  const rows = ds.rows.filter((r) => r.y != null);
  const L = Math.max(...rows.map((r) => r.year)), first = Math.min(...rows.map((r) => r.year));
  const split = { train: [first, L - 3], val: [L - 2, L] };
  const tr = inYears(rows, ...split.train), va = inYears(rows, ...split.val);
  const yv = va.map((r) => r.y_strict);
  const { mu, sd, m } = trainMonthlyRank(tr, SEED);
  const cand = { d: m.d, h: m.h, mu, sd, params: { W1: Array.from(m.W1), b1: Array.from(m.b1), w2: Array.from(m.w2), b2: Array.from(m.b2) } };
  const pc = scoreMonthly(cand, va);
  const pf = va.map((r) => (Math.abs(r.pace_achievement_pct - 100) > 10 ? 0.99 : 0.01));
  let curId = 'tianheng-monthly-rank.v1.json', curModel;
  if (state.adopted_monthly_file) { curId = state.adopted_monthly_file; curModel = JSON.parse(readFileSync(join(AUTO_DIR, curId), 'utf8')).model; }
  else { const d = JSON.parse(readFileSync(MONTHLY_RANK_PATH, 'utf8')); verifyMonthlyRankArtifact(d); curModel = d.model; }
  const pcur = scoreMonthly(curModel, va);
  const gate = championChallenger({ task: '月度 strict10 排序自動更新', y: yv, metric: 'auc', champion: { id: 'pace_rule', p: pf, thr: 0.5 }, challengers: [{ id: 'retrained_monthly_rank', p: pc, thr: 0.5 }], margin: MONTHLY_POLICY.margin, alpha: MONTHLY_POLICY.alpha, B: MONTHLY_POLICY.B, seed: SEED, clusters: va.map((r) => r.cluster) });
  const aNew = auc(yv, pc), aCur = auc(yv, pcur);
  const anchor = { current: curId, current_val_auc: round(aCur, 4), new_val_auc: round(aNew, 4), pass: aNew >= aCur - MONTHLY_POLICY.anchor_max_regress, note: curId === 'tianheng-monthly-rank.v1.json' && split.val[0] <= 107 ? '目前模型訓練年度與驗證窗重疊' : null };
  const adopt = gate.decision === 'adjust' && anchor.pass;
  const reasons = [...gate.reasons, anchor.pass ? `舊任務不退步：新 AUC ${anchor.new_val_auc} ≥ 目前（${curId}）${anchor.current_val_auc} − ${MONTHLY_POLICY.anchor_max_regress}。` : `舊任務退步：新 AUC ${anchor.new_val_auc} < 目前（${curId}）${anchor.current_val_auc} − ${MONTHLY_POLICY.anchor_max_regress}，不採用。`, adopt ? '結論：採用重訓的月度排序模型（引擎改用此檔需另行核准）。' : '結論：維持目前月度模型／固定步調規則。'];
  const doc = {
    format: 'tianheng-monthly-rank-auto-v1', status: adopt ? 'adopted_candidate' : 'rejected_keep_current',
    note: '研究原型：測試模型；排序是模型推論，不是事實或違法判定。',
    model: { ...cand, sha256: fingerprintGroups({ W1: m.W1, b1: m.b1, w2: m.w2, b2: m.b2 }), feature_names: ds.feature_names, train_years: split.train, seed: SEED },
    data: { key, policy: MONTHLY_POLICY, split, clusters_val: new Set(va.map((r) => r.cluster)).size },
    validation: { years: split.val, fixed_pace_rule_auc: round(auc(yv, pf), 4), new_auc: round(aNew, 4), current_auc: round(aCur, 4) },
    gate: { decision: adopt ? 'adjust' : 'keep_current', reasons, challenger: gate.challengers[0], anchor }
  };
  doc.sha256 = sha256Hex(canonical(doc));
  const file = `tianheng-monthly-rank.auto.${createHash('sha256').update(key).digest('hex').slice(0, 12)}.json`;
  const log = { at: new Date().toISOString(), kind: 'monthly_rank', data_key: key, file, weights_sha256: doc.sha256, model_sha256: doc.model.sha256, decision: doc.gate.decision, reasons };
  if (write) {
    mkdirSync(AUTO_DIR, { recursive: true });
    writeFileSync(join(AUTO_DIR, file), JSON.stringify(doc, null, 2) + '\n');
    appendFileSync(join(AUTO_DIR, 'decisions.jsonl'), JSON.stringify(log) + '\n');
    const st = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : {};
    writeFileSync(statePath, JSON.stringify({ ...st, last_monthly_key: key, last_monthly_file: file, adopted_monthly_file: adopt ? file : (st.adopted_monthly_file || null), monthly_engine_default: 'tianheng-monthly-rank.v1.json' }, null, 2) + '\n');
  }
  return { skipped: false, file, doc, log };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const write = !process.argv.includes('--dry-run');
  const r = decide({ force: process.argv.includes('--force'), write });
  if (r.skipped) console.log(r.reason);
  else {
    console.log(JSON.stringify({ file: r.file, decision: r.doc.gate.decision, validation: r.doc.validation, challenger: r.doc.gate.challenger, anchor: r.doc.gate.anchor }, null, 1));
    for (const s of r.log.reasons) console.log(' -', s);
  }
  const mr = decideMonthly({ force: process.argv.includes('--force') || process.argv.includes('--force-monthly'), write });
  if (mr.skipped) console.log(mr.reason);
  else {
    console.log(JSON.stringify({ file: mr.file, decision: mr.doc.gate.decision, validation: mr.doc.validation, anchor: mr.doc.gate.anchor }, null, 1));
    for (const s of mr.log.reasons) console.log(' -', s);
  }
}
