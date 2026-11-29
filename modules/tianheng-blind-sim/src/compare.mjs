/**
 * Five-way comparison. Does not overwrite either side's original findings.
 */
const RISK_RANK = { low: 1, medium: 2, high: 3, critical: 4 };

export const COMPARE_CLASSES = Object.freeze({
  BOTH: 'both',
  TIANHENG_ONLY: 'tianheng_only',
  NAO_ONLY: 'nao_only',
  CONFLICT: 'conflict',
  INSUFFICIENT: 'insufficient'
});

export function compareFindings(tianhengRun, naoDoc) {
  if (!tianhengRun?.findings) {
    const err = new Error('比對失敗：尚未有天衡推理結果');
    err.code = 'COMPARE_BLOCKED';
    throw err;
  }
  if (!naoDoc?.cases) {
    const err = new Error('比對失敗：尚未匯入審計部 AI 結果');
    err.code = 'COMPARE_BLOCKED';
    throw err;
  }
  const left = indexByKey(tianhengRun.findings);
  const right = indexByKey(naoDoc.cases);
  const keys = new Set([...left.keys(), ...right.keys()]);
  const results = [];
  for (const key of keys) {
    const t = left.get(key) || null;
    const n = right.get(key) || null;
    results.push(classify(key, t, n));
  }
  results.sort((a, b) => a.subject_key.localeCompare(b.subject_key, 'zh-Hant'));
  return {
    nao_origin: naoDoc.origin,
    nao_is_test_fixture: !!naoDoc.test_fixture,
    disclaimer: naoDoc.test_fixture
      ? '審計部 AI 側目前使用測試夾具，不能視為真實審計成果。'
      : null,
    results
  };
}

function indexByKey(items) {
  const map = new Map();
  for (const it of items) {
    if (!it?.subject_key) continue;
    if (!map.has(it.subject_key)) map.set(it.subject_key, it);
  }
  return map;
}

function hasEvidence(item) {
  if (!item) return false;
  if (Array.isArray(item.evidence) && item.evidence.length) return true;
  if (Array.isArray(item.facts) && item.facts.length) return true;
  return false;
}

function classify(subject_key, t, n) {
  const base = {
    subject_key,
    tianheng: t,
    nao: n,
    tianheng_original: t,
    nao_original: n
  };
  if (t && n && (!hasEvidence(t) || !hasEvidence(n))) {
    return { ...base, class: COMPARE_CLASSES.INSUFFICIENT, reason: '一方或雙方缺少可追溯證據，無法比對。' };
  }
  if (t && !n) {
    if (!hasEvidence(t) || t.conclusion === 'insufficient_data') {
      return { ...base, class: COMPARE_CLASSES.INSUFFICIENT, reason: '僅天衡提出但證據不足或資料不完整，無法作為單方發現。' };
    }
    return { ...base, class: COMPARE_CLASSES.TIANHENG_ONLY, reason: '只有天衡發現。' };
  }
  if (n && !t) {
    if (!hasEvidence(n) || n.conclusion === 'insufficient_data') {
      return { ...base, class: COMPARE_CLASSES.INSUFFICIENT, reason: '僅審計部 AI 側提出但證據不足，無法作為單方發現。' };
    }
    return { ...base, class: COMPARE_CLASSES.NAO_ONLY, reason: '只有審計部 AI 側發現（若為測試夾具，不得當成正式漏查）。' };
  }
  if (t && n) {
    if (isConflict(t, n)) {
      return { ...base, class: COMPARE_CLASSES.CONFLICT, reason: '雙方對同一標的結論相反或不一致，交由人工裁決，AI 不得自動消除分歧。' };
    }
    return { ...base, class: COMPARE_CLASSES.BOTH, reason: '雙方都發現且方向一致。' };
  }
  return { ...base, class: COMPARE_CLASSES.INSUFFICIENT, reason: '無法分類。' };
}

function isConflict(t, n) {
  const tAnom = !!t.anomaly;
  const nAnom = n.anomaly != null ? !!n.anomaly : n.conclusion === 'anomaly_detected';
  if (tAnom !== nAnom && (t.conclusion === 'no_anomaly' || n.conclusion === 'no_anomaly' || tAnom || nAnom)) {
    if (t.conclusion === 'insufficient_data' || n.conclusion === 'insufficient_data') return false;
    if (tAnom !== nAnom) return true;
  }
  const tr = RISK_RANK[t.risk_level];
  const nr = RISK_RANK[n.risk_level];
  if (tr && nr && Math.abs(tr - nr) >= 2) return true;
  if (t.kind && n.kind && t.kind !== n.kind && tAnom && nAnom) {
    if ((t.kind === 'shortfall' && n.kind === 'overshoot') || (t.kind === 'overshoot' && n.kind === 'shortfall')) {
      return true;
    }
  }
  return false;
}
