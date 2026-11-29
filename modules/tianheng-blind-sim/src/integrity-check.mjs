/**
 * Recompute official-table identities, subtotals and cross-table figures.
 * Does not invent errors: a check with no mismatch yields no finding.
 * Must never receive 審計部 AI results or the official-findings baseline.
 */
const TOTAL_AGENCY = /^(合計|總計|總數|全國合計|合計數)$/;
const FOOTER = '研究議題，非違法結論。';

function n(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function absDiff(a, b) {
  if (a == null || b == null) return null;
  return Math.abs(a - b);
}

export function checkOfficialTableIntegrity(rows, options = {}) {
  if (options && (options.baseline || options.nao || options.naoResults || options.officialFindings)) {
    const err = new Error('BLIND_VIOLATION: 表內一致性檢查不得讀取官方審核意見基準或審計部 AI 結果');
    err.code = 'BLIND_VIOLATION';
    throw err;
  }
  const list = Array.isArray(rows) ? rows : [];
  const findings = [];
  findings.push(...checkIdentities(list));
  findings.push(...checkGroupTotals(list));
  findings.push(...checkCrossTable(list));
  return findings;
}

function checkIdentities(rows) {
  const out = [];
  for (const r of rows) {
    const final = n(r.final_realized);
    const adj = n(r.audit_adjustment);
    const audited = n(r.audited);
    if (final == null || adj == null || audited == null) continue;
    const computed = final + adj;
    const diff = computed - audited;
    if (Math.abs(diff) <= 1) continue; // 允許 1 元四捨五入
    out.push(makeFinding(r, {
      kind: 'identity_mismatch',
      title: `${r.fiscal_year}年 ${r.agency} ${r.account} 審定數與決算加修正不相等`,
      reported: audited,
      computed,
      diff,
      dimension: 'budget',
      risk_level: riskFromAmount(Math.abs(diff)),
      facts: [
        `表「${tableName(r)}」列「${r.agency}／${r.account}」：決算實現數 ${fmt(final)}${unitSuffix(r)}，審計調整（修正）數 ${fmt(adj)}${unitSuffix(r)}，兩者相加應為 ${fmt(computed)}${unitSuffix(r)}，但表列審定數為 ${fmt(audited)}${unitSuffix(r)}，差額 ${fmt(diff)}${unitSuffix(r)}。`,
        `來源 SHA-256：${r.source_sha256}。頁面／表名：${pageRef(r)}。`
      ],
      why: '若「審定＝決算±修正」的恆等式不成立，同一列的三個官方數字無法互相印證，後續引用該列審定數時應先向原表核對是否為列印、單位或解析問題。'
    }));
  }
  return out;
}

function isTotalLabel(s) {
  const t = String(s || '').trim();
  return TOTAL_AGENCY.test(t);
}

/** 中間小計（直轄市各機關、台灣省各縣市機關等）不是明細，加進去會重複計算。 */
function isIntermediateSubtotal(s) {
  const t = String(s || '').trim();
  return /(小計|其中|各機關|各縣市機關|各縣機關|直轄市合計|縣市合計|地方合計)/.test(t);
}

function leafRows(list, field) {
  return list.filter((r) => !isTotalLabel(r.agency) && !isIntermediateSubtotal(r.agency) && n(r[field]) != null);
}

function groupKey(r) {
  return [
    r.fiscal_year || '',
    r.source_sha256 || '',
    r.account || '',
    (r.extra && (r.extra.table_title || r.extra.table_index)) || r.category || '',
    r.dataset_id || (r.extra && r.extra.dataset_id) || '',
    (r.extra && (r.extra.period || '')) || '',
    (r.extra && (r.extra.sheet || '')) || '',
    r.unit || (r.extra && r.extra.unit) || ''
  ].join('|');
}

function checkGroupTotals(rows) {
  const groups = new Map();
  for (const r of rows) {
    if (n(r.audited) == null && n(r.final_realized) == null && n(r.budget) == null) continue;
    const k = groupKey(r);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  const out = [];
  for (const [, list] of groups) {
    if (list.length < 3) continue;
    const totals = list.filter((r) => isTotalLabel(r.agency));
    if (!totals.length) continue;
    for (const field of ['budget', 'final_realized', 'audited']) {
      const totalRow = totals.find((r) => n(r[field]) != null);
      if (!totalRow) continue;
      const parts = leafRows(list, field);
      if (parts.length < 2) continue;
      const computed = parts.reduce((s, r) => s + r[field], 0);
      const reported = totalRow[field];
      const diff = computed - reported;
      if (Math.abs(diff) <= 1) continue;
      // 明細加總明顯小於合計（常見：表只列出部分科目）不當成表內算術錯誤。
      if (diff < 0 && Math.abs(diff) / Math.max(1, Math.abs(reported)) > 0.005) continue;
      out.push(makeFinding(totalRow, {
        kind: 'subtotal_mismatch',
        title: `${totalRow.fiscal_year}年「${tableName(totalRow)}」${fieldLabel(field)}合計與明細加總不符`,
        reported,
        computed,
        diff,
        dimension: 'budget',
        risk_level: riskFromAmount(Math.abs(diff)),
        facts: [
          `表「${tableName(totalRow)}」列印的「${totalRow.agency}」${fieldLabel(field)}為 ${fmt(reported)}${unitSuffix(totalRow)}；同表同科目的 ${parts.length} 筆非合計列加總為 ${fmt(computed)}${unitSuffix(totalRow)}，差額 ${fmt(diff)}${unitSuffix(totalRow)}。`,
          `來源 SHA-256：${totalRow.source_sha256}。頁面／表名：${pageRef(totalRow)}。`
        ],
        why: '同一張表的合計列應等於所列明細之和。不符時，可能是列印或解析誤差，或合計另含表中未列出的項目；引用該合計前應回到原表核對。'
      }));
    }
  }
  return out;
}

function crossKey(r) {
  return [
    r.fiscal_year,
    r.agency,
    r.account,
    r.unit || '',
    (r.extra && (r.extra.period || '')) || '',
    (r.extra && (r.extra.sheet || '')) || ''
  ].join('|');
}

function checkCrossTable(rows) {
  const groups = new Map();
  for (const r of rows) {
    if (isTotalLabel(r.agency) || isIntermediateSubtotal(r.agency)) continue;
    if (n(r.audited) == null && n(r.final_realized) == null && n(r.budget) == null) continue;
    const k = crossKey(r);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  const out = [];
  for (const [, list] of groups) {
    const bySha = new Map();
    for (const r of list) {
      const sha = r.source_sha256 || '';
      if (!bySha.has(sha)) bySha.set(sha, r);
    }
    if (bySha.size < 2) continue;
    const arr = [...bySha.values()];
    for (let i = 0; i < arr.length; i++) {
      for (let j = i + 1; j < arr.length; j++) {
        const a = arr[i], b = arr[j];
        for (const field of ['budget', 'final_realized', 'audited']) {
          if (n(a[field]) == null || n(b[field]) == null) continue;
          const diff = a[field] - b[field];
          if (Math.abs(diff) <= 1) continue;
          out.push(makeFinding(a, {
            kind: 'cross_table_mismatch',
            title: `${a.fiscal_year}年 ${a.agency} ${a.account} 在兩份官方表的${fieldLabel(field)}不一致`,
            reported: a[field],
            computed: b[field],
            diff,
            dimension: 'budget',
            risk_level: riskFromAmount(Math.abs(diff)),
            facts: [
              `同一年度、機關、科目「${a.agency}／${a.account}」：來源 ${a.source_sha256}（${tableName(a)}）的${fieldLabel(field)}為 ${fmt(a[field])}${unitSuffix(a)}；來源 ${b.source_sha256}（${tableName(b)}）為 ${fmt(b[field])}${unitSuffix(b)}，差額 ${fmt(diff)}${unitSuffix(a)}。`,
              `頁面／表名：${pageRef(a)} 相對 ${pageRef(b)}。`
            ],
            why: '兩份官方表描述同一科目卻給出不同數字時，引用前應核對口徑（含不含特種基金、單位、是否為審定數）是否一致，不能直接把兩表數字加總或互相取代。'
          }));
        }
      }
    }
  }
  return out;
}

function fieldLabel(f) {
  return { budget: '預算數', final_realized: '決算實現數', audited: '審定數' }[f] || f;
}

function tableName(r) {
  return (r.extra && (r.extra.table_title || r.extra.original_filename)) || r.account || '（未標表名）';
}

function pageRef(r) {
  const p = (r.extra && (r.extra.official_page || r.extra.page)) || r.official_page || '（解析列未附頁碼，以表名與 SHA-256 追溯）';
  return String(p);
}

function riskFromAmount(absDiff) {
  if (absDiff >= 1e9) return 'critical';
  if (absDiff >= 1e8) return 'high';
  if (absDiff >= 1e6) return 'medium';
  return 'low';
}

function unitSuffix(r) {
  const u = String((r && (r.unit || (r.extra && r.extra.unit))) || '').trim();
  if (!u || /元/.test(u)) return ' 元';
  if (/件/.test(u)) return ' 件';
  if (/個/.test(u)) return ' 個';
  if (/項/.test(u)) return ' 項次';
  return ' ' + u;
}

function fmt(v) {
  if (v == null) return '本表未提供';
  return Number(v).toLocaleString('zh-TW');
}

function makeFinding(r, spec) {
  const ev = [{
    source_sha256: r.source_sha256,
    official_page: (r.extra && r.extra.official_page) || r.official_page || null,
    table_title: tableName(r),
    dataset_id: r.dataset_id || (r.extra && r.extra.dataset_id) || null,
    agency: r.agency,
    account: r.account,
    fiscal_year: r.fiscal_year
  }];
  const figures = {
    reported: spec.reported,
    computed: spec.computed,
    diff: spec.diff,
    budget: n(r.budget),
    final_realized: n(r.final_realized),
    audited: n(r.audited),
    audit_adjustment: n(r.audit_adjustment)
  };
  const finding = {
    subject_key: [r.fiscal_year, 'integrity', spec.kind, r.agency, r.account, r.source_sha256].join('|'),
    title: spec.title,
    kind: spec.kind,
    dimension: spec.dimension,
    risk_level: spec.risk_level,
    status_tag: 'CONFIRMED',
    fiscal_year: r.fiscal_year,
    agency: r.agency,
    account: r.account,
    item: r.account,
    anomaly: true,
    conclusion: 'anomaly',
    facts: spec.facts,
    evidence: ev,
    figures,
    reported_value: spec.reported,
    computed_value: spec.computed,
    difference: spec.diff,
    table_title: tableName(r),
    page_ref: pageRef(r),
    explanation: spec.why + ' ' + FOOTER,
    recommendations: ['請回到該官方表核對列印與單位，再決定是否採用該數字。此為研究議題，不是違法結論。']
  };
  finding.narrative = [
    `問題所在：${spec.facts[0]}`,
    `推理依據：以同一列已載明的官方數字重新加減，不補值、不改寫原表。${spec.why}`,
    `建議查核方向：${finding.recommendations[0]}`,
    FOOTER
  ].join('');
  return finding;
}

export { FOOTER as INTEGRITY_FOOTER };
