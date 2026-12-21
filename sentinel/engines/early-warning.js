/**
 * Early Warning Engine (Rules-based) — Phase 1
 * RULE_VERSION: v1
 * 初始權重（尚未經歷史回測校準）：
 *   來源可信度 20% 、異常程度 25% 、多來源驗證 20% 、影響範圍 20% 、趨勢 15%
 * 未完成指標不計分。單一來源不得多來源加分。
 * 分數為規則評估結果，不是事件發生機率。
 */
export const RULE_VERSION = 'v1';

const LEVELS = [
  { min: 0, max: 19, name: '正常觀察' },
  { min: 20, max: 39, name: '風險升高' },
  { min: 40, max: 59, name: '高度警戒' },
  { min: 60, max: 79, name: '重大危機' },
  { min: 80, max: 100, name: '重大危機' }
];

function getLevel(score) {
  return LEVELS.find(l => score >= l.min && score <= l.max) || LEVELS[0];
}

export function evaluateRules(events) {
  const alerts = [];
  for (const e of events) {
    const reasons = [];
    const missing = [];
    let score = 0;
    let hasJudgmentBasis = false;

    if (typeof e.confidence === 'number' && e.confidence > 0) {
      const pts = Math.round((e.confidence / 100) * 20);
      score += pts;
      reasons.push(`來源可信度 ${e.confidence}% → +${pts}（初始權重 20%，未校準）`);
      hasJudgmentBasis = true;
    } else {
      missing.push('來源可信度');
    }

    if (e.type === 'disaster' && typeof e.raw?.properties?.mag === 'number') {
      const mag = e.raw.properties.mag;
      if (mag >= 6) {
        score += 25;
        reasons.push(`地震規模 ${mag} ≥6.0 → +25`);
        hasJudgmentBasis = true;
      } else if (mag >= 4.5) {
        score += 10;
        reasons.push(`地震規模 ${mag} → +10`);
        hasJudgmentBasis = true;
      }
    } else if (e.type === 'disaster') {
      missing.push('異常程度（EONET 無規模／嚴重度數值，不計分）');
    } else if (e.type === 'finance') {
      missing.push('匯率異常（無歷史比較）');
    }

    if (e.multiSourceConfirmed === true) {
      score += 20;
      reasons.push('多來源交叉證實 → +20');
    } else {
      missing.push('多來源驗證（單一來源，不計分）');
    }

    missing.push('影響範圍（INSUFFICIENT DATA，不計分）');
    missing.push('趨勢持續性（INSUFFICIENT DATA，無歷史資料）');

    score = Math.min(100, Math.max(0, score));

    if (!hasJudgmentBasis) {
      alerts.push({
        id: `${e.id}|${RULE_VERSION}`,
        eventId: e.id,
        ruleVersion: RULE_VERSION,
        title: e.title,
        type: e.type,
        signalType: e.signalType || 'neutral',
        source: e.source,
        score: null,
        level: null,
        levelName: 'INSUFFICIENT DATA',
        confidence: e.confidence ?? null,
        reasons,
        missing,
        status: 'INSUFFICIENT DATA',
        note: '未達到有效判斷條件，不產生警報。分數非機率。',
        lastConfirmedAt: new Date().toISOString()
      });
      continue;
    }

    const level = getLevel(score);
    alerts.push({
      id: `${e.id}|${RULE_VERSION}`,
      eventId: e.id,
      ruleVersion: RULE_VERSION,
      title: e.title,
      type: e.type,
      signalType: e.signalType || 'neutral',
      source: e.source,
      score,
      level: level.min,
      levelName: level.name,
      confidence: e.confidence,
      reasons,
      missing,
      status: 'OPEN',
      note: 'Phase 1 規則式 · 非機率 · 權重未經歷史回測校準',
      lastConfirmedAt: new Date().toISOString()
    });
  }
  return alerts;
}