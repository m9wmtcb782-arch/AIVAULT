/**
 * 天衡獨立推理：確定性規則引擎（免費、可重現）。
 * 本模組不得讀取審計部 AI 結論。實際大型模型推理目前為 BLOCKED（不呼叫付費 API）。
 */
import { assertNoIllegalityConclusion } from './governance.mjs';
import { toCanonicalRecords } from './normalize.mjs';
import { FIXED_PARAMS, defaultWeights, describeWeights, scoreRows } from './weights.mjs';
import { featuresFromRecords } from '../../adaptive-weights/tasks/tianheng-tax.mjs';
import { monthlyRanking } from './monthly-rank.mjs';

export const TIANHENG_ENGINE = {
  name: 'tianheng-rule-engine',
  version: 'tianheng-blind-reason-v1',
  model_status: 'BLOCKED',
  model_note: '第一期使用確定性規則引擎。免費本地／專用模型推理尚未接線，不得改用付費服務。'
};

// 門檻改由版本化權重提供；預設（固定）＝原本寫死的值，數值完全相同。
const ASSUMPTIONS = FIXED_PARAMS.thresholds;
// 115 年以下載日可能尚未全年完整，不作為高信心異常。

export function reasonTianheng(sources, options = {}) {
  const forbidden = [
    'nao_results', 'naoAiResults', 'auditOfficeAi',
    'baseline', 'officialBaseline', 'humanBaseline', 'findingsBaseline',
    'auditFindingsBaseline', 'official_findings'
  ];
  if (forbidden.some((k) => Object.prototype.hasOwnProperty.call(options, k))) {
    const err = new Error('盲測隔離：天衡推理不得接收審計部 AI 結論或官方審核意見基準');
    err.code = 'BLIND_VIOLATION';
    throw err;
  }
  if (!sources || !sources.length) {
    const err = new Error('空資料：沒有可推理的來源');
    err.code = 'EMPTY_DATA';
    throw err;
  }
  const W = options.weights || defaultWeights();
  const findings = [];
  for (const src of sources) {
    const kind = src.parsed?.kind || src.kind || src.format;
    if (kind === 'tianheng-official-audit-findings-baseline-v1' || kind === 'official-audit-findings-baseline') {
      const err = new Error('盲測隔離：天衡推理不得讀取官方審核意見基準');
      err.code = 'BLIND_VIOLATION';
      throw err;
    }
    if (src.parsed?.kind === 'mof-tax-budget-actual-16910') {
      findings.push(...reasonTaxBudget(src, W.thresholds));
      findings.push(...reasonTaxMultiyear(src, W.thresholds));
    } else if (src.parsed?.kind === 'dgbas-central-final-brief-177589') {
      findings.push(...reasonBudgetFinal(src, W.thresholds));
    } else if (src.parsed?.kind === 'nao-tax-supplement-refund') {
      findings.push(...reasonNaoTaxSupplement(src));
    } else if (src.parsed?.kind === 'nao-final-revenue-adjustment') {
      findings.push(...reasonNaoRevenueAdj(src));
    } else if (src.parsed?.kind === 'nao-final-expenditure-cut') {
      findings.push(...reasonNaoExpenditureCut(src));
    } else if (src.parsed?.kind === 'nao-central-final-audit-report-preface') {
      findings.push(...reasonNaoPreface(src));
    } else if (src.parsed?.kind === 'nao-final-account-audit-summary') {
      findings.push(...reasonOfficialFinalSummary(src));
    }
  }
  const officialDocs = (sources || []).filter((s) => s.parsed?.kind === 'nao-final-account-audit-summary');
  if (officialDocs.length) reasonOfficialCrossYear(officialDocs, findings);
  const early = W.model ? learnedEarlyWarning(sources, W, findings) : null;
  if (early) findings.push(...early.findings);
  assertNoIllegalityConclusion(findings);
  const reasoning_steps = buildReasoningSteps(officialDocs, findings);
  // 按月年中預警排序：只有明確帶入 options.monthly（月度排序權重檔＋年度/按月來源）才計算；
  // 不併入 findings（固定模式結果與舊版逐字相同），另放 run.monthly_ranking。
  const monthly_ranking = options.monthly && options.monthly.artifact
    ? monthlyRanking(options.monthly.sources || sources, options.monthly.artifact, { top: options.monthly.top || null })
    : undefined;
  return {
    engine: TIANHENG_ENGINE,
    assumption_card: W.thresholds,
    weights: describeWeights(W),
    early_warning: early ? early.summary : null,
    ...(monthly_ranking ? { monthly_ranking } : {}),
    findings,
    reasoning_steps,
    generated_at: new Date().toISOString()
  };
}

