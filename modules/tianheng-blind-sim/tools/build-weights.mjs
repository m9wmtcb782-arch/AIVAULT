#!/usr/bin/env node
/**
 * 由倉庫內真實資料（財政部 16910 原始 CSV）訓練並寫出版本化權重檔。
 * 決定性：同一份資料重跑，權重檔 SHA-256 相同（不寫入時間戳）。
 * 不讀官方審核意見基準（84 筆），那批資料不能當這個任務的標籤。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTaxDataset, temporalSplit, standardizer, FEATURE_NAMES, TAX_RULE, STRICT_RULE } from '../../adaptive-weights/tasks/tianheng-tax.mjs';
import { initLogistic, fit, predict } from '../../adaptive-weights/src/logistic.mjs';
import { binaryReport, roundReport, logLoss } from '../../adaptive-weights/src/metrics.mjs';
import { mutableGate } from '../../adaptive-weights/src/policy.mjs';
import { fingerprintGroups, sha256Hex } from '../../adaptive-weights/src/sha256.mjs';
import { FIXED_PARAMS, FIXED_SHA256, canonical } from '../src/weights.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../../..');
export const ARTIFACT_PATH = join(ROOT, 'modules/tianheng-blind-sim/weights/tianheng-weights.v1.json');
const SEED = 20261129;
const HP = { epochs: 600, lr: 0.05, l2: 1e-2 };

export function buildArtifact() {
  const manifest = JSON.parse(readFileSync(join(ROOT, 'data/national-audit/manifest.json'), 'utf8'));
  const entry = manifest.datasets.find((d) => d.id === 'MOF-TAX-BUDGET-ACTUAL-16910');
  const raw = readFileSync(join(ROOT, 'data/national-audit/raw', entry.original_filename));
  const sha = createHash('sha256').update(raw).digest('hex');
  if (sha !== entry.sha256) throw new Error('原始檔 SHA 不符');
  const ds = buildTaxDataset(raw.toString('utf8'), { retrieved_at: entry.downloaded_at });
  const sp = temporalSplit(ds.rows);
  const st = standardizer(sp.train);
  const X = { train: st.apply(sp.train), val: st.apply(sp.val), test: st.apply(sp.test) };
  const Y = (split, k = 'y') => sp[split].map((r) => r[k]);
  const rep = (g, split, k = 'y') => roundReport(binaryReport(Y(split, k), predict(g, X[split])));

  const init = initLogistic(FEATURE_NAMES.length, SEED);
  const tr = fit(init, X.train, Y('train'), HP);
  const gate = mutableGate({
    valBefore: logLoss(Y('val'), predict(init, X.val)), valAfter: logLoss(Y('val'), predict(tr.params, X.val)),
    anchorBefore: logLoss(Y('val'), predict(init, X.val)), anchorAfter: logLoss(Y('val'), predict(tr.params, X.val))
  });
  if (!gate.pass) throw new Error('訓練沒有通過閘門，不寫出權重：' + gate.reason);
  const ad = fit(tr.params, X.train, Y('train', 'y_strict'), { ...HP, delta: true });
  const eff = { w: tr.params.w.map((v, j) => v + ad.params.w[j]), b: [tr.params.b[0] + ad.params.b[0]] };
  const persistence = (split, k = 'y') => roundReport(binaryReport(Y(split, k), sp[split].map((r) => (r.x[3] ? 0.99 : 0.01))));

  const doc = {
    format: 'tianheng-weights-v1',
    version: '1.0.0',
    status: '研究原型：測試模型，不是完成的模型；預警是模型推論，不是事實或違法判定。',
    fixed: {
      params: FIXED_PARAMS,
      sha256: FIXED_SHA256,
      learnable: false,
      why_not_learned: {
        thresholds: '門檻是「異常」標籤本身的定義；用同一個標籤去學門檻是循環論證，所以不學。',
        risk_factors: 'BLOCKED：危險指數（0.65／0.35 等）沒有任何真實標籤可以訓練，維持原值並版本化。'
      }
    },
    learned: {
      kind: 'logistic_regression_early_warning',
      task: '年度開始時預測該稅目當年是否會被天衡規則判為異常（只用前三年資料與當年預算）',
      feature_names: [...FEATURE_NAMES],
      standardizer: { mu: Array.from(st.mu), sd: Array.from(st.sd) },
      w: Array.from(tr.params.w),
      b: Array.from(tr.params.b),
      sha256: fingerprintGroups({ w: tr.params.w, b: tr.params.b }),
      early_warning_threshold: 0.5,
      risk_bins: { high: 0.8, medium: 0.65 },
      gate,
      provenance: {
        data_source: entry.original_filename,
        data_sha256: sha,
        official_url: entry.official_url,
        dataset_page: 'https://data.gov.tw/dataset/16910',
        downloaded_at: entry.downloaded_at,
        label_definition: `達成率 < ${TAX_RULE.shortfall_below}% 或 >= ${TAX_RULE.overshoot_at_or_above}%（天衡既有規則套在當年真實實徵結果）`,
        split: sp.ranges,
        counts: { train: sp.train.length, val: sp.val.length, test: sp.test.length, positives_test: Y('test').reduce((s, v) => s + v, 0) },
        unlabelled_excluded: '115 年可能不完整，不放進有標籤資料',
        seed: SEED,
        hyperparameters: HP,
        official_findings_used: false,
        official_findings_note: 'BLOCKED：84 筆官方審核意見與天衡發現 0 筆比對鍵對上，且沒有負例，不能當標籤。'
      },
      metrics: {
        seed_init: { val: rep(init, 'val'), test: rep(init, 'test') },
        trained: { val: rep(tr.params, 'val'), test: rep(tr.params, 'test') },
        fixed_rule_persistence_test: persistence('test'),
        note: '固定模式沒有事前預警能力；對照用「去年被固定門檻判異常→預測今年異常」。'
      }
    },
    overlays: {
      strict10: {
        label_definition: `達成率偏離 100% 超過 ${STRICT_RULE.band_pct} 個百分點`,
        delta: { w: Array.from(ad.params.w), b: Array.from(ad.params.b) },
        sha256: fingerprintGroups({ w: ad.params.w, b: ad.params.b }),
        effective_sha256: fingerprintGroups({ w: Float64Array.from(eff.w), b: Float64Array.from(eff.b) }),
        metrics: {
          base_only_test: rep(tr.params, 'test', 'y_strict'),
          with_overlay_test: rep({ w: Float64Array.from(eff.w), b: Float64Array.from(eff.b) }, 'test', 'y_strict'),
          fixed_rule_persistence_test: roundReport(binaryReport(Y('test', 'y_strict'), sp.test.map((r) => (Math.abs(r.x[0]) > 0.1 ? 0.99 : 0.01))))
        }
      }
    }
  };
  doc.sha256 = sha256Hex(canonical(doc));
  return doc;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const doc = buildArtifact();
  writeFileSync(ARTIFACT_PATH, JSON.stringify(doc, null, 2) + '\n');
  console.log(JSON.stringify({ path: ARTIFACT_PATH, sha256: doc.sha256, learned: doc.learned.sha256, bytes: JSON.stringify(doc, null, 2).length }));
}
