/**
 * Browser-safe Base 1 national-audit Data API client.
 * Reuses the already-committed dawn-light-runtime.js connection strings in memory.
 * Never logs or writes the key. No anon writes.
 */
const BOOKKEEP_EXTRA = new Set([
  'table_title', 'official_page', 'official_url', 'original_filename',
  'parsed_path', 'dataset_id', 'wide_source_account', 'identity_ok',
  'doc_kind', 'record_index'
]);

export const PAGE_SIZE = 1000;

export async function loadSupabaseConfig(fetchImpl = fetch, runtimeUrl = './dawn-light-runtime.js') {
  const res = await fetchImpl(runtimeUrl);
  if (!res.ok) {
    const err = new Error('無法讀取既有前端資料庫設定（HTTP ' + res.status + '），已停止，未寫死金鑰。');
    err.code = 'BLOCKED';
    throw err;
  }
  const text = await res.text();
  const url = text.match(/SUPABASE_URL\s*=\s*"([^"]+)"/);
  const key = text.match(/ANON_KEY\s*=\s*"([^"]+)"/);
  if (!url || !key || !url[1] || !key[1]) {
    const err = new Error('既有前端設定沒有可用的資料庫連線資料，已停止，未寫死金鑰。');
    err.code = 'BLOCKED';
    throw err;
  }
  return { url: url[1].replace(/\/$/, ''), key: key[1] };
}

function headers(key, extra = {}) {
  return {
    apikey: key,
    Authorization: 'Bearer ' + key,
    Accept: 'application/json',
    'Content-Type': 'application/json',
    ...extra
  };
}