function reasonTaxBudget(src, A = ASSUMPTIONS) {
  const out = [];
  const records = src.parsed.records.filter((r) => roc(r.fiscal_year) >= A.focus_years_min);
  for (const r of records) {
    const incomplete = r.completeness === 'possibly_incomplete_current_year';
    if (r.achievement_pct == null && r.actual_thousand == null && r.budget_thousand == null) continue;
    if (r.budget_thousand == null && r.achievement_pct == null) {
      out.push(finding({
        src, r, dimension: 'tax', kind: 'missing_budget',
        anomaly: false, conclusion: 'insufficient_data', risk: 'low',
        pending: [`${r.item} 在 ${r.fiscal_year} 年缺少預算數，無法計算達成率。`],
        title: `${r.fiscal_year}年 ${r.item} 缺少預算數`
      }));
      continue;
    }
    const pct = r.achievement_pct;
    if (pct == null) continue;
    let risk = null;
    let anomaly = false;
    if (pct < A.tax_achievement_critical) { anomaly = true; risk = 'critical'; }
    else if (pct < A.tax_achievement_high) { anomaly = true; risk = 'high'; }
    else if (pct < A.tax_achievement_medium) { anomaly = true; risk = 'medium'; }
    else if (pct >= A.tax_overshoot_medium) { anomaly = true; risk = 'medium'; }
    if (!anomaly && !incomplete) continue;
    if (!anomaly && incomplete) continue;
    if (incomplete) risk = downgrade(risk);
    const shortfall = pct < 100;
    out.push(finding({
      src, r, dimension: 'tax', kind: shortfall ? 'shortfall' : 'overshoot',
      anomaly: true, conclusion: 'anomaly_detected', risk,
      title: `${r.fiscal_year}年 ${r.item} 稅收達成率 ${pct}%`,
      facts: [
        `官方資料記載 ${r.fiscal_year}年「${r.item}」實徵淨額 ${fmt(r.actual_thousand)} 千元，預算數 ${fmt(r.budget_thousand)} 千元，達成率 ${pct}%。`
      ],
      inferences: [
        shortfall
          ? `達成率低於本引擎假設門檻，列為稅收短徵／偏低的待查異常（不是違法判定）。`
          : `達成率高於本引擎假設的超收門檻，列為偏離預算的待查異常（不是違法判定）。`
      ],
      assumptions: [
        `短徵門檻：達成率 < ${A.tax_achievement_medium}% 為中、 < ${A.tax_achievement_high}% 為高、 < ${A.tax_achievement_critical}% 為重大。超收門檻：>= ${A.tax_overshoot_medium}%。`
      ],
      pending: incomplete ? [`${r.fiscal_year} 年可能尚未全年完整，信心降低。`] : [],
      recommendations: [
        '請以官方資料字典與後續修正版核對該稅目口徑後，再決定是否列入人工覆核。'
      ]
    }));
  }
  return out;
}

function reasonTaxMultiyear(src, A = ASSUMPTIONS) {
  const totals = src.parsed.records
    .filter((r) => r.item === '總計' && r.actual_thousand != null && roc(r.fiscal_year) >= A.focus_years_min)
    .sort((a, b) => roc(a.fiscal_year) - roc(b.fiscal_year));
  const out = [];
  for (let i = 1; i < totals.length; i++) {
    const prev = totals[i - 1];
    const cur = totals[i];
    if (cur.completeness === 'possibly_incomplete_current_year') {
      out.push(finding({
        src, r: cur, dimension: 'multiyear', kind: 'yoy_incomplete',
        anomaly: false, conclusion: 'insufficient_data', risk: 'low',
        title: `${cur.fiscal_year}年總計跨年比較因年度可能不完整而暫緩`,
        pending: [`${cur.fiscal_year} 年可能尚未全年完整，不與 ${prev.fiscal_year} 年做高信心年增率判定。`],
        facts: [`${cur.fiscal_year}年總計實徵 ${fmt(cur.actual_thousand)} 千元（下載時可能為未完年資料）。`]
      }));
      continue;
    }
    if (!prev.actual_thousand) continue;
    const yoy = ((cur.actual_thousand - prev.actual_thousand) / Math.abs(prev.actual_thousand)) * 100;
    const abs = Math.abs(yoy);
    if (abs < A.yoy_medium) continue;
    const risk = abs >= A.yoy_high ? 'high' : 'medium';
    out.push(finding({
      src, r: cur, dimension: 'multiyear', kind: 'yoy_change',
      anomaly: true, conclusion: 'anomaly_detected', risk,
      title: `${cur.fiscal_year}年稅收總計較 ${prev.fiscal_year}年變動 ${yoy.toFixed(1)}%`,
      facts: [
        `${prev.fiscal_year}年總計實徵 ${fmt(prev.actual_thousand)} 千元，${cur.fiscal_year}年總計實徵 ${fmt(cur.actual_thousand)} 千元。`
      ],
      inferences: [`年增率 ${yoy.toFixed(1)}% 超過本引擎跨年門檻，列為跨年度異常待查。`],
      assumptions: [`跨年門檻：|年增率| >= ${A.yoy_medium}% 為中、 >= ${A.yoy_high}% 為高。`],
      recommendations: ['請核對是否有稅制、歸屬或一次性因素，再決定是否人工覆核。']
    }));
  }
  return out;
}

function reasonBudgetFinal(src, A = ASSUMPTIONS) {
  const out = [];
  for (const r of src.parsed.records) {
    if (r.diff_pct == null) continue;
    const abs = Math.abs(r.diff_pct);
    if (abs < A.budget_diff_medium) continue;
    let risk = 'medium';
    if (abs >= A.budget_diff_critical) risk = 'critical';
    else if (abs >= A.budget_diff_high) risk = 'high';
    out.push(finding({
      src, r, dimension: 'budget', kind: 'budget_final_gap',
      anomaly: true, conclusion: 'anomaly_detected', risk,
      title: `${r.fiscal_year}年 ${r.item} 決算與預算差異 ${r.diff_pct}%`,
      facts: [
        `官方總決算簡明表：${r.fiscal_year}年「${r.item}」預算數 ${fmt(r.budget)} 元，決算數 ${fmt(r.final_account)} 元，增減 ${r.diff_pct}%。`
      ],
      inferences: ['預算與決算差異超過本引擎假設門檻，列為預算執行差異待查（不是違法判定）。'],
      assumptions: [
        `差異門檻：|增減百分比| >= ${A.budget_diff_medium}% 為中、 >= ${A.budget_diff_high}% 為高、 >= ${A.budget_diff_critical}% 為重大。`
      ],
      recommendations: ['請對照總決算審核報告及機關說明後，交由人工決定是否深入查核。']
    }));
  }
  return out;
}



