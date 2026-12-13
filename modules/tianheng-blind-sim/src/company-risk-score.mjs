/** 天衡：公司風險評估（股價行為＋稽核／稅務／財報公開資料）。純規則、可解釋、可重現；與 scripts/national-audit/build_risk_backtest.py 同一套計分。
 * 風險評估非投資建議、非違法判定。 */
export const LABEL = '風險評估非投資建議、非違法判定';
export const FACTORS = ['modified_opinion', 'going_concern', 'neg_equity', 'loss_ytd', 'loss_prev_year', 'high_leverage', 'ocf_neg', 'tax_flags', 'high_vol', 'deep_drawdown', 'underperform', 'volume_spike', 'prior_disposal'];
export const DATASETS = { scores: 'RISK-SCORES-CURRENT', backtest: 'RISK-BACKTEST-RESULTS', prices: 'RISK-PRICE-MONTHEND', events: 'RISK-DISPOSAL-DELIST-EVENTS', audit: 'RISK-AUDIT-OPINION-XBRL', params: 'RISK-MODEL-PARAMS' };
/** x：各因子 0–1；params：{ weights, high, mid }。回傳分數 0–100、等級、各因子貢獻。 */
export function scoreFromX(x, params) {
  const contrib = {};
  for (const k of FACTORS) { const v = Number(x[k] || 0); if (v) contrib[k] = Math.round(params.weights[k] * v * 100) / 100; }
  const raw = Object.values(contrib).reduce((a, b) => a + b, 0);
  const score = Math.min(100, Math.round(raw * 10) / 10);
  const bucket = score >= params.high ? '高' : score >= params.mid ? '中' : '低';
  return { score, bucket, contrib };
}
