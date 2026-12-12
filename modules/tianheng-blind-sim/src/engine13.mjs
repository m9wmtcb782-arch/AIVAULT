/**
 * 天衡第 13 個推理引擎：公司層級稅務異常（上市櫃公司公開財報）。
 * 與前 12 個引擎的關係（誠實聲明）：
 *  - 前 12 個是「逐稅目×逐月」的模型特徵（engine12.mjs，位元組鎖定 PR #119，本檔不改它）。
 *  - 第 13 個的資料粒度是「公司×季」，與稅目×月沒有一對一對應，所以它【不進模型特徵向量】，
 *    不改變 v2（採用中）或 v3（adopted:false）的驗證關卡；它是獨立偵測器，輸出自己的偵測結果。
 *  - 所有數字都是對快照即時計算（觸發率、旗標數、耗時），沒有任何寫死的百分比。
 */
import { ENGINE12 } from './engine12.mjs';
import { detectCompany, RULES, LABEL } from './company-tax-anomaly.mjs';
export const ENGINE13_DEF = Object.freeze({
  id: 13, name: '股市判斷分析推理', key: 'e13_company_tax', independent: true, in_model_features: false,
  def: '獨立偵測器（不進 v2／v3 模型特徵）：對上市櫃公司公開財報（公司×季）跑 ' + Object.keys(RULES).length + ' 條決定性規則（有效稅率對自身／同業、正負號翻轉、現金稅 vs 費用、大額退稅、稅前淨利與稅反向、年增 MAD）；環上數字＝被至少一條規則標記的公司季占全部公司季的比例（即時計算），耗時為實測。' + LABEL
});
export const ENGINE13 = Object.freeze([...ENGINE12, ENGINE13_DEF]);
export const MODEL_FEATURE_ENGINES = Object.freeze(ENGINE12.map((e) => e.key)); // 進入模型特徵的只有前 12 個
/** rows：company-financials 快照列（含 code,y,q,pbt_ytd,tax_ytd…）。回傳全部由資料即時算出。 */
export function runEngine13(rows, { passes = 1, now = () => performance.now() } = {}) {
  if (!Array.isArray(rows) || !rows.length) return { ok: false, reason: '沒有公司財報資料，第 13 引擎不跑。', engine: ENGINE13_DEF };
  let flags = null; const t0 = now();
  for (let i = 0; i < passes; i++) flags = detectCompany(rows);
  const ms = (now() - t0) / passes;
  const cq = new Set(rows.map((r) => r.code + '|' + r.y + '|' + r.q)); const hit = new Set(flags.map((f) => f.code + '|' + f.y + '|' + f.q));
  const by_rule = {}; const by_sev = {}; for (const f of flags) { by_rule[f.rule] = (by_rule[f.rule] || 0) + 1; by_sev[f.severity] = (by_sev[f.severity] || 0) + 1; }
  return { ok: true, engine: ENGINE13_DEF, n_company_quarters: cq.size, n_companies: new Set(rows.map((r) => r.code)).size, flags_total: flags.length, company_quarters_flagged: hit.size, trigger_rate_pct: 100 * hit.size / cq.size, by_rule, by_severity: by_sev, ms_per_pass: ms, passes, in_model_features: false, label: LABEL };
}