function reasonNaoTaxSupplement(src) {
  const out = [];
  for (const r of src.parsed.records) {
    if (r.item === '小計') continue;
    if (!r.supplement_amount || r.supplement_amount < 100000000) continue; // 1億以上
    const risk = r.supplement_amount >= 500000000 ? 'high' : 'medium';
    const rec = { fiscal_year: src.parsed.fiscal_year, item: `${r.scope}-${r.item}` };
    out.push(finding({
      src, r: rec, dimension: 'tax', kind: 'official_supplement',
      anomaly: true, conclusion: 'anomaly_detected', risk,
      title: `${rec.fiscal_year}年 ${r.item} 官方補徵 ${r.supplement_amount.toLocaleString('zh-TW')} 元`,
      facts: [`審計部公務統計記載 ${rec.fiscal_year}年「${r.item}」（${r.scope}）依法補徵 ${r.supplement_cases} 件、${r.supplement_amount.toLocaleString('zh-TW')} 元。`],
      inferences: ['補徵金額達到本引擎關注門檻，列為稅收補徵待查項目。此為官方統計轉述，不是違法判定。'],
      assumptions: ['關注門檻：單一稅目補徵金額 >= 1 億元為中、 >= 5 億元為高。'],
      recommendations: ['請對照各稽徵機關原始處分與後續徵起情形，交由人工決定是否深入。']
    }));
  }
  return out;
}

function reasonNaoRevenueAdj(src) {
  const total = src.parsed.records.find((r) => r.item === '合計');
  const leak = total?.short_leak_miscategorized;
  const rec = { fiscal_year: src.parsed.fiscal_year, item: '歲入修正繳庫合計' };
  const out = [];
  if (total) {
    out.push(finding({
      src, r: rec, dimension: 'budget', kind: 'official_revenue_adjustment',
      anomaly: true, conclusion: 'anomaly_detected', risk: total.amount >= 1000000000 ? 'high' : 'medium',
      title: `${rec.fiscal_year}年決算修正歲入通知繳庫 ${total.amount.toLocaleString('zh-TW')} 元`,
      facts: [`審計部統計：${rec.fiscal_year}年審核各機關決算修正歲入通知繳庫合計 ${total.amount.toLocaleString('zh-TW')} 元。` + (leak != null ? `其中短、漏、誤列之各項收入為 ${leak.toLocaleString('zh-TW')} 元。` : '')],
      inferences: ['官方已列示決算修正繳庫，金額達到本引擎關注門檻，列為歲入修正待查。不是違法判定。'],
      assumptions: ['關注門檻：合計繳庫 >= 10 億元為高。'],
      recommendations: ['請以各機關審核通知與繳庫紀錄核對後，交由人工覆核。']
    }));
  }
  return out;
}

function reasonNaoExpenditureCut(src) {
  const total = src.parsed.records.find((r) => r.item === '合計');
  if (!total) return [];
  const rec = { fiscal_year: src.parsed.fiscal_year, item: '歲出剔除減列合計' };
  return [finding({
    src, r: rec, dimension: 'budget', kind: 'official_expenditure_cut',
    anomaly: true, conclusion: 'anomaly_detected', risk: total.amount >= 1000000000 ? 'high' : 'medium',
    title: `${rec.fiscal_year}年決算修正歲出通知繳庫 ${total.amount.toLocaleString('zh-TW')} 元`,
    facts: [`審計部統計：${rec.fiscal_year}年審核各機關決算修正歲出通知繳庫合計 ${total.amount.toLocaleString('zh-TW')} 元。`],
    inferences: ['官方已列示歲出剔除或減列繳庫，金額達到本引擎關注門檻，列為歲出修正待查。不是違法判定。'],
    assumptions: ['關注門檻：合計繳庫 >= 10 億元為高。'],
    recommendations: ['請核對剔除減列原因分類與機關說明後，交由人工覆核。']
  })];
}

function reasonNaoPreface(src) {
  const out = [];
  for (const r of src.parsed.records) {
    if (r.vs_budget_pct == null) continue;
    const abs = Math.abs(r.vs_budget_pct);
    if (abs < 15) continue;
    const rec = { fiscal_year: src.parsed.fiscal_year, item: r.item };
    out.push(finding({
      src, r: rec, dimension: 'budget', kind: 'audited_vs_budget',
      anomaly: true, conclusion: 'anomaly_detected', risk: abs >= 15 ? 'high' : 'medium',
      title: `${rec.fiscal_year}年 ${r.item} ${r.direction} ${abs}%`,
      facts: [`審計部 ${rec.fiscal_year} 年度中央政府總決算審核報告記載：${r.item}為 ${r.amount_text}，${r.direction}約 ${abs}%。`],
      inferences: ['審定數與預算的差異超過本引擎門檻，列為預算執行差異待查。金額為報告「億餘元」約數。不是違法判定。'],
      assumptions: ['門檻：|較預算百分比| >= 15% 為高。'],
      recommendations: ['請對照最終審定數額表與後續年度報告，交由人工覆核。']
    }));
  }
  return out;
}



const ADJ_HIGH = 100_000_000;
const ADJ_MEDIUM = 10_000_000;
const YOY_MEDIUM = 15;
const YOY_HIGH = 25;

