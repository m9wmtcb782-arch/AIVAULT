import { COMPARE_CLASSES } from './compare.mjs';

const RISK_RANK = { low: 1, medium: 2, high: 3, critical: 4 };

export function computeMetrics(comparison, { humanBaseline } = {}) {
  const rows = comparison?.results || [];
  const both = rows.filter((r) => r.class === COMPARE_CLASSES.BOTH);
  const tOnly = rows.filter((r) => r.class === COMPARE_CLASSES.TIANHENG_ONLY);
  const nOnly = rows.filter((r) => r.class === COMPARE_CLASSES.NAO_ONLY);
  const conflict = rows.filter((r) => r.class === COMPARE_CLASSES.CONFLICT);
  const insuff = rows.filter((r) => r.class === COMPARE_CLASSES.INSUFFICIENT);
  const comparable = both.length + tOnly.length + nOnly.length + conflict.length;
  const jointRate = comparable === 0 ? null : both.length / comparable;

  let riskAgree = null;
  if (both.length) {
    const agreed = both.filter((r) => r.tianheng?.risk_level && r.tianheng.risk_level === r.nao?.risk_level).length;
    riskAgree = agreed / both.length;
  }

  const withEvidence = rows.filter((r) => hasEvidence(r.tianheng) || hasEvidence(r.nao));
  const complete = rows.filter((r) => hasEvidence(r.tianheng) && (r.nao ? hasEvidence(r.nao) : r.class === COMPARE_CLASSES.TIANHENG_ONLY));
  // Evidence completeness: share of rows where every present side has evidence.
  const evidenceRows = rows.filter((r) => r.tianheng || r.nao);
  const evidenceOk = evidenceRows.filter((r) =>
    (!r.tianheng || hasEvidence(r.tianheng)) && (!r.nao || hasEvidence(r.nao))
  ).length;
  const evidenceCompleteness = evidenceRows.length ? evidenceOk / evidenceRows.length : null;

  const missFalse = {
    miss_rate: { status: 'BLOCKED', reason: '漏查率只有在具有人工覆核基準時才計算。' },
    false_positive_rate: { status: 'BLOCKED', reason: '誤判率只有在具有人工覆核基準時才計算。' }
  };
  if (humanBaseline && Array.isArray(humanBaseline.cases) && humanBaseline.cases.length) {
    missFalse.miss_rate = computeMiss(rows, humanBaseline);
    missFalse.false_positive_rate = computeFalsePositive(rows, humanBaseline);
  }

  return {
    joint_discovery_rate: jointRate,
    tianheng_independent_count: tOnly.length,
    nao_independent_count: nOnly.length,
    both_count: both.length,
    conflict_count: conflict.length,
    insufficient_count: insuff.length,
    comparable_count: comparable,
    risk_level_agreement_rate: riskAgree,
    evidence_completeness_rate: evidenceCompleteness,
    ...missFalse,
    note: comparison?.nao_is_test_fixture
      ? '審計部 AI 側為測試夾具，指標只能用來驗證程式，不能當成真實審計表現。'
      : null
  };
}

function hasEvidence(item) {
  if (!item) return false;
  return (Array.isArray(item.evidence) && item.evidence.length > 0) ||
    (Array.isArray(item.facts) && item.facts.length > 0);
}

function computeMiss(rows, baseline) {
  // 漏查：基準認為有異常，但該側沒有對應發現（或判為無異常）
  const keys = new Set(baseline.cases.filter((c) => c.anomaly).map((c) => c.subject_key));
  if (!keys.size) return { status: 'BLOCKED', reason: '人工基準沒有標記為異常的案件。' };
  const foundT = new Set(rows.filter((r) => r.tianheng?.anomaly).map((r) => r.subject_key));
  const foundN = new Set(rows.filter((r) => r.nao?.anomaly).map((r) => r.subject_key));
  let missT = 0, missN = 0;
  for (const k of keys) {
    if (!foundT.has(k)) missT++;
    if (!foundN.has(k)) missN++;
  }
  return {
    status: 'COMPUTED',
    tianheng: missT / keys.size,
    nao: missN / keys.size,
    baseline_anomaly_count: keys.size
  };
}

function computeFalsePositive(rows, baseline) {
  const truth = new Map(baseline.cases.map((c) => [c.subject_key, !!c.anomaly]));
  const rate = (side) => {
    const preds = rows.filter((r) => r[side]?.anomaly);
    if (!preds.length) return null;
    const fp = preds.filter((r) => truth.has(r.subject_key) && truth.get(r.subject_key) === false).length;
    const known = preds.filter((r) => truth.has(r.subject_key)).length;
    if (!known) return null;
    return fp / known;
  };
  return { status: 'COMPUTED', tianheng: rate('tianheng'), nao: rate('nao') };
}

export { RISK_RANK };
