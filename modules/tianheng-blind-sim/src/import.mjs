import { sha256Hex } from './hash.mjs';
import { parseMofTaxBudgetCsv, parseDgbasFinalBriefXml } from './parse.mjs';

export const SOURCE_FORMAT = 'tianheng-source-package-v1';
export const NAO_FORMAT = 'tianheng-nao-ai-results-v1';
export const NAO_ORIGINS = Object.freeze({
  TEST_FIXTURE: 'TEST_FIXTURE',
  AUTHORIZED_EXPORT: 'AUTHORIZED_EXPORT'
});

const REQUIRED_SOURCE = ['format', 'source_id', 'agency', 'dataset_page', 'license', 'retrieved_at', 'content_sha256', 'media_type'];
const REQUIRED_NAO = ['format', 'origin', 'disclaimer', 'source_fingerprints', 'cases'];
const RISK = new Set(['low', 'medium', 'high', 'critical']);
const CLAIM = new Set(['fact', 'inference', 'assumption', 'pending']);

export async function importSourcePackage(input, { seenHashes = new Set() } = {}) {
  if (input == null || input === '') {
    throw err('EMPTY_DATA', '空資料：沒有可匯入的來源');
  }
  let pkg = input;
  if (typeof input === 'string') {
    const t = input.trim();
    if (!t) throw err('EMPTY_DATA', '空資料：來源字串為空');
    if (t.startsWith('{')) {
      try { pkg = JSON.parse(t); }
      catch (e) { throw err('FORMAT_ERROR', '格式錯誤：來源 JSON 無法解析'); }
    } else if (t.includes('項目別') && t.includes('實徵淨額')) {
      throw err('FORMAT_ERROR', '請使用來源包裝 JSON（含中繼資料），不要只貼裸 CSV');
    } else if (t.includes('<') && t.includes('歲入歲出簡明')) {
      throw err('FORMAT_ERROR', '請使用來源包裝 JSON（含中繼資料），不要只貼裸 XML');
    } else {
      throw err('FORMAT_ERROR', '格式錯誤：無法識別的來源內容');
    }
  }
  if (typeof pkg !== 'object' || Array.isArray(pkg)) {
    throw err('FORMAT_ERROR', '格式錯誤：來源必須是物件');
  }
  if (pkg.format !== SOURCE_FORMAT) {
    throw err('FORMAT_ERROR', `格式錯誤：format 必須是 ${SOURCE_FORMAT}`);
  }
  for (const k of REQUIRED_SOURCE) {
    if (!pkg[k]) throw err('FORMAT_ERROR', `格式錯誤：缺少欄位 ${k}`);
  }
  if (!pkg.body && !pkg.records) {
    throw err('FORMAT_ERROR', '格式錯誤：缺少 body 或 records');
  }
  const body = pkg.body != null ? String(pkg.body) : canonicalBodyFromRecords(pkg);
  const hash = await sha256Hex(body.replace(/^\uFEFF/, ''));
  // Accept hash of the exact stored bytes (with BOM) or stripped body
  const rawHash = await sha256Hex(pkg.body != null ? String(pkg.body) : body);
  if (pkg.content_sha256 !== hash && pkg.content_sha256 !== rawHash) {
    throw err('INTEGRITY_ERROR', '完整性錯誤：content_sha256 與內容不符');
  }
  if (seenHashes.has(pkg.content_sha256) || seenHashes.has(hash)) {
    throw err('DUPLICATE_DATA', `重複資料：來源 ${pkg.source_id} 的內容雜湊已匯入`);
  }
  let parsed;
  try {
    if (pkg.media_type.includes('csv') || pkg.source_id.includes('16910')) {
      parsed = parseMofTaxBudgetCsv(body, pkg);
    } else if (pkg.media_type.includes('xml') || pkg.source_id.includes('177589')) {
      parsed = parseDgbasFinalBriefXml(body, pkg);
    } else {
      throw err('FORMAT_ERROR', `不支援的 media_type：${pkg.media_type}`);
    }
  } catch (e) {
    if (e.code) throw e;
    throw err('SERVICE_FAILURE', `解析失敗：${e.message}`);
  }
  const fingerprint = await sha256Hex({
    source_id: pkg.source_id,
    content_sha256: pkg.content_sha256,
    dataset_page: pkg.dataset_page,
    retrieved_at: pkg.retrieved_at
  });
  return {
    ok: true,
    source: {
      source_id: pkg.source_id,
      agency: pkg.agency,
      title: pkg.title || null,
      dataset_page: pkg.dataset_page,
      download_url: pkg.download_url || null,
      license: pkg.license,
      license_url: pkg.license_url || 'https://data.gov.tw/license',
      retrieved_at: pkg.retrieved_at,
      period: pkg.period || null,
      completeness: pkg.completeness || null,
      unit: parsed.unit,
      media_type: pkg.media_type,
      content_sha256: pkg.content_sha256,
      fingerprint,
      record_count: parsed.records.length
    },
    parsed
  };
}