function reasonOfficialFinalSummary(src) {
  const rows = toCanonicalRecords(src.parsed);
  const out = [];
  const sha = src.parsed?.sha256 || src.source?.content_sha256;
  if (!rows.length) {
    out.push(finding({
      src,
      r: { fiscal_year: src.parsed?.fiscal_year || 'NA', item: '解析列', agency: src.parsed?.agency, account: '（無）', calculations: ['toCanonicalRecords 得到 0 列'] },
      dimension: 'final_account', kind: 'parse_empty', anomaly: false,
      conclusion: 'insufficient_data', risk: 'low',
      title: `${src.parsed?.fiscal_year || ''} 總決算審定彙總沒有可推理的列`,
      pending: ['解析檔沒有標準列，本步不填補數字。']
    }));
    return out;
  }
  const year = rows[0].fiscal_year;
  const missingUnit = rows.filter((r) => !r.unit);
  if (missingUnit.length) {
    out.push(finding({
      src, r: { fiscal_year: year, item: '單位', account: '單位', agency: '（全部）', calculations: [`缺單位列數=${missingUnit.length}`] },
      dimension: 'final_account', kind: 'unit_missing', anomaly: false,
      conclusion: 'insufficient_data', risk: 'low',
      title: `${year}年部分列缺少單位`,
      facts: [`共 ${rows.length} 列，其中 ${missingUnit.length} 列沒有單位。`],
      pending: ['單位不明時不與其他資料集加總。']
    }));
  }
  const noBudget = rows.filter((r) => r.budget == null);
  if (noBudget.length === rows.length) {
    out.push(finding({
      src, r: { fiscal_year: year, item: '預算數', account: '預算數', agency: '（全部）', record_count: rows.length, calculations: ['budget 全為 null，不計算預決算比'] },
      dimension: 'budget', kind: 'budget_absent', anomaly: false,
      conclusion: 'insufficient_data', risk: 'low',
      title: `${year}年本表未提供預算數，預決算差異無法計算`,
      facts: [`本來源 ${rows.length} 列的預算數皆為 null（官方表沒有此欄）。`],
      pending: ['不得用其他資料集的預算數填補後再算差異。']
    }));
  }
  for (const r of rows) {
    if (r.audited == null && r.final_realized == null) continue;
    if (r.final_realized != null && r.audit_adjustment != null && r.audited != null) {
      const sum = r.final_realized + r.audit_adjustment;
      if (sum !== r.audited) {
        out.push(finding({
          src, r: { ...r, item: r.account, identity_sum: sum, calculations: [`${r.final_realized} + ${r.audit_adjustment} = ${sum}，審定數=${r.audited}`] },
          dimension: 'final_account', kind: 'identity_break', anomaly: true,
          conclusion: 'anomaly_detected', risk: 'high',
          title: `${r.fiscal_year}年 ${r.agency} ${r.account} 決算數加調整數不等於審定數`,
          facts: [`來源檔 SHA-256 ${sha}。`],
          inferences: ['列間恆等式不成立，需人工核對解析或原文。'],
          recommendations: ['請對照原始 PDF 該列後再決定是否採用。']
        }));
      }
    }
    const adj = r.audit_adjustment;
    if (typeof adj === 'number' && Math.abs(adj) >= ADJ_MEDIUM && r.agency !== '合計') {
      const risk = Math.abs(adj) >= ADJ_HIGH ? 'high' : 'medium';
      out.push(finding({
        src, r: { ...r, item: r.account, calculations: [`|審計調整數| = ${Math.abs(adj)}，門檻 medium=${ADJ_MEDIUM} high=${ADJ_HIGH}`] },
        dimension: 'final_account', kind: 'audit_adjustment_focus',
        anomaly: Math.abs(adj) >= ADJ_HIGH,
        conclusion: Math.abs(adj) >= ADJ_HIGH ? 'anomaly_detected' : 'watch',
        risk,
        title: `${r.fiscal_year}年 ${r.agency} ${r.account} 審計調整數 ${fmt(adj)} 元`,
        facts: [
          `決算實現數 ${fmt(r.final_realized)} 元，審計調整數 ${fmt(adj)} 元，審定數 ${fmt(r.audited)} 元。`,
          `來源：${r.original_filename || src.parsed?.original_filename || ''}，SHA-256 ${r.source_sha256 || sha}。`
        ],
        inferences: ['此為官方審定表上的調整幅度，只列為待覆核項目，不是違法判定。'],
        recommendations: ['請人工核對該政府別該科目的審核報告說明。']
      }));
    }
  }
  return out;
}

function reasonOfficialCrossYear(sources, findings) {
  const byKey = new Map();
  for (const src of sources) {
    for (const r of toCanonicalRecords(src.parsed)) {
      if (r.agency !== '中央') continue;
      const k = `${r.agency}|${r.account}`;
      if (!byKey.has(k)) byKey.set(k, []);
      byKey.get(k).push({ r, src });
    }
  }
  for (const [key, arr] of byKey) {
    arr.sort((a, b) => String(a.r.fiscal_year).localeCompare(String(b.r.fiscal_year)));
    for (let i = 1; i < arr.length; i++) {
      const prev = arr[i - 1].r, cur = arr[i].r, src = arr[i].src;
      if (typeof prev.audited !== 'number' || typeof cur.audited !== 'number' || prev.audited === 0) continue;
      const pct = ((cur.audited - prev.audited) / Math.abs(prev.audited)) * 100;
      if (Math.abs(pct) < YOY_MEDIUM) continue;
      const risk = Math.abs(pct) >= YOY_HIGH ? 'high' : 'medium';
      findings.push(finding({
        src,
        r: {
          ...cur,
          item: cur.account,
          prev_year: prev.fiscal_year,
          prev_audited: prev.audited,
          yoy_pct: pct,
          yoy_delta: cur.audited - prev.audited,
          prev_source_sha256: prev.source_sha256,
          calculations: [`(${cur.audited} - ${prev.audited}) / |${prev.audited}| * 100 = ${pct.toFixed(2)}%`]
        },
        dimension: 'final_account', kind: 'audited_yoy',
        anomaly: Math.abs(pct) >= YOY_HIGH,
        conclusion: Math.abs(pct) >= YOY_HIGH ? 'anomaly_detected' : 'watch',
        risk,
        title: `${cur.fiscal_year}年相對 ${prev.fiscal_year}年 中央 ${cur.account} 審定數變動 ${pct.toFixed(1)}%`,
        facts: [
          `${prev.fiscal_year}年審定數 ${fmt(prev.audited)} 元（SHA-256 ${prev.source_sha256}）。`,
          `${cur.fiscal_year}年審定數 ${fmt(cur.audited)} 元（SHA-256 ${cur.source_sha256}）。`
        ],
        inferences: ['跨年度比較僅在同一科目、同一機關、同一單位下進行。變動不是違法判定。'],
        recommendations: ['請人工對照各該年度總決算審核報告的說明。']
      }));
    }
  }
}

