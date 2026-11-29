/**
 * Documented risk index derived only from computed findings.
 *
 * 單筆危險指數 R_i：
 *   風險基礎分 w：低=1、中=2、高=3、重大=4
 *   金額係數 A_i = min(1, log10(1 + |差額_元|) / 9)    （差額達 10 億元時 A=1）
 *   R_i = 100 × (0.65 × w_i/4 + 0.35 × A_i)
 *
 * 整體危險指數 G（均方根，避免少數低風險列把整體拉得過低）：
 *   G = min(100, sqrt( (Σ R_i²) / max(1, N) ))
 *
 * 若沒有任何發現，G = 0，並誠實標示「本批檢查沒有發現表內數字不符」。
 */
import { FIXED_PARAMS } from './weights.mjs';
// 係數改由版本化權重提供；預設＝原本的 0.65／0.35、低1中2高3重大4、/9，數值完全相同。
const DEFAULT_FACTORS = FIXED_PARAMS.risk_factors;

export const RISK_FORMULA_ZH = '單筆危險指數 R_i＝100×（0.65×風險基礎分w_i／4＋0.35×金額係數A_i）。風險基礎分：低＝1、中＝2、高＝3、重大＝4。金額係數 A_i＝min（1，log10（1＋｜差額元｜）／9），差額達 10 億元時為 1。整體危險指數 G＝min（100，sqrt（（Σ R_i²）／max（1，N））），為各單筆的均方根；沒有發現時 G＝0。';

export function amountFactor(absDiff, factors = DEFAULT_FACTORS) {
  const d = Math.abs(Number(absDiff) || 0);
  return Math.min(1, Math.log10(1 + d) / factors.amount_log_divisor);
}

export function findingRiskScore(finding, factors = DEFAULT_FACTORS) {
  const w = factors.level_scores[finding?.risk_level] || 1;
  const diff = finding?.difference ?? finding?.figures?.diff ?? 0;
  const A = amountFactor(diff, factors);
  const R = 100 * (factors.level_weight * (w / 4) + factors.amount_weight * A);
  return Math.round(R * 10) / 10;
}

export function overallRiskIndex(findings, factors = DEFAULT_FACTORS) {
  const list = Array.isArray(findings) ? findings : [];
  if (!list.length) {
    return { value: 0, n: 0, note: '本批檢查沒有發現表內數字不符，整體危險指數為 0。', formula: RISK_FORMULA_ZH, scores: [] };
  }
  const scores = list.map((f) => {
    const score = findingRiskScore(f, factors);
    return { subject_key: f.subject_key, title: f.title, risk_level: f.risk_level, score, difference: f.difference ?? f.figures?.diff ?? null };
  });
  const meanSq = scores.reduce((s, x) => s + x.score * x.score, 0) / scores.length;
  const value = Math.min(100, Math.round(Math.sqrt(meanSq) * 10) / 10);
  return { value, n: scores.length, note: null, formula: RISK_FORMULA_ZH, scores };
}
