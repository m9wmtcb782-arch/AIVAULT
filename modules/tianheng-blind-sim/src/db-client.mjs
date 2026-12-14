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

/** 單次請求逾時（毫秒）。逾時或 5xx／網路錯誤會重試，最後仍失敗就丟出清楚的錯誤，不會無限等待。 */
export const REQUEST_TIMEOUT_MS = 20000;
export const REQUEST_RETRIES = 3;
export const IMPORT_DEADLINE_MS = 120000;

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function fetchWithRetry(fetchImpl, url, init, label, deadlineAt) {
  let lastErr = null;
  for (let attempt = 1; attempt <= REQUEST_RETRIES; attempt++) {
    if (deadlineAt && Date.now() > deadlineAt) break;
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), REQUEST_TIMEOUT_MS) : null;
    try {
      const res = await fetchImpl(url, ctl ? { ...init, signal: ctl.signal } : init);
      if (timer) clearTimeout(timer);
      if (res.ok) return res;
      const body = await res.text().catch(() => '');
      lastErr = new Error(label + '失敗 HTTP ' + res.status + (body ? '：' + body.slice(0, 200) : ''));
      lastErr.status = res.status;
      // 4xx（逾時 408/429 除外）重試也不會好，直接停止。
      if (res.status < 500 && res.status !== 408 && res.status !== 429) break;
    } catch (e) {
      if (timer) clearTimeout(timer);
      lastErr = new Error(label + (e && e.name === 'AbortError' ? '逾時（超過 ' + Math.round(REQUEST_TIMEOUT_MS / 1000) + ' 秒沒有回應）' : '連線失敗：' + ((e && e.message) || e)));
    }
    if (attempt < REQUEST_RETRIES) await sleep(500 * attempt);
  }
  const err = lastErr || new Error(label + '失敗：超過總等待時間');
  err.code = 'BLOCKED';
  throw err;
}

export async function restGetAll(cfg, pathAndQuery, fetchImpl = fetch) {
  const out = [];
  let from = 0;
  for (;;) {
    const url = cfg.url + pathAndQuery;
    const res = await fetchWithRetry(fetchImpl, url, {
      headers: headers(cfg.key, { Range: from + '-' + (from + PAGE_SIZE - 1) })
    }, '資料庫讀取');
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

/**
 * 以 id 作鍵的分頁（keyset）：每頁只用 id>上一頁最後一個 id＋limit，不用 offset、不要求 count=exact，
 * 每頁成本固定，不會因為頁數增加而越來越慢（114 年有上萬列，舊的 offset＋count 在資料庫忙時會超過 3 秒 statement timeout）。
 */
export async function restGetKeyset(cfg, basePathAndQuery, fetchImpl = fetch, opts = {}) {
  const out = [];
  let lastId = 0;
  const deadlineAt = opts.deadlineAt || (Date.now() + IMPORT_DEADLINE_MS);
  for (;;) {
    const url = cfg.url + basePathAndQuery + '&id=gt.' + lastId + '&order=id.asc&limit=' + PAGE_SIZE;
    const res = await fetchWithRetry(fetchImpl, url, { headers: headers(cfg.key) }, '資料庫讀取', deadlineAt);
    const chunk = await res.json();
    if (!Array.isArray(chunk)) {
      const err = new Error('資料庫回傳格式不是列陣列。');
      err.code = 'BLOCKED';
      throw err;
    }
    out.push(...chunk);
    if (typeof opts.onProgress === 'function') opts.onProgress(out.length);
    if (chunk.length < PAGE_SIZE) break;
    const last = chunk[chunk.length - 1];
    if (last == null || typeof last.id !== 'number' || last.id <= lastId) {
      const err = new Error('資料庫列缺少遞增的 id，無法安全分頁。');
      err.code = 'BLOCKED';
      throw err;
    }
    lastId = last.id;
  }
  return out;
}

export async function fetchFiscalYears(cfg, fetchImpl = fetch) {
  const res = await fetchWithRetry(fetchImpl, cfg.url + '/rest/v1/rpc/national_audit_fiscal_years', {
    method: 'POST',
    headers: headers(cfg.key),
    body: '{}'
  }, '年度清單查詢');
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

export async function fetchRowsForYears(cfg, years, fetchImpl = fetch, opts = {}) {
  if (!years.length) return [];
  const deadlineAt = Date.now() + IMPORT_DEADLINE_MS;
  const all = [];
  // 一年一年讀（fiscal_year=eq.；索引 national_audit_parsed_rows_fy_id_idx 讓每頁只掃該年度的列）。
  for (const y of years) {
    if (!/^\d{2,3}$/.test(String(y))) {
      const err = new Error('年度格式不正確：' + y);
      err.code = 'BLOCKED';
      throw err;
    }
    const base = '/rest/v1/national_audit_parsed_rows?fiscal_year=eq.' + encodeURIComponent(y) + '&select=*' + excludeFilter('dataset_id');
    const before = all.length;
    const rows = await restGetKeyset(cfg, base, fetchImpl, {
      deadlineAt,
      onProgress: (n) => { if (typeof opts.onProgress === 'function') opts.onProgress({ year: y, yearRows: n, totalRows: before + n }); }
    });
    for (const r of rows) all.push(r);
  }
  if (years.length > 1) all.sort((a, b) => (a.id || 0) - (b.id || 0));
  return all;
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