function buildReasoningSteps(officialDocs, findings) {
  const recs = officialDocs.flatMap((s) => toCanonicalRecords(s.parsed).map((r) => ({ r, sha: r.source_sha256 })));
  const shas = [...new Set(recs.map((x) => x.sha).filter(Boolean))];
  const years = [...new Set(recs.map((x) => x.r.fiscal_year))].sort();
  const agencies = [...new Set(recs.map((x) => x.r.agency))];
  const budgetMissing = recs.length && recs.every((x) => x.r.budget == null);
  const identityBreaks = findings.filter((f) => f.kind === 'identity_break').length;
  const adjFocus = findings.filter((f) => f.kind === 'audit_adjustment_focus').length;
  const yoy = findings.filter((f) => f.kind === 'audited_yoy').length;
  const risks = { low: 0, medium: 0, high: 0, critical: 0 };
  for (const f of findings) {
    if (risks[f.risk_level] != null) risks[f.risk_level]++;
  }
  const steps = [
    { step: 1, name: '完整性', status: recs.length ? 'ok' : 'insufficient', summary: recs.length ? `已讀取 ${officialDocs.length} 份官方審定彙總，正規化後 ${recs.length} 列，涵蓋年度 ${years.join('、')}。` : '沒有官方審定彙總列可檢查完整性。', source_sha256: shas, calculations: [`列數=${recs.length}`], evidence: shas },
    { step: 2, name: '數字與單位', status: recs.length && recs.every((x) => x.r.unit) ? 'ok' : (recs.length ? 'insufficient' : 'insufficient'), summary: recs.length ? `金額單位以各列 unit 為準（本批為「${recs[0].r.unit || '未標示'}」）。與其他單位的資料不得直接加總。` : '無列可核對單位。', source_sha256: shas, calculations: [], evidence: shas },
    { step: 3, name: '預決算差異', status: budgetMissing ? 'insufficient' : (recs.length ? 'ok' : 'insufficient'), summary: budgetMissing ? '本批官方表未提供預算數，budget 全為 null，不計算預決算差異，也不用其他資料填補。' : (recs.length ? '已按列檢查預算數與決算實現數。' : '無列可計算。'), source_sha256: shas, calculations: budgetMissing ? ['budget == null → 不計算 (final - budget) / budget'] : [], evidence: shas },
    { step: 4, name: '跨年度', status: years.length >= 2 ? 'ok' : 'insufficient', summary: years.length >= 2 ? `已比較中央政府 ${years.join('、')} 年同科目審定數，跨年變動達門檻者 ${yoy} 件。` : '可用年度不足，不編造跨年序列。', source_sha256: shas, calculations: [`YOY 門檻 medium=${YOY_MEDIUM}% high=${YOY_HIGH}%`], evidence: shas },
    { step: 5, name: '跨機關', status: agencies.length ? 'ok' : 'insufficient', summary: `本批含 ${agencies.length} 個機關／政府別。僅比較同一年度、同一科目的官方列。`, source_sha256: shas, calculations: [], evidence: shas },
    { step: 6, name: '異常偵測', status: 'ok', summary: `恆等式不成立 ${identityBreaks} 件；審計調整幅度達關注門檻 ${adjFocus} 件。異常不是違法。`, source_sha256: shas, calculations: [`|調整數| 門檻 medium=${ADJ_MEDIUM} high=${ADJ_HIGH}`], evidence: shas },
    { step: 7, name: '證據追溯', status: shas.length ? 'ok' : 'insufficient', summary: shas.length ? `每筆推論附原始檔 SHA-256 與官方網址。本批來源指紋 ${shas.length} 個。` : '沒有可追溯的來源指紋。', source_sha256: shas, calculations: [], evidence: shas },
    { step: 8, name: '風險分級', status: 'ok', summary: `低 ${risks.low}、中 ${risks.medium}、高 ${risks.high}、重大 ${risks.critical}。此為天衡規則分級，不是處分統計。`, source_sha256: shas, calculations: [], evidence: shas },
    { step: 9, name: '改善建議', status: 'ok', summary: '建議僅供人工覆核清單使用，系統不自動結案。', source_sha256: shas, calculations: [], evidence: shas },
    { step: 10, name: '歷史案例驗證', status: years.includes('110') || years.includes('111') ? 'ok' : 'insufficient', summary: years.includes('110') || years.includes('111') ? '已納入 110 年代官方審定彙總作為歷史對照，不作違法或舞弊結論。' : '本批沒有更早年度的官方列，歷史驗證標為資料不足。', source_sha256: shas, calculations: [], evidence: shas }
  ];
  return steps;
}