export async function restGetAll(cfg, pathAndQuery, fetchImpl = fetch) {
  const out = [];
  let from = 0;
  for (;;) {
    const url = cfg.url + pathAndQuery;
    const res = await fetchImpl(url, {
      headers: headers(cfg.key, {
        Range: from + '-' + (from + PAGE_SIZE - 1),
        Prefer: 'count=exact'
      })
    });
    if (!res.ok) {
      const body = await res.text();
      const err = new Error('資料庫讀取失敗 HTTP ' + res.status + (body ? '：' + body.slice(0, 200) : ''));
      err.code = 'BLOCKED';
      throw err;
    }
    const chunk = await res.json();
    if (!Array.isArray(chunk)) {
      const err = new Error('資料庫回傳格式不是列陣列。');
      err.code = 'BLOCKED';
      throw err;
    }
    out.push(...chunk);
    if (chunk.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return out;
}

export async function fetchFiscalYears(cfg, fetchImpl = fetch) {
  const res = await fetchImpl(cfg.url + '/rest/v1/rpc/national_audit_fiscal_years', {
    method: 'POST',
    headers: headers(cfg.key),
    body: '{}'
  });
  if (!res.ok) {
    const body = await res.text();
    const err = new Error('年度清單查詢失敗 HTTP ' + res.status + (body ? '：' + body.slice(0, 200) : ''));
    err.code = 'BLOCKED';
    throw err;
  }
  const data = await res.json();
  const years = (Array.isArray(data) ? data : [])
    .map((r) => String(r.fiscal_year || r).trim())
    .filter((y) => /^\d{2,3}$/.test(y));
  years.sort((a, b) => Number(a) - Number(b));
  return [...new Set(years)];
}

/**
 * 參考／明細資料集不進入雙盲模擬的預設匯入：
 *  - ODAP-*：審計部開放資料 API 的逐科目明細（數十萬列，瀏覽器載不動，也會與彙總表重複比對）；
 *  - NAO-FINAL-AMOUNT-*：最終審定數額表（與審定數額彙總表同值，只作勾稽參考，避免重複產生案件）。
 * 它們仍完整存在後端、可查證；只是模擬的輸入不含它們，天衡既有結果與資料版本不因此改變。
 */
export const SIM_EXCLUDED_DATASET_PREFIXES = ['ODAP-', 'NAO-FINAL-AMOUNT-'];
const excludeFilter = (col) => '&and=(' + SIM_EXCLUDED_DATASET_PREFIXES.map((p) => col + '.not.like.' + p + '*').join(',') + ')';

export async function fetchDatasetsForYears(cfg, years, fetchImpl = fetch) {
  if (!years.length) return [];
  const list = years.map(encodeURIComponent).join(',');
  return restGetAll(cfg, '/rest/v1/national_audit_public_datasets?fiscal_year=in.(' + list + ')&select=*' + excludeFilter('id'), fetchImpl);
}

export async function fetchRowsForYears(cfg, years, fetchImpl = fetch) {
  if (!years.length) return [];
  const list = years.map(encodeURIComponent).join(',');
  return restGetAll(
    cfg,
    '/rest/v1/national_audit_parsed_rows?fiscal_year=in.(' + list + ')&select=*' + excludeFilter('dataset_id') + '&order=id.asc',
    fetchImpl
  );
}


export async function fetchDatasetsByIds(cfg, ids, fetchImpl = fetch) {
  const uniq = [...new Set((ids || []).filter(Boolean))];
  if (!uniq.length) return [];
  const list = uniq.map(encodeURIComponent).join(',');
  return restGetAll(cfg, '/rest/v1/national_audit_public_datasets?id=in.(' + list + ')&select=*', fetchImpl);
}

export async function fetchOfficialFindings(cfg, fetchImpl = fetch) {
  return restGetAll(cfg, '/rest/v1/national_audit_official_findings?select=*&order=subject_key.asc', fetchImpl);
}

function toNumber(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function dbRowToCanonical(r) {
  const extra = r.extra && typeof r.extra === 'object' ? r.extra : {};
  return {
    fiscal_year: r.fiscal_year,
    agency: r.agency,
    account: r.account,
    budget: toNumber(r.budget),
    final_realized: toNumber(r.final_realized),
    audited: toNumber(r.audited),
    audit_adjustment: toNumber(r.audit_adjustment),
    unit: r.unit,
    source_sha256: r.source_sha256,
    category: r.category,
    dataset_id: r.dataset_id,
    extra,
    official_page: extra.official_page,
    table_title: extra.table_title
  };
}

function recordFromRow(r) {
  const extra = r.extra && typeof r.extra === 'object' ? r.extra : {};
  const rec = {};
  for (const [k, v] of Object.entries(extra)) {
    if (!BOOKKEEP_EXTRA.has(k)) rec[k] = v;
  }
  if (r.fiscal_year && rec.fiscal_year == null) rec.fiscal_year = r.fiscal_year;
  if (r.agency && rec.agency == null && rec.government == null) rec.agency = r.agency;
  if (r.account && rec.account == null && rec.item == null) rec.account = r.account;
  if (r.budget != null && rec.budget == null) rec.budget = toNumber(r.budget);
  if (r.final_realized != null && rec.final_realized == null) rec.final_realized = toNumber(r.final_realized);
  if (r.audited != null && rec.audited == null) rec.audited = toNumber(r.audited);
  if (r.audit_adjustment != null && rec.audit_adjustment == null) rec.audit_adjustment = toNumber(r.audit_adjustment);
  if (r.unit && rec.unit == null) rec.unit = r.unit;
  return rec;
}

/**
 * Rebuild engine source documents from flattened DB rows (no invented numbers).
 * Wide 彙總 rows that share record_index / agency+year are folded back into one record.
 */
export function rowsToSources(datasets, rows) {
  const byDs = new Map();
  for (const r of rows || []) {
    const id = r.dataset_id;
    if (!id) continue;
    if (!byDs.has(id)) byDs.set(id, []);
    byDs.get(id).push(r);
  }
  const list = datasets && datasets.length
    ? datasets
    : [...byDs.keys()].map((id) => ({ id }));
  const sources = [];
  for (const ds of list) {
    const group = byDs.get(ds.id) || [];
    if (!group.length) continue;
    const seen = new Set();
    const records = [];
    for (const r of group) {
      const extra = r.extra && typeof r.extra === 'object' ? r.extra : {};
      const dedupe = extra.record_index != null
        ? 'i:' + extra.record_index
        : 'a:' + [r.agency, r.fiscal_year, r.source_sha256, extra.item || ''].join('|');
      if (seen.has(dedupe) && extra.wide_source_account) continue;
      seen.add(dedupe);
      records.push(recordFromRow(r));
    }
    const kind = (group[0].extra && group[0].extra.doc_kind) || ds.notes || null;
    const sha = ds.sha256 || group[0].source_sha256;
    const title = (group[0].extra && group[0].extra.table_title) || ds.name;
    sources.push({
      source: {
        source_id: ds.id,
        title: ds.name || ds.id,
        agency: ds.agency,
        period: ds.fiscal_year ? ds.fiscal_year + '年' : '',
        dataset_page: ds.official_page || (group[0].extra && group[0].extra.official_page),
        official_url: ds.official_url || (group[0].extra && group[0].extra.official_url),
        content_sha256: sha,
        original_filename: ds.filename || (group[0].extra && group[0].extra.original_filename),
        record_count: records.length
      },
      parsed: {
        kind,
        fiscal_year: ds.fiscal_year || group[0].fiscal_year,
        official_page: ds.official_page,
        official_url: ds.official_url,
        source_sha256: sha,
        table_name: title,
        unit: group[0].unit,
        records
      }
    });
  }
  return sources;
}

export function findingsToBaseline(rows) {
  const cases = (rows || []).map((r) => ({
    subject_key: r.subject_key,
    fiscal_year: r.fiscal_year,
    agency: r.agency,
    account: r.account,
    direction: r.direction,
    focus_area: r.focus_area,
    title: r.title,
    finding_text: r.finding_text,
    page: r.page,
    source_sha256: r.source_sha256,
    official_url: r.official_url,
    original_filename: r.original_filename,
    anomaly: r.anomaly,
    ...(r.extra && typeof r.extra === 'object' ? r.extra : {})
  }));
  return {
    present: cases.length > 0,
    origin: 'national_audit_official_findings',
    format: 'tianheng-official-audit-findings-baseline-v1',
    cases,
    case_count: cases.length,
    test_fixture: false,
    path: 'public.national_audit_official_findings'
  };
}
