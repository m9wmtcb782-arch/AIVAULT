import { canonicalJson, sha256Hex } from './hash.mjs';
import { GOVERNANCE } from './governance.mjs';
import { TIANHENG_ENGINE } from './reason.mjs';
import { toCanonicalRecords } from './normalize.mjs';
import { defaultWeights, describeWeights } from './weights.mjs';

export async function buildReport({ sources, tianheng, comparison, metrics, log, failed_sources, data_version, baseline, integrity_findings, risk_index, legal_analysis } = {}) {
  const official_records = (sources || []).flatMap((s) => toCanonicalRecords(s.parsed || s));
  const findings = tianheng?.findings || [];
  const payload = {
    format: 'tianheng-blind-sim-report-v1',
    generated_at: new Date().toISOString(),
    engine: TIANHENG_ENGINE,
    governance: GOVERNANCE,
    sources: (sources || []).map((s) => s.source).filter(Boolean),
    tianheng_finding_count: findings.length,
    tianheng_findings: findings,
    nao_origin: comparison?.nao_origin || null,
    nao_is_test_fixture: !!comparison?.nao_is_test_fixture,
    comparison: comparison?.results || [],
    metrics,
    official_records,
    baseline: baseline && baseline.present ? {
      present: true,
      origin: baseline.origin || null,
      format: baseline.format || null,
      case_count: baseline.case_count || (baseline.cases || []).length,
      source_sha256: baseline.content_sha256 || null,
      path: baseline.path || 'data/national-audit/baseline/findings.json',
      test_fixture: !!baseline.test_fixture
    } : { present: false, path: 'data/national-audit/baseline/findings.json', case_count: 0 },

    failed_sources: failed_sources || [],
    reasoning_steps: tianheng?.reasoning_steps || [],
    risk_chart: riskChart(findings),
    report_no: null,
    data_version: data_version || null,
    integrity_findings: integrity_findings || [],
    risk_index: risk_index || null,
    legal_analysis: legal_analysis || null,
    // 權重模式與版本：沒有帶入時，代表引擎以預設固定模式執行（網頁目前即是如此）。
    weights: tianheng?.weights || describeWeights(defaultWeights()),
    early_warning: tianheng?.early_warning || null,
    ...(tianheng?.monthly_ranking ? { monthly_ranking: tianheng.monthly_ranking } : {}),
    limitations: [
      '官方表沒有的欄位必須保持空值，不得填補。',
      '沒有審計部 AI 真實結果時，只能標示測試模型，不能稱為雙 AI 比對已完成。',
      '天衡大型模型推理若未接線，model_status 必須為 BLOCKED。',
      '異常與風險分級不構成違法或舞弊結論。'
    ],
    operation_log: log || []
  };
  const sha256 = await sha256Hex(canonicalJson({
    format: payload.format,
    sources: payload.sources,
    tianheng_findings: payload.tianheng_findings,
    integrity_findings: payload.integrity_findings,
    risk_index: payload.risk_index,
    legal_analysis: payload.legal_analysis,
    comparison: payload.comparison,
    metrics: payload.metrics,
    engine: payload.engine
  }));
  payload.sha256 = sha256;
  payload.report_no = 'TH-BLIND-' + sha256.slice(0, 12).toUpperCase();
  return payload;
}

function riskChart(findings) {
  const chart = { low: 0, medium: 0, high: 0, critical: 0 };
  for (const f of findings || []) {
    if (chart[f.risk_level] != null) chart[f.risk_level]++;
  }
  return chart;
}