function composeNarrative({ kind, r, risk, src, facts, inferences, pending, recommendations }) {
  const year = r.fiscal_year || '';
  const agency = r.agency || '（未標示機關）';
  const account = r.account || r.item || '（未標示科目）';
  const sha = r.source_sha256 || src?.source?.content_sha256 || src?.parsed?.sha256 || '';
  const file = r.original_filename || src?.parsed?.original_filename || src?.source?.original_filename || '官方來源檔';
  const riskZh = { low: '低', medium: '中', high: '高', critical: '重大' }[risk] || (risk || '未分級');
  const footer = '研究議題，非違法結論。';
  let issue = '', basis = '', suggest = '';

  if (kind === 'audit_adjustment_focus') {
    const finalN = r.final_realized, adj = r.audit_adjustment, aud = r.audited;
    const absAdj = typeof adj === 'number' ? Math.abs(adj) : null;
    const ratio = (typeof finalN === 'number' && finalN !== 0 && typeof absAdj === 'number')
      ? ((absAdj / Math.abs(finalN)) * 100).toFixed(4) : null;
    issue = `問題所在：${year}年「${agency}」科目「${account}」的決算實現數為 ${fmt(finalN)} 元，審計調整數為 ${fmt(adj)} 元，審定數為 ${fmt(aud)} 元。調整數絕對值為 ${fmt(absAdj)} 元` +
      (ratio != null ? `，約占決算實現數的 ${ratio}%` : '（決算實現數為 0 或缺值，未計算占比）') +
      `。此幅度達到本引擎關注門檻，值得對照原始審定表，但不推論調整原因。`;
    basis = `推理依據：依「異常偵測」步驟的規則「審計調整幅度」（門檻中 ${fmt(ADJ_MEDIUM)} 元、高 ${fmt(ADJ_HIGH)} 元）標記。本項風險分級為「${riskZh}」。規則只比較同一列的決算實現數、審計調整數與審定數。`;
    suggest = `建議查核方向：請對照官方原始檔「${file}」${sha ? `（SHA-256 ${sha}）` : ''}中該政府別、該科目列，並查閱該年度總決算審核報告是否說明此調整。`;
  } else if (kind === 'audited_yoy') {
    const cur = r.audited, prev = r.prev_audited, prevY = r.prev_year, pct = r.yoy_pct, delta = r.yoy_delta;
    issue = `問題所在：中央政府科目「${account}」的審定數，由 ${prevY}年的 ${fmt(prev)} 元，變為 ${year}年的 ${fmt(cur)} 元，差額 ${fmt(delta)} 元，變動幅度 ${pct == null ? '（未計算）' : Number(pct).toFixed(2)}%。比較僅限同一機關、同一科目、同一單位。變動本身不說明原因。`;
    basis = `推理依據：依「跨年度」步驟的規則「審定數年增率」（門檻中 ${YOY_MEDIUM}%、高 ${YOY_HIGH}%）標記。本項風險分級為「${riskZh}」。`;
    suggest = `建議查核方向：請分別對照 ${prevY}年與 ${year}年官方審定彙總及總決算審核報告中該科目的說明，核對口徑是否一致。${sha ? `本年來源 SHA-256 ${sha}。` : ''}`;
  } else if (kind === 'identity_break') {
    const finalN = r.final_realized, adj = r.audit_adjustment, aud = r.audited, sum = r.identity_sum;
    const diff = (typeof sum === 'number' && typeof aud === 'number') ? sum - aud : null;
    issue = `問題所在：${year}年「${agency}」科目「${account}」的決算實現數 ${fmt(finalN)} 元加審計調整數 ${fmt(adj)} 元，得到 ${fmt(sum)} 元，但審定數為 ${fmt(aud)} 元` +
      (diff != null ? `，相差 ${fmt(diff)} 元` : '') +
      `。此恆等式在官方表結構中應成立，因此需核對解析或原文，不臆測原因。`;
    basis = `推理依據：依「完整性」與「數字與單位」步驟的列間核對規則：決算實現數＋審計調整數＝審定數。本項風險分級為「${riskZh}」。`;
    suggest = `建議查核方向：請打開官方原始檔「${file}」${sha ? `（SHA-256 ${sha}）` : ''}核對該列數字與小數／單位。在核對完成前，不將此列用於加總。`;
  } else if (kind === 'budget_absent') {
    const n = r.record_count || (facts && facts[0] && facts[0].match(/(\d+) 列/) ? facts[0].match(/(\d+) 列/)[1] : null);
    issue = `問題所在：${year}年本官方審定彙總表的預算數欄為空值（本表未提供預算數），因此無法把決算實現數或審定數與預算數比較，也不能計算預決算差異。`;
    basis = `推理依據：依「預決算差異」步驟。官方表沒有的欄位必須保持空值，不得用其他資料集填補後再計算。本項風險分級為「${riskZh}」。`;
    suggest = `建議查核方向：如需預算比較，請另找含預算數欄的官方來源，並註明單位與口徑。${sha ? `本表來源 SHA-256 ${sha}。` : ''}`;
  } else if (kind === 'unit_missing') {
    issue = `問題所在：${year}年解析列中有缺少金額單位的列，跨表加總可能誤用不同單位。`;
    basis = `推理依據：依「數字與單位」步驟。單位不明時不與其他資料集加總。本項風險分級為「${riskZh}」。`;
    suggest = `建議查核方向：請核對官方原始檔的填表說明與單位列。${sha ? `來源 SHA-256 ${sha}。` : ''}`;
  } else if (kind === 'parse_empty') {
    issue = `問題所在：${year || ''}官方審定彙總解析後沒有可推理的標準列，本步不填補數字。`;
    basis = `推理依據：依「完整性」步驟，無列則停止後續計算。本項風險分級為「${riskZh}」。`;
    suggest = `建議查核方向：請檢查解析檔與官方原始檔是否對應、是否可讀。`;
  } else if (kind === 'budget_final_gap' || kind === 'audited_vs_budget') {
    const item = account;
    issue = `問題所在：${year}年「${item}」的預算與決算／審定數出現達到本引擎門檻的差異。` + (facts && facts.length ? `依據記載：${facts[0]}` : '');
    basis = `推理依據：依「預決算差異」步驟的差異門檻規則。本項風險分級為「${riskZh}」。差異不是違法判定，也不說明原因。`;
    suggest = (recommendations && recommendations[0]) ? `建議查核方向：${recommendations[0]}` : '建議查核方向：請對照官方預算數與決算／審定數的口徑與期間後，交由人工覆核。';
  } else if (kind === 'yoy_change' || kind === 'yoy_incomplete') {
    issue = `問題所在：${year}年「${account}」與前一年度比較` + (kind === 'yoy_incomplete' ? '因資料可能尚未全年完整，僅作低信心提示。' : '出現達到門檻的變動。') + (facts && facts.length ? ` ${facts[0]}` : '');
    basis = `推理依據：依「跨年度」步驟。本項風險分級為「${riskZh}」。不臆測變動原因。`;
    suggest = (recommendations && recommendations[0]) ? `建議查核方向：${recommendations[0]}` : '建議查核方向：請對照相鄰年度官方資料的科目與口徑。';
  } else if (kind === 'official_supplement' || kind === 'official_revenue_adjustment' || kind === 'official_expenditure_cut') {
    issue = `問題所在：官方公務統計記載 ${year}年「${account}」出現達到本引擎關注門檻的補徵、歲入調整或歲出減列。` + (facts && facts.length ? ` ${facts[0]}` : '');
    basis = `推理依據：依「異常偵測」步驟，轉述官方統計並套用金額門檻。本項風險分級為「${riskZh}」。此為官方統計轉述，不是違法判定。`;
    suggest = (recommendations && recommendations[0]) ? `建議查核方向：${recommendations[0]}` : '建議查核方向：請回到官方公務統計原始檔核對該列。';
  } else if (kind === 'missing_budget') {
    issue = `問題所在：${year}年「${account}」缺少預算數，無法計算達成率或預決算比。`;
    basis = `推理依據：依「預決算差異」與「完整性」步驟。缺值不填補。本項風險分級為「${riskZh}」。`;
    suggest = '建議查核方向：請確認該年該科目在官方來源是否確無預算數。';
  } else {
    const detail = [...(facts || []), ...(inferences || []), ...(pending || [])].filter(Boolean).join(' ');
    issue = `問題所在：${year ? year + '年 ' : ''}「${agency}」科目「${account}」由規則引擎標記。` + (detail ? `依據：${detail}` : '未另附可轉述的數字說明。');
    basis = `推理依據：依天衡規則引擎（步驟視本項 kind「${kind}」對應完整性、數字與單位、預決算差異、跨年度或異常偵測）。本項風險分級為「${riskZh}」。不臆測原因，不判定違法。`;
    suggest = (recommendations && recommendations[0]) ? `建議查核方向：${recommendations[0]}` : '建議查核方向：請回到本項證據所列官方來源，由人工覆核數字與口徑。';
  }

  const narrative = [issue, basis, suggest, footer].filter(Boolean).join('');
  const figures = { fiscal_year: r.fiscal_year ?? null, agency: r.agency ?? null, account: r.account || r.item || null };
  if (kind === 'audit_adjustment_focus' || kind === 'identity_break') {
    figures.final_realized = r.final_realized ?? null;
    figures.audit_adjustment = r.audit_adjustment ?? null;
    figures.audited = r.audited ?? null;
    if (kind === 'identity_break') figures.identity_sum = r.identity_sum ?? null;
  } else if (kind === 'audited_yoy' || kind === 'yoy_change') {
    figures.audited = r.audited ?? null;
    figures.prev_year = r.prev_year ?? null;
    figures.prev_audited = r.prev_audited ?? null;
    figures.yoy_pct = r.yoy_pct ?? null;
    figures.yoy_delta = r.yoy_delta ?? null;
  } else if (kind === 'budget_absent') {
    if (r.record_count != null) figures.record_count = r.record_count;
  } else {
    for (const key of ['budget', 'final_realized', 'audit_adjustment', 'audited']) {
      if (r[key] != null) figures[key] = r[key];
    }
  }
  return { narrative, narrative_parts: { issue, basis, suggestion: suggest, footer }, figures };
}

