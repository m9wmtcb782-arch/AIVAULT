/**
 * Baseline matching helpers. No Node built-ins — safe in the browser.
 */
export function baselineMatches(caseRow, finding) {
  if (!caseRow || !finding) return false;
  if (finding.subject_key && caseRow.subject_key && finding.subject_key === caseRow.subject_key) return true;
  const year = String(finding.fiscal_year || '');
  const agency = String(finding.agency || '');
  const account = String(finding.account || finding.item || '');
  if (year && caseRow.fiscal_year && year === String(caseRow.fiscal_year)
    && agency && caseRow.agency && agency === String(caseRow.agency)
    && account && caseRow.account && account === String(caseRow.account)) {
    return true;
  }
  return false;
}
