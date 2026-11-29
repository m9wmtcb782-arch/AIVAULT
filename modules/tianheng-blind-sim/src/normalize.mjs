/**
 * Normalize official parsed files into the contract columns:
 * fiscal_year, agency, account, budget, final_realized, audited,
 * audit_adjustment, source_sha256.
 * Does not invent missing budget or other numbers.
 */

const WIDE_ACCOUNTS = [
  { account: '歲入', final: 'revenue_final', audited: 'revenue_audited', adj: 'revenue_audit_adjustment' },
  { account: '歲出', final: 'expenditure_final', audited: 'expenditure_audited', adj: 'expenditure_audit_adjustment' },
  { account: '歲入歲出餘絀', final: 'balance_final', audited: 'balance_audited', adj: 'balance_audit_adjustment' }
];

export function isCanonicalRecord(row) {
  return row && typeof row === 'object' &&
    'fiscal_year' in row && 'agency' in row && 'account' in row &&
    'source_sha256' in row &&
    ('final_realized' in row || 'audited' in row || 'budget' in row || 'audit_adjustment' in row);
}

export function toCanonicalRecords(doc) {
  if (!doc) return [];
  const records = Array.isArray(doc.records) ? doc.records : [];
  const sha = doc.source_sha256 || doc.sha256 || null;
  const out = [];
  for (const row of records) {
    if (isCanonicalRecord(row) && !('revenue_final' in row) && !('expenditure_final' in row)) {
      out.push(decorate(row, doc, sha));
      continue;
    }
    if (row && ('revenue_final' in row || 'expenditure_final' in row || 'balance_final' in row)) {
      for (const map of WIDE_ACCOUNTS) {
        out.push(decorate({
          fiscal_year: row.fiscal_year || doc.fiscal_year,
          agency: row.agency || row.government || doc.agency,
          account: map.account,
          budget: row.budget == null ? null : row.budget,
          final_realized: numOrNull(row[map.final]),
          audited: numOrNull(row[map.audited]),
          audit_adjustment: numOrNull(row[map.adj]),
          source_sha256: row.source_sha256 || sha,
          unit: row.unit || doc.unit || null
        }, doc, sha));
      }
      continue;
    }
    if (row && (row.item || row.account_title || row.account)) {
      out.push(decorate({
        fiscal_year: row.fiscal_year || doc.fiscal_year,
        agency: row.agency || row.government || doc.agency,
        account: row.account || row.account_title || row.item,
        budget: firstNum(row.budget, row.budget_thousand),
        final_realized: firstNum(row.final_realized, row.final_account, row.actual, row.actual_thousand),
        audited: firstNum(row.audited, row.audited_realized),
        audit_adjustment: firstNum(row.audit_adjustment, row.adjustment, row.adjustment_realized),
        source_sha256: row.source_sha256 || sha,
        unit: row.unit || doc.unit || null
      }, doc, sha));
    }
  }
  return out;
}

function numOrNull(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function firstNum(...vals) {
  for (const v of vals) {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
  }
  return null;
}

function decorate(row, doc, sha) {
  return {
    fiscal_year: String(row.fiscal_year || doc.fiscal_year || ''),
    agency: String(row.agency || ''),
    account: String(row.account || ''),
    budget: row.budget == null ? null : row.budget,
    final_realized: row.final_realized == null ? null : row.final_realized,
    audited: row.audited == null ? null : row.audited,
    audit_adjustment: row.audit_adjustment == null ? null : row.audit_adjustment,
    source_sha256: row.source_sha256 || sha,
    unit: row.unit || doc.unit || null,
    official_url: row.official_url || doc.official_url || null,
    official_page: row.official_page || doc.official_page || null,
    original_filename: row.original_filename || doc.original_filename || null,
    category: row.category || doc.category || null
  };
}