function finding({ src, r, dimension, kind, anomaly, conclusion, risk, title, facts = [], inferences = [], assumptions = [], pending = [], recommendations = [] }) {
  const subject_key = [r.fiscal_year, dimension, normalizeItem(r.item), kind].join('|');
  const narr = composeNarrative({ kind, r, risk, src, facts, inferences, pending, recommendations });
  return {
    case_id: `tianheng:${subject_key}`,
    subject_key,
    fiscal_year: r.fiscal_year,
    agency: r.agency || null,
    account: r.account || r.item || null,
    item: r.item || r.account,
    calculations: r.calculations || [],
    dimension,
    kind,
    anomaly,
    risk_level: risk,
    conclusion,
    title,
    facts,
    inferences,
    assumptions,
    pending,
    evidence: [{
      source_id: src.source?.source_id,
      dataset_page: src.source?.dataset_page || src.parsed?.official_page,
      official_url: src.parsed?.official_url,
      original_filename: src.parsed?.original_filename || src.source?.original_filename,
      source_sha256: src.source?.content_sha256 || src.parsed?.sha256,
      content_sha256: src.source?.content_sha256 || src.parsed?.sha256,
      fiscal_year: r.fiscal_year,
      item: r.item || r.account,
      agency: r.agency
    }],
    rationale_summary: [...facts, ...inferences, ...pending].join(' '),
    recommendations,
    claim_types: [
      facts.length ? 'fact' : null,
      inferences.length ? 'inference' : null,
      assumptions.length ? 'assumption' : null,
      pending.length ? 'pending' : null
    ].filter(Boolean),
    legality_judgment: 'not_applicable',
    legality_note: '本引擎只標記統計異常與風險分級，不判定違法。',
    narrative: narr.narrative,
    narrative_parts: narr.narrative_parts,
    figures: narr.figures,
    status_tag: 'CONFIRMED'
  };
}