export async function importNaoResults(input) {
  if (input == null || input === '') throw err('EMPTY_DATA', '空資料：沒有審計部 AI 結果');
  let doc = input;
  if (typeof input === 'string') {
    const t = input.trim();
    if (!t) throw err('EMPTY_DATA', '空資料：審計部 AI 結果字串為空');
    try { doc = JSON.parse(t); }
    catch { throw err('FORMAT_ERROR', '格式錯誤：審計部 AI JSON 無法解析'); }
  }
  if (typeof doc !== 'object' || Array.isArray(doc)) {
    throw err('FORMAT_ERROR', '格式錯誤：審計部 AI 結果必須是物件');
  }
  if (doc.format !== NAO_FORMAT) {
    throw err('FORMAT_ERROR', `格式錯誤：format 必須是 ${NAO_FORMAT}`);
  }
  for (const k of REQUIRED_NAO) {
    if (doc[k] == null) throw err('FORMAT_ERROR', `格式錯誤：缺少欄位 ${k}`);
  }
  if (!Object.values(NAO_ORIGINS).includes(doc.origin)) {
    throw err('FORMAT_ERROR', '格式錯誤：origin 必須是 TEST_FIXTURE 或 AUTHORIZED_EXPORT');
  }
  if (!Array.isArray(doc.cases)) throw err('FORMAT_ERROR', '格式錯誤：cases 必須是陣列');
  if (doc.origin === NAO_ORIGINS.TEST_FIXTURE && !/測試夾具|TEST_FIXTURE|不是審計/.test(String(doc.disclaimer))) {
    throw err('FORMAT_ERROR', '測試夾具必須在 disclaimer 中明確標示不是審計部真實結果');
  }
  const cases = [];
  const seen = new Set();
  for (const c of doc.cases) {
    if (!c || !c.subject_key) throw err('FORMAT_ERROR', '格式錯誤：案件缺少 subject_key');
    if (seen.has(c.subject_key)) throw err('DUPLICATE_DATA', `重複資料：案件 ${c.subject_key}`);
    seen.add(c.subject_key);
    if (c.risk_level && !RISK.has(c.risk_level)) {
      throw err('FORMAT_ERROR', `格式錯誤：無效的 risk_level ${c.risk_level}`);
    }
    if (c.claim_types) {
      for (const t of c.claim_types) {
        if (!CLAIM.has(t)) throw err('FORMAT_ERROR', `格式錯誤：無效的 claim_type ${t}`);
      }
    }
    // Preserve the original case as-is after validation (shallow copy, no field rewrite).
    cases.push(Object.freeze({ ...c }));
  }
  return {
    ok: true,
    origin: doc.origin,
    disclaimer: doc.disclaimer,
    source_fingerprints: doc.source_fingerprints,
    official: doc.origin === NAO_ORIGINS.AUTHORIZED_EXPORT,
    test_fixture: doc.origin === NAO_ORIGINS.TEST_FIXTURE,
    cases,
    raw: Object.freeze(doc)
  };
}

function canonicalBodyFromRecords() {
  throw err('FORMAT_ERROR', '目前只接受帶有原始 body 的來源包裝，以便核對 SHA-256');
}

function err(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

export async function retrieveOfficialSource(meta, fetchImpl) {
  if (typeof fetchImpl !== 'function') {
    throw err('SERVICE_FAILURE', '沒有提供可執行的下載函式');
  }
  let body;
  try {
    body = await fetchImpl(meta.download_url || meta.dataset_page);
  } catch (e) {
    const ex = new Error('服務失敗：無法下載官方資料（' + (e && e.message ? e.message : e) + '）');
    ex.code = 'SERVICE_FAILURE';
    throw ex;
  }
  if (body == null || body === '') {
    const ex = new Error('服務失敗：下載結果為空');
    ex.code = 'SERVICE_FAILURE';
    throw ex;
  }
  return body;
}

/** Import a catalog item already downloaded into data/national-audit. */
export async function importOfficialCatalogItem(entry, parsed) {
  if (!entry?.id || !entry.sha256 || !parsed?.kind) {
    throw err('FORMAT_ERROR', '官方目錄項目缺少 id、sha256 或解析結果');
  }
  const fingerprint = await sha256Hex({
    source_id: entry.id,
    content_sha256: entry.sha256,
    official_url: entry.official_url,
    retrieved_at: entry.downloaded_at
  });
  return {
    ok: true,
    source: {
      source_id: entry.id,
      agency: entry.agency,
      title: entry.name,
      dataset_page: entry.official_page,
      download_url: entry.official_url,
      license: entry.license || '公開資料（依審計部網站公開條件）',
      license_url: entry.license_url || entry.official_page,
      retrieved_at: entry.downloaded_at,
      period: entry.period,
      completeness: entry.period,
      unit: parsed.unit || null,
      media_type: entry.format,
      content_sha256: entry.sha256,
      fingerprint,
      record_count: Array.isArray(parsed.records) ? parsed.records.length : 0,
      version: entry.version,
      category: entry.category
    },
    parsed
  };
}
