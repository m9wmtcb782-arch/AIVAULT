/**
 * Official audit-findings baseline loader.
 * Used only after Tianheng has finished, to compute miss / false-positive rates.
 * reasonTianheng must never receive this document.
 */
import { readFile } from 'node:fs/promises';
import { sha256Hex } from './hash.mjs';

export const BASELINE_FORMAT = 'tianheng-official-audit-findings-baseline-v1';
export const BASELINE_PATH = 'data/national-audit/baseline/findings.json';
export const BASELINE_ORIGINS = Object.freeze({
  OFFICIAL_AUDIT_REPORT: 'OFFICIAL_AUDIT_REPORT',
  TEST_FIXTURE: 'TEST_FIXTURE'
});

const SHA = /^[0-9a-f]{64}$/;

export async function loadOfficialFindingsBaseline(filePath) {
  const path = filePath || BASELINE_PATH;
  let text;
  try {
    text = await readFile(path, 'utf8');
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) {
      return absent(`找不到基準檔 ${path}。漏查率與誤判率標示 BLOCKED。`);
    }
    const e = new Error('基準檔讀取失敗：' + (err.message || err));
    e.code = 'BASELINE_UNREADABLE';
    throw e;
  }
  return importOfficialFindingsBaseline(text, { path });
}

export async function importOfficialFindingsBaseline(input, { path } = {}) {
  let doc = input;
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) return absent('基準檔是空的。漏查率與誤判率標示 BLOCKED。');
    try {
      doc = JSON.parse(trimmed);
    } catch {
      const err = new Error('基準檔不是可解析的 JSON');
      err.code = 'FORMAT_ERROR';
      throw err;
    }
  }
  if (!doc || typeof doc !== 'object') {
    const err = new Error('基準格式錯誤：根節點必須是物件');
    err.code = 'FORMAT_ERROR';
    throw err;
  }
  if (doc.format && doc.format !== BASELINE_FORMAT) {
    const err = new Error('基準格式錯誤：format 必須為 ' + BASELINE_FORMAT);
    err.code = 'FORMAT_ERROR';
    throw err;
  }
  const origin = doc.origin || BASELINE_ORIGINS.OFFICIAL_AUDIT_REPORT;
  if (origin === BASELINE_ORIGINS.TEST_FIXTURE) {
    const d = String(doc.disclaimer || '');
    if (!/測試|夾具|不是官方/.test(d)) {
      const err = new Error('測試基準必須自我標示：disclaimer 需說明這不是官方審核意見');
      err.code = 'FORMAT_ERROR';
      throw err;
    }
  }
  const rawCases = Array.isArray(doc.cases) ? doc.cases : (Array.isArray(doc.findings) ? doc.findings : null);
  if (!rawCases) {
    const err = new Error('基準格式錯誤：缺少 cases 陣列');
    err.code = 'FORMAT_ERROR';
    throw err;
  }
  if (!rawCases.length) {
    return absent('基準沒有案件。漏查率與誤判率標示 BLOCKED。');
  }
  const cases = [];
  for (const [i, c] of rawCases.entries()) {
    if (!c || typeof c !== 'object') {
      const err = new Error(`基準第 ${i + 1} 筆不是物件`);
      err.code = 'FORMAT_ERROR';
      throw err;
    }
    if (c.fiscal_year == null || String(c.fiscal_year).trim() === '') {
      const err = new Error(`基準第 ${i + 1} 筆缺少年度`);
      err.code = 'FORMAT_ERROR';
      throw err;
    }
    const page = Number(c.page);
    if (!Number.isInteger(page) || page < 1) {
      const err = new Error(`基準第 ${i + 1} 筆缺少有效頁碼`);
      err.code = 'FORMAT_ERROR';
      throw err;
    }
    const sha = String(c.source_sha256 || c.sha256 || doc.source_report?.source_sha256 || '').toLowerCase();
    if (!SHA.test(sha)) {
      const err = new Error(`基準第 ${i + 1} 筆缺少來源檔 SHA-256`);
      err.code = 'FORMAT_ERROR';
      throw err;
    }
    const anomaly = c.anomaly == null ? true : !!c.anomaly;
    const agency = c.agency || c.government || '';
    const account = c.account || c.item || c.title || '';
    const subject_key = c.subject_key || [c.fiscal_year, agency, account, c.direction || 'finding'].filter(Boolean).join('|');
    cases.push({
      subject_key,
      fiscal_year: String(c.fiscal_year),
      agency: agency || null,
      account: account || null,
      title: c.title || c.finding_text || subject_key,
      finding_text: c.finding_text || null,
      anomaly,
      direction: c.direction || null,
      page,
      source_sha256: sha,
      official_url: c.official_url || doc.source_report?.official_url || null,
      original_filename: c.original_filename || doc.source_report?.original_filename || null
    });
  }
  const content_sha256 = await sha256Hex(typeof input === 'string' ? input : JSON.stringify(doc));
  return {
    present: true,
    format: BASELINE_FORMAT,
    origin,
    test_fixture: origin === BASELINE_ORIGINS.TEST_FIXTURE,
    disclaimer: doc.disclaimer || null,
    scope: doc.scope || null,
    path: path || null,
    content_sha256,
    case_count: cases.length,
    cases
  };
}

function absent(reason) {
  return {
    present: false,
    format: BASELINE_FORMAT,
    origin: null,
    test_fixture: false,
    disclaimer: null,
    path: null,
    content_sha256: null,
    case_count: 0,
    cases: [],
    reason
  };
}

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

export { absent as absentBaseline };
