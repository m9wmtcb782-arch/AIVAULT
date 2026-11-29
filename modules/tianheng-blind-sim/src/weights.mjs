/**
 * 天衡權重：固定／變動／應需求變動。沒有 Node 專屬匯入，瀏覽器可用。
 *
 * - 固定（預設）：門檻與危險指數係數＝原本寫死的值，輸出必須與 main 完全相同（有回歸測試）。
 * - 變動：加上以真實 16910 資料訓練的「事前預警」權重（每個風險特徵一個可學權重）。
 * - 應需求變動：在變動權重上疊加任務專用 delta（例如「偏離 >10 個百分點」嚴格門檻），用完移除，逐位元還原。
 *
 * 門檻本身是標籤的定義，拿來「學」會是循環論證，所以不學；危險指數係數沒有真實標籤，也不學（BLOCKED）。
 * 兩者改成從版本化權重檔讀，但各模式數值都相同。
 */
import { WeightStore, MODES } from '../../adaptive-weights/src/store.mjs';
import { predict } from '../../adaptive-weights/src/logistic.mjs';
import { sha256Hex, fingerprintGroups } from '../../adaptive-weights/src/sha256.mjs';

export const FIXED_PARAMS = Object.freeze({
  thresholds: Object.freeze({
    tax_achievement_medium: 85,
    tax_achievement_high: 70,
    tax_achievement_critical: 50,
    tax_overshoot_medium: 150,
    budget_diff_medium: 15,
    budget_diff_high: 30,
    budget_diff_critical: 50,
    yoy_medium: 20,
    yoy_high: 35,
    focus_years_min: 110
  }),
  risk_factors: Object.freeze({
    level_weight: 0.65,
    amount_weight: 0.35,
    level_scores: Object.freeze({ low: 1, medium: 2, high: 3, critical: 4 }),
    amount_log_divisor: 9
  })
});

export function canonical(x) {
  if (Array.isArray(x)) return '[' + x.map(canonical).join(',') + ']';
  if (x && typeof x === 'object') return '{' + Object.keys(x).sort().map((k) => JSON.stringify(k) + ':' + canonical(x[k])).join(',') + '}';
  return JSON.stringify(x);
}
export const FIXED_SHA256 = sha256Hex(canonical(FIXED_PARAMS));

const FIXED_RESOLVED = Object.freeze({
  mode: MODES.FIXED,
  version_sha256: FIXED_SHA256,
  artifact_sha256: null,
  overlay: null,
  reason: '預設固定：使用原本的門檻與危險指數係數，結果與舊版相同。',
  thresholds: FIXED_PARAMS.thresholds,
  risk_factors: FIXED_PARAMS.risk_factors,
  model: null
});

export function defaultWeights() { return FIXED_RESOLVED; }