function normalizeItem(item) {
  return String(item).replace(/\s+/g, '').replace(/^[0-9一二三四五六七八九十]、?/, '');
}

function roc(y) { return Number(y); }
function downgrade(risk) {
  return { critical: 'high', high: 'medium', medium: 'low', low: 'low' }[risk] || 'low';
}
function fmt(n) { return n == null ? '（缺值）' : Number(n).toLocaleString('zh-TW'); }

/**
 * 變動／應需求變動模式：用學過的權重對 16910 稅目做「事前預警」。
 * 只用前三年資料與當年預算（與訓練同一份特徵程式）。沒有前兩年資料的列不預測、不補值。
 * 預警是模型推論（status_tag＝MODEL_PREDICTION，anomaly＝false），不是事實，也不是違法判定。
 */
function learnedEarlyWarning(sources, W, ruleFindings) {
  const out = [];
  const summary = { mode: W.mode, version_sha256: W.version_sha256, overlay: W.overlay?.id || null, ...(W.tradeoff ? { tradeoff: W.tradeoff, measured_summary: W.measured_summary } : {}), scored: 0, predicted_positive: 0, insufficient_history: 0, attached_to_rule_findings: 0, new_prediction_findings: 0, scores: [] };
  const A = W.thresholds;
  for (const src of sources) {
    if (src.parsed?.kind !== 'mof-tax-budget-actual-16910') continue;
    const feats = featuresFromRecords(src.parsed.records || []);
    const recs = (src.parsed.records || []).filter((r) => roc(r.fiscal_year) >= A.focus_years_min);
    const rows = feats.rows.filter((r) => r.year >= A.focus_years_min);
    summary.insufficient_history += Math.max(0, recs.filter((r) => r.budget_thousand != null && r.budget_thousand > 0).length - rows.length);
    if (!rows.length) continue;
    const p = scoreRows(W.model, rows);
    rows.forEach((row, i) => {
      const prob = Math.round(p[i] * 1e6) / 1e6;
      const predicted = p[i] >= W.model.threshold;
      summary.scored++;
      summary.scores.push({ fiscal_year: String(row.year), item: row.item, p: prob });
      if (predicted) summary.predicted_positive++;
      const tag = { p: prob, predicted, weight_mode: W.mode, version_sha256: W.version_sha256, overlay: W.overlay?.id || null };
      const year = String(row.year);
      const hits = ruleFindings.filter((f) => f.dimension === 'tax' && String(f.fiscal_year) === year && f.item === row.item && ['shortfall', 'overshoot', 'missing_budget'].includes(f.kind));
      for (const f of hits) { f.early_warning = tag; summary.attached_to_rule_findings++; }
      if (!predicted || hits.some((f) => f.anomaly)) return;
      const risk = p[i] >= W.model.risk_bins.high ? 'high' : p[i] >= W.model.risk_bins.medium ? 'medium' : 'low';
      const r = { fiscal_year: year, item: row.item };
      const pct = Math.round(p[i] * 1000) / 10;
      const label = W.overlay ? W.overlay.label_definition : '天衡規則異常（達成率 < 85% 或 >= 150%）';
      const facts = [];
      const inferences = [`【測試模型預測】依前三年資料與當年預算，學過的權重估計「${row.item}」${year} 年出現「${label}」的機率為 ${pct}%。這是模型推論，不是事實，也不是違法判定。`];
      out.push({
        case_id: `tianheng:${year}|tax|${normalizeItem(row.item)}|learned_early_warning`,
        subject_key: `${year}|tax|${normalizeItem(row.item)}|learned_early_warning`,
        fiscal_year: year,
        agency: null,
        account: row.item,
        item: row.item,
        calculations: [],
        dimension: 'tax',
        kind: 'learned_early_warning',
        anomaly: false,
        risk_level: risk,
        conclusion: 'model_prediction',
        title: `${year}年 ${row.item} 事前預警機率 ${pct}%（測試模型）`,
        facts,
        inferences,
        assumptions: [`權重模式：${W.mode}；版本 SHA-256：${W.version_sha256}`, ...(W.tradeoff ? [`${W.tradeoff}。${W.measured_summary || ''}`] : [])],
        pending: ['需以當年實際實徵結果核對，交由人工決定是否列入覆核。'],
        evidence: [{
          source_id: src.source?.source_id,
          dataset_page: src.source?.dataset_page || src.parsed?.official_page,
          source_sha256: src.source?.content_sha256 || src.parsed?.sha256,
          content_sha256: src.source?.content_sha256 || src.parsed?.sha256,
          fiscal_year: year,
          item: row.item
        }],
        rationale_summary: inferences.join(' '),
        recommendations: ['預警只用來排列人工覆核優先順序，請以官方實徵數核對。'],
        claim_types: ['inference', 'assumption', 'pending'],
        legality_judgment: 'not_applicable',
        legality_note: '本引擎只標記統計異常與風險分級，不判定違法。',
        narrative: inferences[0],
        narrative_parts: { issue: inferences[0], basis: `權重版本 ${W.version_sha256}`, suggestion: '請以官方實徵數核對。', footer: '測試模型／非正式審計結果' },
        figures: {},
        early_warning: tag,
        status_tag: 'MODEL_PREDICTION'
      });
      summary.new_prediction_findings++;
    });
  }
  return { findings: out, summary };
}
