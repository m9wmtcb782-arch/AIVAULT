/**
 * Early Warning Engine (Rules-based) — Phase 1.6
 * RULE_VERSION: v1.6
 * 領域獨立評估。未完成指標不計分。單一來源不加多來源分。
 * 分數為規則評估結果，不是開戰機率。
 */
export const RULE_VERSION = 'v1.6';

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

    // 來源可信度僅作說明，不直接加分（未校準）
    if (e.sourceCredibility?.value) {
      reasons.push(`來源可信度說明：${e.sourceCredibility.value}（${e.sourceCredibility.basis}，未校準，不計入分數）`);
    } else {
      missing.push('來源可信度');
    }

    // 異常程度：僅地震有規模才計；EONET 無嚴重度不計；匯率無歷史不計
    if (e.domain === 'natural_disaster' && typeof e.raw?.properties?.mag === 'number') {
      const mag = e.raw.properties.mag;
      if (mag >= 6) {
        score += 25;
        reasons.push(`地震規模 ${mag} ≥6.0 → +25（自然災害領域）`);
        hasJudgmentBasis = true;
      } else if (mag >= 4.5) {
        score += 10;
        reasons.push(`地震規模 ${mag} → +10（自然災害領域）`);
        hasJudgmentBasis = true;
      }
    } else if (e.domain === 'natural_disaster') {
      missing.push('異常程度（EONET 無規模／嚴重度數值，不計分）');
    } else if (e.domain === 'economic') {
      missing.push('匯率異常（無歷史基準，不計分）');
    }

    // 多來源：僅 true 才加分
    if (e.multiSourceConfirmed === true) {
      score += 20;
      reasons.push('多來源交叉證實 → +20');
    } else {
      missing.push('多來源驗證（單一來源，不計分）');
    }

    missing.push('影響範圍（INSUFFICIENT DATA，不計分）');
    missing.push('趨勢持續性（INSUFFICIENT DATA，無歷史資料）');

    score = Math.min(100, Math.max(0, score));

    const baseAlert = {
      id: `${e.id}|${RULE_VERSION}`,
      eventId: e.id,
      ruleVersion: RULE_VERSION,
      title: e.title,
      domain: e.domain,
      type: e.type,
      signalType: e.signalType || 'neutral',
      source: e.source,
      score: null,
      level: null,
      levelName: 'INSUFFICIENT DATA',
      reasons,
      missing,
      status: 'INSUFFICIENT DATA',
      note: '未達到有效判斷條件，不產生警報。分數非機率。',
      lastConfirmedAt: new Date().toISOString()
    };

    if (!hasJudgmentBasis) {
      alerts.push(baseAlert);
      continue;
    }

    const level = getLevel(score);
    alerts.push({
      ...baseAlert,
      score,
      level: level.min,
      levelName: level.name,
      status: 'OPEN',
      note: 'Phase 1.6 規則式 · 領域獨立 · 非機率 · 權重未經歷史回測校準'
    });
  }
  return alerts;
}