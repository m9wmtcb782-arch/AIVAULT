/**
 * Early Warning Engine (Rules-based) — Phase 1.6.1
 * RULE_VERSION: v1.6.1
 * 缺少地理相關性或影響範圍時不產生正式警報。
 * 分數為規則評估結果，不是開戰機率。
 */
export const RULE_VERSION = 'v1.6.1';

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
    let hasFormalBasis = false;

    if (e.sourceCredibility?.value) {
      reasons.push(`來源說明：${e.sourceCredibility.value}（${e.sourceCredibility.basis}，未校準）`);
    }

    if (e.domain === 'natural_disaster' && typeof e.raw?.properties?.mag === 'number') {
      const mag = e.raw.properties.mag;
      if (e.taiwanRelated === true && mag >= 6) {
        score += 25;
        reasons.push(`台灣相關地震規模 ${mag} ≥6.0 → +25`);
        hasFormalBasis = true;
      } else if (e.taiwanRelated === true && mag >= 4.5) {
        reasons.push(`台灣相關地震規模 ${mag}，但缺少影響範圍資料，不產生正式警報`);
        missing.push('影響範圍');
      } else {
        reasons.push(`地震規模 ${mag}，台灣相關性：${e.taiwanRelated ? '是' : '否／未知'}（${e.taiwanRelatedBasis || ''}）`);
        missing.push('台灣地理相關性或影響範圍');
      }
    } else if (e.domain === 'natural_disaster') {
      missing.push('異常程度（無規模／嚴重度）');
    } else if (e.domain === 'economic') {
      missing.push('匯率異常（無歷史基準）');
    }

    if (e.corroborationStatus === 'MULTI_SOURCE' || e.multiSourceConfirmed === true) {
      score += 20;
      reasons.push('多來源交叉證實 → +20');
    } else {
      missing.push('多來源交叉證實（單一來源）');
    }

    missing.push('影響範圍（INSUFFICIENT DATA）');
    missing.push('趨勢（INSUFFICIENT DATA）');

    score = Math.min(100, Math.max(0, score));

    const now = new Date().toISOString();
    const base = {
      id: `${e.id}|${RULE_VERSION}`,
      eventId: e.id,
      ruleVersion: RULE_VERSION,
      title: e.title,
      domain: e.domain,
      type: e.type,
      signalType: e.signalType || 'neutral',
      source: e.source,
      taiwanRelated: e.taiwanRelated === true,
      taiwanRelatedBasis: e.taiwanRelatedBasis || '',
      retrievalStatus: e.retrievalStatus || 'OK',
      schemaStatus: e.schemaStatus || 'OK',
      sourceValidationStatus: e.sourceValidationStatus || 'BASIC_PASS',
      corroborationStatus: e.corroborationStatus || 'SINGLE_SOURCE',
      eventVerificationStatus: hasFormalBasis ? 'FORMAL' : 'PENDING',
      score: hasFormalBasis ? score : null,
      level: hasFormalBasis ? getLevel(score).min : null,
      levelName: hasFormalBasis ? getLevel(score).name : '尚待查證',
      reasons,
      missing,
      status: hasFormalBasis ? 'OPEN' : 'PENDING',
      note: hasFormalBasis
        ? 'Phase 1.6.1 規則式 · 領域獨立 · 非機率'
        : '一般事件紀錄／尚待查證，不產生正式警報。分數非機率。',
      firstSeenAt: now,
      lastSeenAt: now,
      lastSourceUpdatedAt: e.time || now,
      lastIndependentlyConfirmedAt: null
    };

    alerts.push(base);
  }
  return alerts;
}