/** 「抓出問題優先」模式：只有使用者明確選擇才會用，chooseWeightMode（auto）永遠不會選它。 */
export const RECALL_TRADEOFF_LABEL = '使用者選擇的取捨：少漏抓、較多誤報，未經驗證集證明優於固定';
export function verifyRecallArtifact(doc) {
  if (!doc || doc.format !== 'tianheng-weights-recall-v1' || doc.mode !== 'recall_priority') throw Object.assign(new Error('不是 tianheng-weights-recall-v1 權重檔'), { code: 'WEIGHTS_FORMAT' });
  const L = doc.learned;
  if (fingerprintGroups({ w: Float64Array.from(L.w), b: Float64Array.from(L.b) }) !== L.sha256) throw Object.assign(new Error('抓出問題優先權重雜湊不符'), { code: 'WEIGHTS_SHA' });
  const body = { ...doc }; delete body.sha256;
  if (sha256Hex(canonical(body)) !== doc.sha256) throw Object.assign(new Error('抓出問題優先權重檔整體雜湊不符'), { code: 'WEIGHTS_SHA' });
  if (doc.tradeoff_label !== RECALL_TRADEOFF_LABEL) throw Object.assign(new Error('取捨標示不符'), { code: 'WEIGHTS_LABEL' });
  return true;
}
function resolveRecall(recallDoc) {
  if (!recallDoc) throw Object.assign(new Error('選了抓出問題優先，但沒有提供 recall 權重檔'), { code: 'NO_RECALL_WEIGHTS' });
  verifyRecallArtifact(recallDoc);
  const L = recallDoc.learned;
  const params = { w: Float64Array.from(L.w), b: Float64Array.from(L.b) };
  const t = recallDoc.measured?.test_111_114, v = recallDoc.measured?.validation_108_110;
  const nums = t ? `量測（測試 111–114 年）：召回率 ${t.recall_priority.recall}（固定 ${t.fixed.recall}），誤報率 ${t.recall_priority.false_alarm_rate}（固定 ${t.fixed.false_alarm_rate}）；驗證 108–110 年：召回率 ${v.recall_priority.recall}（固定 ${v.fixed.recall}），誤報率 ${v.recall_priority.false_alarm_rate}（固定 ${v.fixed.false_alarm_rate}）；驗證閘門：${recallDoc.measured.validation_gate.decision === 'adjust' ? '通過' : '未通過'}。` : '';
  return {
    mode: 'recall_priority',
    version_sha256: fingerprintGroups(params),
    base_sha256: L.sha256,
    artifact_sha256: recallDoc.sha256,
    overlay: null,
    tradeoff: RECALL_TRADEOFF_LABEL,
    measured_summary: nums,
    reason: `使用者選抓出問題優先（系統不會自動選）。${RECALL_TRADEOFF_LABEL}。${nums}`,
    thresholds: FIXED_PARAMS.thresholds,
    risk_factors: FIXED_PARAMS.risk_factors,
    model: { feature_names: L.feature_names, mu: L.standardizer.mu, sd: L.standardizer.sd, params, threshold: L.early_warning_threshold, risk_bins: L.risk_bins }
  };
}

/** 驗證權重檔：各段雜湊、固定段必須等於內建值。 */
export function verifyArtifact(doc) {
  if (!doc || doc.format !== 'tianheng-weights-v1') throw Object.assign(new Error('不是 tianheng-weights-v1 權重檔'), { code: 'WEIGHTS_FORMAT' });
  if (sha256Hex(canonical(doc.fixed.params)) !== doc.fixed.sha256 || doc.fixed.sha256 !== FIXED_SHA256) throw Object.assign(new Error('固定權重段雜湊不符'), { code: 'WEIGHTS_SHA' });
  const L = doc.learned;
  if (fingerprintGroups({ w: Float64Array.from(L.w), b: Float64Array.from(L.b) }) !== L.sha256) throw Object.assign(new Error('變動權重雜湊不符'), { code: 'WEIGHTS_SHA' });
  for (const [id, ov] of Object.entries(doc.overlays || {})) {
    if (fingerprintGroups({ w: Float64Array.from(ov.delta.w), b: Float64Array.from(ov.delta.b) }) !== ov.sha256) throw Object.assign(new Error('疊加層雜湊不符：' + id), { code: 'WEIGHTS_SHA' });
  }
  const body = { ...doc }; delete body.sha256;
  if (sha256Hex(canonical(body)) !== doc.sha256) throw Object.assign(new Error('權重檔整體雜湊不符'), { code: 'WEIGHTS_SHA' });
  return true;
}

/**
 * 選權重。mode: 'fixed' | 'mutable' | 'on_demand' | 'auto'。
 * auto 時由 chooseWeightMode 依請求選擇，並記錄理由。
 */
