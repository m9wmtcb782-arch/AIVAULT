/**
 * 系統自動選模式（每次都記錄理由）。規則是明確的、可檢查的，不是黑箱。
 *
 * 請求 req：
 *   kind: 'infer' | 'learn'
 *   labels_verified: 標籤是否來自真實資料（沒有就拒絕學習）
 *   scope: 'general'（同一任務、長期）| 'task'（特定需求、暫時）
 *   n: 新資料筆數
 *   drift: 目前主權重在新資料上的 loss ÷ 在原驗證集上的 loss（>1 代表新資料跟舊分布不同）
 */
export const POLICY_DEFAULTS = Object.freeze({ minSamplesMutable: 80, driftHigh: 1.5 });

export function selectMode(req, opts = {}) {
  const o = { ...POLICY_DEFAULTS, ...opts };
  const reasons = [];
  let mode;
  if (req.kind === 'infer') {
    mode = 'fixed';
    reasons.push('只做推論，不需要改任何權重 → 固定。');
  } else if (req.kind === 'learn' && !req.labels_verified) {
    mode = 'fixed';
    reasons.push('BLOCKED：標籤不是來自真實資料或未經核實，拒絕學習（不造假），維持固定。');
  } else if (req.kind === 'learn' && req.scope === 'task') {
    mode = 'on_demand';
    reasons.push('需求是特定任務／暫時的 → 應需求變動：只疊 delta，主權重不動，用完可逐位元還原。');
  } else if (req.kind === 'learn' && (req.n ?? 0) < o.minSamplesMutable) {
    mode = 'on_demand';
    reasons.push(`新資料只有 ${req.n ?? 0} 筆（< ${o.minSamplesMutable}），太少不足以改主權重 → 應需求變動。`);
  } else if (req.kind === 'learn' && req.drift != null && req.drift > o.driftHigh) {
    mode = 'on_demand';
    reasons.push(`新資料與舊分布差距大（drift=${req.drift.toFixed(3)} > ${o.driftHigh}），直接改主權重可能遺忘舊能力 → 應需求變動。`);
  } else if (req.kind === 'learn') {
    mode = 'mutable';
    reasons.push('同一任務、資料量足夠、分布接近 → 變動：真的更新主權重，但要通過閘門（驗證集變好且舊錨點不退步），否則回滾。');
  } else {
    mode = 'fixed';
    reasons.push('無法辨識的請求，維持固定。');
  }
  return { mode, reasons, request: req, at: new Date().toISOString() };
}

/**
 * 變動模式的交易閘門：candidate 必須在驗證集上變好，且在舊任務錨點上不退步超過 tol。
 */
export function mutableGate({ valBefore, valAfter, anchorBefore, anchorAfter, minGain = 1e-4, tol = 0.01 }) {
  const gain = valBefore - valAfter;
  const regress = anchorAfter - anchorBefore;
  const pass = gain >= minGain && regress <= tol;
  const reason = pass
    ? `通過：驗證 loss 降 ${gain.toFixed(6)}，舊錨點變化 ${regress.toFixed(6)}（容許 ${tol}）。`
    : gain < minGain
      ? `回滾：驗證 loss 沒有變好（變化 ${(-gain).toFixed(6)}）。`
      : `回滾：舊任務錨點 loss 上升 ${regress.toFixed(6)}，超過容許 ${tol}，會遺忘舊能力。`;
  return { pass, gain, regress, minGain, tol, reason };
}
