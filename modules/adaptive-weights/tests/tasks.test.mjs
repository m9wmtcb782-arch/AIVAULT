import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTaxDataset, temporalSplit } from '../tasks/tianheng-tax.mjs';
import { runTianheng, runNcl } from '../tools/run-experiments.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const CSV = readFileSync(join(ROOT, 'data/national-audit/raw/MOF-TAX-BUDGET-ACTUAL-16910.csv'), 'utf8');
const AT = '2026-11-29T10:27:54+08:00';

test('天衡資料集：只用真實 CSV；115 年不完整不給標籤；時間切分不重疊', () => {
  const ds = buildTaxDataset(CSV, { retrieved_at: AT });
  assert.ok(ds.rows.length > 500);
  assert.ok(ds.rows.filter((r) => r.year === 115).every((r) => r.y === null));
  const sp = temporalSplit(ds.rows);
  assert.ok(sp.train.every((r) => r.year <= 107) && sp.val.every((r) => r.year >= 108 && r.year <= 110) && sp.test.every((r) => r.year >= 111 && r.year <= 114));
  assert.ok(sp.train.some((r) => r.y === 1) && sp.test.some((r) => r.y === 1));
});

test('天衡資料集不偷看未來：竄改 t 年實徵數，t 年特徵不變、只有標籤可能變', () => {
  const ds = buildTaxDataset(CSV, { retrieved_at: AT });
  const lines = CSV.split('\n');
  const idx = lines.findIndex((l) => l.startsWith('"110年/ 總計"'));
  assert.ok(idx > 0);
  const cells = lines[idx].split(',');
  cells[1] = '1'; cells[4] = '1.0';
  const tampered = [...lines.slice(0, idx), cells.join(','), ...lines.slice(idx + 1)].join('\n');
  const ds2 = buildTaxDataset(tampered, { retrieved_at: AT });
  const a = ds.rows.find((r) => r.year === 110 && r.item === '總計');
  const b = ds2.rows.find((r) => r.year === 110 && r.item === '總計');
  assert.deepEqual(a.x, b.x);
  assert.equal(b.y, 1);
});

test('天衡實驗（真實資料）：訓練降 loss、固定擋寫入、疊加層逐位元還原、直接覆寫被閘門擋下', () => {
  const r = runTianheng();
  assert.ok(r.mutable_after_training.test.logloss < r.seed_init_before_training.test.logloss);
  assert.equal(r.mutable_commit.committed, true);
  assert.equal(r.fixed.write_blocked, true);
  assert.equal(r.fixed.repeated_inference_bit_identical, true);
  assert.ok(r.on_demand_strict10.task_test_with_overlay.logloss < r.on_demand_strict10.task_test_with_base_only.logloss);
  assert.equal(r.on_demand_strict10.restore.bit_exact, true);
  assert.equal(r.on_demand_strict10.old_task_outputs_bit_exact_after_restore, true);
  assert.equal(r.on_demand_strict10.old_task_metrics_equal_after_restore, true);
  assert.equal(r.contrast_overwrite_base_with_task.committed, false);
  assert.equal(r.contrast_overwrite_base_with_task.base_sha_unchanged, true);
});

test('天衡權重模型不讀官方審核意見基準（盲測隔離），也不被盲測推理引擎匯入', () => {
  const src = readFileSync(join(ROOT, 'modules/adaptive-weights/tasks/tianheng-tax.mjs'), 'utf8') + readFileSync(join(ROOT, 'modules/adaptive-weights/tools/run-experiments.mjs'), 'utf8');
  assert.ok(!/baseline\/findings\.json/.test(src));
  // 天衡引擎現在會讀版本化權重；權重只來自 16910 真實資料，不含官方審核意見
  const art = JSON.parse(readFileSync(join(ROOT, 'modules/tianheng-blind-sim/weights/tianheng-weights.v1.json'), 'utf8'));
  assert.equal(art.learned.provenance.official_findings_used, false);
  assert.match(art.learned.provenance.data_source, /16910/);
  const imports = [...readFileSync(join(ROOT, 'modules/tianheng-blind-sim/src/reason.mjs'), 'utf8').matchAll(/from '([^']+)'/g)].map((m) => m[1]);
  assert.ok(imports.every((p) => !/baseline/.test(p)), imports.join(','));
});

test('NCL 位元組模型（真實 Alice＋審計文字）：訓練降 bpb、自動選應需求、還原逐位元、覆寫被擋', () => {
  const r = runNcl({ H: 1024, orders: [1, 2, 3], epochs: 1 });
  assert.equal(r.bits_per_byte_before_training.alice_test, 8);
  assert.ok(r.mutable_after_training.alice_test < 6);
  assert.equal(r.auto_mode_for_audit_text.decision, 'on_demand');
  assert.ok(r.on_demand_audit_zh.with_overlay.audit_text_test < r.mutable_after_training.audit_text_test);
  assert.equal(r.on_demand_audit_zh.restore.bit_exact, true);
  assert.equal(r.on_demand_audit_zh.probe_outputs_bit_exact, true);
  assert.equal(r.on_demand_audit_zh.alice_test_equal_after_restore, true);
  assert.equal(r.contrast_overwrite_base.committed, false);
  assert.ok(r.contrast_overwrite_base.if_overwritten.alice_test > r.mutable_after_training.alice_test);
});