export function resolveWeights(doc, { mode = 'fixed', overlay = null, request = null, recall = null } = {}) {
  if (mode === 'recall_priority') return resolveRecall(recall);
  if (mode === 'fixed' && !overlay) return { ...FIXED_RESOLVED, artifact_sha256: doc?.sha256 || null, reason: '使用者選固定（或預設）：原本的門檻與係數。' };
  verifyArtifact(doc);
  let reason;
  if (mode === 'auto') {
    const c = chooseWeightMode(request || {}, doc);
    mode = c.mode; overlay = c.overlay; reason = '系統自動選擇：' + c.reasons.join(' ');
    if (mode === 'fixed') return { ...FIXED_RESOLVED, artifact_sha256: doc.sha256, reason };
  }
  const L = doc.learned;
  const store = new WeightStore({ w: Float64Array.from(L.w), b: Float64Array.from(L.b) }, { seed: L.provenance?.seed });
  if (store.fingerprint() !== L.sha256) throw Object.assign(new Error('變動權重雜湊不符'), { code: 'WEIGHTS_SHA' });
  let overlayInfo = null;
  if (mode === 'on_demand') {
    const ov = doc.overlays?.[overlay];
    if (!ov) throw Object.assign(new Error('沒有這個疊加層：' + overlay), { code: 'NO_OVERLAY' });
    store.addOverlay(overlay, { w: Float64Array.from(ov.delta.w), b: Float64Array.from(ov.delta.b) });
    store.setMode(MODES.ON_DEMAND, reason || '應需求變動');
    store.applyOverlay(overlay);
    overlayInfo = { id: overlay, sha256: ov.sha256, label_definition: ov.label_definition };
  } else if (mode !== 'mutable') {
    throw Object.assign(new Error('未知權重模式：' + mode), { code: 'BAD_MODE' });
  }
  const eff = store.effective();
  const params = { w: Float64Array.from(eff.w), b: Float64Array.from(eff.b) };
  return {
    mode,
    version_sha256: fingerprintGroups(params),
    base_sha256: L.sha256,
    artifact_sha256: doc.sha256,
    overlay: overlayInfo,
    reason: reason || (mode === 'mutable' ? '使用者選變動：使用以 92–107 年真實資料訓練並通過閘門的權重。' : `使用者選應需求變動：疊加「${overlayInfo.label_definition}」。`),
    thresholds: FIXED_PARAMS.thresholds,
    risk_factors: FIXED_PARAMS.risk_factors,
    model: {
      feature_names: L.feature_names,
      mu: L.standardizer.mu,
      sd: L.standardizer.sd,
      params,
      threshold: L.early_warning_threshold,
      risk_bins: L.risk_bins
    }
  };
}

/**
 * 推論時自動選權重（規則明確、每條都寫理由）：
 *  1. 有特定任務需求且權重檔有對應疊加層 → 應需求變動
 *  2. 要求事前預警，且學過的權重通過閘門 → 變動
 *  3. 其他 → 固定（與舊版相同）
 */
export function chooseWeightMode(request, doc) {
  const reasons = [];
  if (request.task && doc?.overlays?.[request.task]) {
    reasons.push(`請求的是特定任務「${request.task}」，權重檔有對應疊加層 → 應需求變動（主權重不動，用完可還原）。`);
    return { mode: 'on_demand', overlay: request.task, reasons };
  }
  if (request.task) reasons.push(`權重檔沒有「${request.task}」疊加層，不臨時訓練。`);
  if (request.early_warning && doc?.learned?.gate?.pass) {
    reasons.push('要求事前預警，且學過的權重通過驗證閘門 → 變動。');
    return { mode: 'mutable', overlay: null, reasons };
  }
  if (request.early_warning) reasons.push('學過的權重沒有通過閘門，不使用。');
  reasons.push('沒有需要改變的需求 → 固定（與舊版結果相同）。');
  return { mode: 'fixed', overlay: null, reasons };
}

/** 用權重模型對特徵列打分（標準化後邏輯斯）。 */
export function scoreRows(model, rows) {
  const X = rows.map((r) => r.x.map((v, j) => (v - model.mu[j]) / model.sd[j]));
  return predict(model.params, X);
}

export function describeWeights(w) {
  const d = { mode: w.mode, version_sha256: w.version_sha256, base_sha256: w.base_sha256 || null, artifact_sha256: w.artifact_sha256 || null, overlay: w.overlay, reason: w.reason };
  if (w.tradeoff) { d.tradeoff = w.tradeoff; d.measured_summary = w.measured_summary; }
  return d;
}
