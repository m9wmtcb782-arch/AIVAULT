import { COMPARE_CLASSES } from './compare.mjs';
import { baselineMatches } from './baseline-match.mjs';

const RISK_RANK = { low: 1, medium: 2, high: 3, critical: 4 };

export function computeMetrics(comparison, { humanBaseline, officialBaseline } = {}) {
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

  const evidenceRows = rows.filter((r) => r.tianheng || r.nao);
  const evidenceOk = evidenceRows.filter((r) =>
    (!r.tianheng || hasEvidence(r.tianheng)) && (!r.nao || hasEvidence(r.nao))
  ).length;
  const evidenceCompleteness = evidenceRows.length ? evidenceOk / evidenceRows.length : null;

  const baseline = normalizeBaseline(officialBaseline || humanBaseline);
  const missFalse = ratesFromBaseline(rows, baseline);

  let note = null;
  if (comparison?.nao_is_test_fixture) {
    note = '審計部 AI 側為測試夾具，指標只能用來驗證程式，不能當成真實審計表現。';
  }
  if (baseline?.test_fixture) {
    note = (note ? note + ' ' : '') + '漏查／誤判所用基準為測試夾具，不能當成正式審計評分。';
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
    note
  };
}

function normalizeBaseline(baseline) {
  if (!baseline || baseline.present === false) return null;
  const cases = baseline.cases || baseline.findings;
  if (!Array.isArray(cases) || !cases.length) return null;
  return { ...baseline, cases };
}

function ratesFromBaseline(rows, baseline) {
  const blocked = {
    miss_rate: { status: 'BLOCKED', reason: '沒有官方審核意見基準（data/national-audit/baseline/findings.json），漏查率不予計算。' },
    false_positive_rate: { status: 'BLOCKED', reason: '沒有官方審核意見基準，誤判率不予計算。' }
  };
  if (!baseline) return blocked;
  return {
    miss_rate: computeMiss(rows, baseline),
    false_positive_rate: computeFalsePositive(rows, baseline)
  };
}

function hasEvidence(item) {
  if (!item) return false;
  return (Array.isArray(item.evidence) && item.evidence.length > 0) ||
    (Array.isArray(item.facts) && item.facts.length > 0);
}

function sideFound(rows, side, baselineCase) {
  return rows.some((r) => {
    if (!r[side]?.anomaly) return false;
    if (r.subject_key && r.subject_key === baselineCase.subject_key) return true;
    return baselineMatches(baselineCase, {
      subject_key: r.subject_key,
      fiscal_year: r[side]?.fiscal_year,
      agency: r[side]?.agency,
      account: r[side]?.account || r[side]?.item
    });
  });
}

function computeMiss(rows, baseline) {
  const positives = baseline.cases.filter((c) => c.anomaly !== false);
  if (!positives.length) {
    return { status: 'BLOCKED', reason: '基準沒有標記為發現／異常的正例，漏查率不予計算。' };
  }
  let missT = 0, missN = 0;
  for (const c of positives) {
    if (!sideFound(rows, 'tianheng', c)) missT++;
    if (!sideFound(rows, 'nao', c)) missN++;
  }
  const official = baseline.origin === 'OFFICIAL_AUDIT_REPORT' || (baseline.format || '').includes('official-audit-findings');
  return {
    status: 'COMPUTED',
    tianheng: missT / positives.length,
    nao: missN / positives.length,
    baseline_anomaly_count: positives.length,
    note: official
      ? `對 ${positives.length} 筆官方審核意見正例計算漏查率。比對鍵為 subject_key，或同一年度＋機關＋科目。官方審核意見與天衡統計規則的案件鍵常常不同，漏查不代表違法或舞弊。`
      : undefined
  };
}

function computeFalsePositive(rows, baseline) {
  const negatives = baseline.cases.filter((c) => c.anomaly === false);
  if (!negatives.length) {
    return { status: 'BLOCKED', reason: '基準未提供負例（anomaly: false）標註，誤判率不予計算。' };
  }
  const rate = (side) => {
    const preds = rows.filter((r) => r[side]?.anomaly);
    if (!preds.length) return null;
    let fp = 0, known = 0;
    for (const r of preds) {
      const hit = negatives.find((c) => baselineMatches(c, {
        subject_key: r.subject_key,
        fiscal_year: r[side]?.fiscal_year,
        agency: r[side]?.agency,
        account: r[side]?.account || r[side]?.item
      }) || c.subject_key === r.subject_key);
      if (hit) {
        known++;
        fp++;
      } else if (baseline.cases.some((c) => c.subject_key === r.subject_key || baselineMatches(c, r[side] || r))) {
        known++;
      }
    }
    if (!known) return null;
    return fp / known;
  };
  return { status: 'COMPUTED', tianheng: rate('tianheng'), nao: rate('nao'), baseline_negative_count: negatives.length };
}

export { RISK_RANK };
