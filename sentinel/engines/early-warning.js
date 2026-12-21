/**
 * Early Warning Engine (Rules-based) — Phase 1
 * 初始權重：來源可信度 20% 、異常程度 25% 、多來源 20% 、影響範圍 20% 、趨勢 15%
 * 不得將風險分數誤稱為事件發生機率
 */
const LEVELS = [
  { min: 0, max: 19, name: '正常' },
  { min: 20, max: 39, name: '注意' },
  { min: 40, max: 59, name: '警戒' },
  { min: 60, max: 79, name: '高度警戒' },
  { min: 80, max: 100, name: '重大警報' }
];

function getLevel(score) {
  return LEVELS.find(l => score >= l.min && score <= l.max) || LEVELS[0];
}

export function evaluateRules(events) {
  const alerts = [];
  for (const e of events) {
    let score = 0;
    let reasons = [];
    // 來源可信度
    score += (e.confidence / 100) * 20;
    reasons.push(`來源可信度 ${e.confidence}%`);
    // 異常程度（簡化規則）
    if (e.type === 'disaster' && e.raw?.properties?.mag >= 6) {
      score += 25;
      reasons.push('地震規模 ≥6.0');
    } else if (e.type === 'disaster') {
      score += 10;
    }
    if (e.type === 'finance') {
      score += 5; // 匯率變動需歷史比較，目前基礎分
      reasons.push('匯率資料（需歷史比較）');
    }
    // 多來源驗證（Phase 1 單來源）
    score += 5;
    // 影響範圍與趨勢（基礎）
    score += 8;
    score = Math.min(100, Math.round(score));
    const level = getLevel(score);
    if (score >= 20) {
      alerts.push({
        id: 'alert-' + Date.now() + '-' + e.id,
        title: e.title,
        type: e.type,
        source: e.source,
        score,
        level: level.min,
        levelName: level.name,
        confidence: e.confidence,
        reasons,
        evidence: e.raw,
        createdAt: new Date().toISOString(),
        status: 'OPEN',
        note: 'Phase 1 規則式 · 非機率預測'
      });
    }
  }
  return alerts;
}