#!/usr/bin/env node
/**
 * 真實資料實驗：天衡稅收風險權重＋NCL 位元組模型，三種模式（固定／變動／應需求變動）。
 * 全部 CPU、免費、不連網。結果寫到 results/，數字皆為本次執行實測。
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WeightStore, MODES } from '../src/store.mjs';
import { selectMode, mutableGate } from '../src/policy.mjs';
import { initLogistic, predict, fit } from '../src/logistic.mjs';
import { binaryReport, roundReport, logLoss } from '../src/metrics.mjs';
import { fingerprintGroups, sha256Hex } from '../src/sha256.mjs';
import { initByteLM, trainByteLM, bitsPerByte, probeOutputs } from '../src/bytelm.mjs';
import { buildTaxDataset, temporalSplit, standardizer, FEATURE_NAMES } from '../tasks/tianheng-tax.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const MOD = resolve(HERE, '..');
const ROOT = resolve(MOD, '../..');
const OUT = join(MOD, 'results');
mkdirSync(OUT, { recursive: true });
const decisions = [];
const decide = (req) => { const d = selectMode(req); decisions.push(d); return d; };
const hashF64 = (a) => sha256Hex(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
const ms = (t0) => Math.round((performance.now() - t0) * 10) / 10;

export function runTianheng() {
  const t0 = performance.now();
  const manifest = JSON.parse(readFileSync(join(ROOT, 'data/national-audit/manifest.json'), 'utf8'));
  const entry = manifest.datasets.find((d) => d.id === 'MOF-TAX-BUDGET-ACTUAL-16910');
  const raw = readFileSync(join(ROOT, 'data/national-audit/raw', entry.original_filename));
  const sha = createHash('sha256').update(raw).digest('hex');
  if (sha !== entry.sha256) throw new Error('原始檔 SHA 不符，停止（不造假）');
  const ds = buildTaxDataset(raw.toString('utf8'), { retrieved_at: entry.downloaded_at });
  const sp = temporalSplit(ds.rows);
  const st = standardizer(sp.train);
  const X = { train: st.apply(sp.train), val: st.apply(sp.val), test: st.apply(sp.test) };
  const Y = (rows, k = 'y') => rows.map((r) => r[k]);
  const rep = (g, split, k = 'y') => roundReport(binaryReport(Y(sp[split], k), predict(g, X[split])));
  const persistence = (split, k = 'y') => roundReport(binaryReport(Y(sp[split], k), sp[split].map((r) => r.x[3] ? 0.99 : 0.01)));

  const store = new WeightStore(initLogistic(FEATURE_NAMES.length, 20261129), { seed: 20261129, init: 'uniform(-0.01,0.01) 由種子產生', features: FEATURE_NAMES });
  const before = { val: rep(store.effective(), 'val'), test: rep(store.effective(), 'test') };

  // 1) 變動：一般性學習請求
  const drift0 = logLoss(Y(sp.train), predict(store.effective(), X.train)) / logLoss(Y(sp.val), predict(store.effective(), X.val));
  const d1 = decide({ kind: 'learn', task: 'tianheng-tax-anomaly', labels_verified: true, scope: 'general', n: sp.train.length, drift: drift0 });
  store.setMode(d1.mode, d1.reasons.join(' '));
  const shaInit = store.fingerprint();
  const tr = fit(store.effective(), X.train, Y(sp.train), { epochs: 600, lr: 0.05, l2: 1e-2 });
  const valBefore = logLoss(Y(sp.val), predict(store.effective(), X.val));
  const valAfter = logLoss(Y(sp.val), predict(tr.params, X.val));
  const gate1 = mutableGate({ valBefore, valAfter, anchorBefore: valBefore, anchorAfter: valAfter });
  const c1 = store.commit(tr.params, { reason: '以 92–107 年真實結果訓練風險權重', gate: gate1, touchedMask: { w: new Uint8Array(FEATURE_NAMES.length).fill(1), b: new Uint8Array(1).fill(1) } });
  const after = { val: rep(store.effective(), 'val'), test: rep(store.effective(), 'test') };

  // 2) 固定：推論，不可寫入
  const d2 = decide({ kind: 'infer', task: 'tianheng-tax-anomaly' });
  store.setMode(d2.mode, d2.reasons.join(' '));
  let frozenWriteBlocked = false;
  try { store.commit(tr.params, { reason: 'should fail' }); } catch (e) { frozenWriteBlocked = e.code === 'WEIGHTS_FROZEN'; }
  const predA1 = predict(store.effective(), X.test);
  const predA2 = predict(store.effective(), X.test);
  const fixedRepeat = hashF64(predA1) === hashF64(predA2);
  const baseShaAfterTrain = store.fingerprint();

  // 3) 應需求變動：使用者暫時要求「偏離 > 10 個百分點」的嚴格門檻
  const d3 = decide({ kind: 'learn', task: 'tianheng-tax-strict10', labels_verified: true, scope: 'task', n: sp.train.length });
  store.setMode(d3.mode, d3.reasons.join(' '));
  const strictBase = rep(store.effective(), 'test', 'y_strict');
  const ad = fit(store.effective(), X.train, Y(sp.train, 'y_strict'), { epochs: 600, lr: 0.05, l2: 1e-2, delta: true });
  store.addOverlay('strict10', ad.params, { label: '達成率偏離 >10 個百分點', trained_on: '92–107 年' });
  const applied = store.applyOverlay('strict10');
  const strictWith = rep(store.effective(), 'test', 'y_strict');
  const taskAWithOverlay = rep(store.effective(), 'test');
  const restore = store.removeOverlay();
  const predA3 = predict(store.effective(), X.test);
  const taskAAfterRestore = rep(store.effective(), 'test');
  const restoreOutputsBitExact = hashF64(predA1) === hashF64(predA3);

  // 4) 對照：如果把嚴格任務直接寫進主權重（變動），舊任務會怎樣？閘門要擋下
  store.setMode(MODES.MUTABLE, '對照實驗：嘗試把應需求任務直接寫入主權重');
  const ft = fit(store.effective(), X.train, Y(sp.train, 'y_strict'), { epochs: 600, lr: 0.05, l2: 1e-2 });
  const taskAIfOverwritten = roundReport(binaryReport(Y(sp.test), predict(ft.params, X.test)));
  const anchorBefore = logLoss(Y(sp.val), predict(store.effective(), X.val));
  const anchorAfter = logLoss(Y(sp.val), predict(ft.params, X.val));
  const strictValBefore = logLoss(Y(sp.val, 'y_strict'), predict(store.effective(), X.val));
  const strictValAfter = logLoss(Y(sp.val, 'y_strict'), predict(ft.params, X.val));
  const gate2 = mutableGate({ valBefore: strictValBefore, valAfter: strictValAfter, anchorBefore, anchorAfter });
  const c2 = store.commit(ft.params, { reason: '對照：嚴格任務直接覆寫', gate: gate2 });
  store.setMode(MODES.FIXED, '實驗結束，回到固定');

  const weights = Object.fromEntries(FEATURE_NAMES.map((n, j) => [n, Math.round(store.base.w[j] * 1e6) / 1e6]));
  const result = {
    task: '天衡稅收偏離事前預警（財政部 16910 真實資料）',
    data: { source: entry.original_filename, sha256: sha, official_url: entry.official_url, rows_labelled: ds.rows.filter((r) => r.y != null).length, rows_unlabelled_incomplete_115: ds.rows.filter((r) => r.y == null).length, items: ds.items, years: ds.years, skipped: ds.skipped, split: sp.ranges, counts: { train: sp.train.length, val: sp.val.length, test: sp.test.length } },
    label_definition: '標籤＝天衡既有規則套在當年真實實徵結果：達成率 < 85% 或 >= 150% 為 1。是統計異常，不是違法或官方判定。特徵只用前三年與當年預算。',
    comparator_persistence_rule: { note: '固定規則對照：去年異常就預測今年異常', test: persistence('test') },
    seed_init_before_training: before,
    mutable_after_training: after,
    mutable_commit: { committed: c1.committed, gate: gate1, sha_before: shaInit, sha_after: c1.sha256, train_loss_first: tr.losses[0], train_loss_last: tr.losses[tr.losses.length - 1] },
    learned_weights_standardized: weights,
    fixed: { write_blocked: frozenWriteBlocked, repeated_inference_bit_identical: fixedRepeat, base_sha256: baseShaAfterTrain },
    on_demand_strict10: { task_test_with_base_only: strictBase, task_test_with_overlay: strictWith, old_task_test_while_overlay_active: taskAWithOverlay, overlay_bytes: store.overlayBytes('strict10'), apply: applied, restore, old_task_test_after_restore: taskAAfterRestore, old_task_outputs_bit_exact_after_restore: restoreOutputsBitExact, old_task_metrics_equal_after_restore: JSON.stringify(taskAAfterRestore) === JSON.stringify(after.test) },
    contrast_overwrite_base_with_task: { old_task_test_if_overwritten: taskAIfOverwritten, gate: gate2, committed: c2.committed, base_sha_unchanged: store.fingerprint() === baseShaAfterTrain },
    param_audit: store.paramAudit(),
    versions: store.versions,
    wall_ms: ms(t0)
  };
  return result;
}

export function runNcl({ H = 4096, orders = [1, 2, 3, 4], epochs = 2 } = {}) {
  const t0 = performance.now();
  const alice = readFileSync(join(MOD, 'data/alice_gutenberg11.txt'));
  const aliceSha = createHash('sha256').update(alice).digest('hex');
  if (aliceSha !== '01b38ea4c710a84bc18d0bd41271a5a1a92b94e97b2812f4dece97d4a694725e') throw new Error('Alice 語料 SHA 不符');
  const prefPath = join(ROOT, 'data/national-audit/parsed/NAO-110-中央政府總決算審核報告-第1冊-前言.txt');
  const pref = readFileSync(prefPath);
  const n = alice.length;
  const A = { train: alice.subarray(0, Math.floor(n * 0.85)), val: alice.subarray(Math.floor(n * 0.85), Math.floor(n * 0.9)), test: alice.subarray(Math.floor(n * 0.9)) };
  const m = pref.length;
  const B = { train: pref.subarray(0, Math.floor(m * 0.8)), test: pref.subarray(Math.floor(m * 0.8)) };
  const cfg = { H, orders };
  const store = new WeightStore(initByteLM(H), { seed: null, init: 'zeros（無種子亂數權重）', H, orders, tokenization: '1 token = 1 byte' });
  const bpb = (g, bytes) => Math.round(bitsPerByte(g, bytes, cfg) * 1e6) / 1e6;
  const before = { alice_val: bpb(store.effective(), A.val), alice_test: bpb(store.effective(), A.test), audit_text_test: bpb(store.effective(), B.test) };

  const d1 = decide({ kind: 'learn', task: 'ncl-bytes-alice', labels_verified: true, scope: 'general', n: A.train.length, drift: 1 });
  store.setMode(d1.mode, d1.reasons.join(' '));
  let t1 = performance.now();
  const tr = trainByteLM(store.effective(), A.train, { ...cfg, epochs, lr: 0.5 });
  const trainMs = ms(t1);
  const gate1 = mutableGate({ valBefore: before.alice_val, valAfter: bpb(tr.params, A.val), anchorBefore: before.alice_val, anchorAfter: bpb(tr.params, A.val) });
  const c1 = store.commit(tr.params, { reason: `Alice 前 85% 訓練 ${epochs} 輪`, gate: gate1, touchedMask: tr.touched });
  const after = { alice_val: bpb(store.effective(), A.val), alice_test: bpb(store.effective(), A.test), audit_text_test: bpb(store.effective(), B.test) };

  const d2 = decide({ kind: 'infer', task: 'ncl-bytes-alice' });
  store.setMode(d2.mode, d2.reasons.join(' '));
  let frozenWriteBlocked = false;
  try { store.commit(tr.params, {}); } catch (e) { frozenWriteBlocked = e.code === 'WEIGHTS_FROZEN'; }
  const probe1 = hashF64(probeOutputs(store.effective(), A.test, cfg));
  const baseSha = store.fingerprint();

  const drift = bpb(store.effective(), B.train) / after.alice_val;
  const d3 = decide({ kind: 'learn', task: 'ncl-bytes-audit-zh', labels_verified: true, scope: 'general', n: B.train.length, drift });
  store.setMode(d3.mode, d3.reasons.join(' '));
  t1 = performance.now();
  const ad = trainByteLM(store.effective(), B.train, { ...cfg, epochs: 3, lr: 0.5, mode: 'delta' });
  const adaptMs = ms(t1);
  store.addOverlay('audit-zh', { E: ad.delta.E, b: ad.delta.b }, { corpus: 'NAO-110 前言' });
  const applied = store.applyOverlay('audit-zh');
  const withOverlay = { audit_text_test: bpb(store.effective(), B.test), alice_test: bpb(store.effective(), A.test) };
  const restore = store.removeOverlay();
  const probe2 = hashF64(probeOutputs(store.effective(), A.test, cfg));
  const afterRestore = { alice_test: bpb(store.effective(), A.test), audit_text_test: bpb(store.effective(), B.test) };

  store.setMode(MODES.MUTABLE, '對照：把中文審計文字直接寫入主權重');
  const ft = trainByteLM(store.effective(), B.train, { ...cfg, epochs: 3, lr: 0.5 });
  const overwritten = { alice_test: bpb(ft.params, A.test), alice_val: bpb(ft.params, A.val), audit_text_test: bpb(ft.params, B.test) };
  const gate2 = mutableGate({ valBefore: bpb(store.effective(), B.train), valAfter: bpb(ft.params, B.train), anchorBefore: after.alice_val, anchorAfter: overwritten.alice_val });
  const c2 = store.commit(ft.params, { reason: '對照：直接覆寫', gate: gate2 });
  store.setMode(MODES.FIXED, '實驗結束');

  return {
    task: 'Grok NCL 位元組模型（1 token＝1 byte）三態權重',
    honesty: '這是 adaptive-weights 函式庫內的 CPU 小模型，與 NCL v7 用相同位元組切法，但還沒有接進 NCL v7 的 WGSL／手機引擎。',
    data: { alice_sha256: aliceSha, alice_bytes: n, audit_text: 'data/national-audit/parsed/NAO-110-中央政府總決算審核報告-第1冊-前言.txt', audit_text_bytes: m, audit_text_sha256: createHash('sha256').update(pref).digest('hex'), split: { alice: '訓練 0–85%、驗證 85–90%、測試 90–100%', audit_text: '訓練 0–80%、測試 80–100%' } },
    config: { H, orders, epochs, params: H * 256 + 256 },
    bits_per_byte_before_training: before,
    mutable_after_training: after,
    mutable_commit: { committed: c1.committed, gate: gate1, train_bpb_curve: tr.train_bpb_curve, train_ms: trainMs },
    fixed: { write_blocked: frozenWriteBlocked, base_sha256: baseSha },
    auto_mode_for_audit_text: { drift, decision: d3.mode },
    on_demand_audit_zh: { with_overlay: withOverlay, overlay_bytes: store.overlayBytes('audit-zh'), overlay_rows: ad.delta.E.size, adapt_ms: adaptMs, adapt_bpb_curve: ad.train_bpb_curve, apply: applied, restore, after_restore: afterRestore, probe_outputs_bit_exact: probe1 === probe2, alice_test_equal_after_restore: afterRestore.alice_test === after.alice_test },
    contrast_overwrite_base: { if_overwritten: overwritten, gate: gate2, committed: c2.committed, base_sha_unchanged: store.fingerprint() === baseSha },
    param_audit: store.paramAudit(),
    versions: store.versions.map(({ version, sha256, reason }) => ({ version, sha256, reason })),
    wall_ms: ms(t0)
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const th = runTianheng();
  const ncl = runNcl();
  const doc = { generated_at: new Date().toISOString(), node: process.version, cpu_only: true, paid_api: false, tianheng: th, ncl, mode_decisions: decisions };
  writeFileSync(join(OUT, 'experiments.json'), JSON.stringify(doc, null, 2) + '\n');
  console.log(JSON.stringify({
    tianheng: { before_test: th.seed_init_before_training.test, after_test: th.mutable_after_training.test, persistence: th.comparator_persistence_rule.test, strict_base: th.on_demand_strict10.task_test_with_base_only, strict_overlay: th.on_demand_strict10.task_test_with_overlay, restore: th.on_demand_strict10.restore, bit_exact: th.on_demand_strict10.old_task_outputs_bit_exact_after_restore, contrast: th.contrast_overwrite_base_with_task, audit: th.param_audit, weights: th.learned_weights_standardized },
    ncl: { before: ncl.bits_per_byte_before_training, after: ncl.mutable_after_training, overlay: ncl.on_demand_audit_zh, contrast: ncl.contrast_overwrite_base, audit: ncl.param_audit, auto: ncl.auto_mode_for_audit_text, ms: ncl.wall_ms },
    decisions: decisions.map((d) => [d.request.task, d.mode, d.reasons[0]])
  }, null, 1));
}
