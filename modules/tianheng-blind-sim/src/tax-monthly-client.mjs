/**
 * 天衡｜全國稅收逐月資料讀取（第一基地）。
 * 後端：public.tax_audit_datasets，RLS 只允許 tax_audit_memberships 內的已登入成員讀取；本模組用使用者自己的登入 JWT，
 * 不使用 service_role、不寫入、不記錄金鑰。未登入或無成員授權時回報 BLOCKED，改用 repo 內官方原始檔（驗 SHA-256）分析。
 */
import { loadSupabaseConfig, PAGE_SIZE } from './db-client.mjs';
import { DATASET_ID, normalizeRow } from './tax-monthly-anomaly.mjs';
export const PARSED_PATH = './data/national-audit/tax-monthly-110-115/parsed/MOF-I2401-ACCT-MONTHLY-110-115.json';
export const RAW_PATH = './data/national-audit/tax-monthly-110-115/raw/i2401_11001_11512.csv';
export function userToken(storage = globalThis.localStorage) {
  try { const j = JSON.parse(storage.getItem('sb-clcddygkaaqqtsbswgdf-auth-token') || 'null'); return (j && (j.access_token || (j.currentSession && j.currentSession.access_token))) || null; } catch { return null; }
}
const AUTH_KEY = 'sb-clcddygkaaqqtsbswgdf-auth-token';
function jwtExp(t) { try { return JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).exp || 0; } catch { return 0; } }
/** 取得有效的登入 token：access_token 過期（或 60 秒內到期）時，用 refresh_token 向 Supabase Auth 換新並寫回 localStorage。 */
const refreshFlights = new WeakMap();
/** 取得有效登入 token；逾期或被 401 拒絕時，以 refresh_token 更新。單一 storage 同時間只執行一次 refresh。 */
export async function freshUserToken({ force = false, storage = globalThis.localStorage, fetchImpl = fetch } = {}) {
  let j = null;
  try { j = JSON.parse(storage.getItem(AUTH_KEY) || 'null'); } catch { return null; }
  if (!j || !storage) return null;
  const sess = j.currentSession || j;
  const tok = sess.access_token;
  if (tok && !force && jwtExp(tok) * 1000 > Date.now() + 60000) return tok;
  if (!sess.refresh_token) return null;

  const pending = refreshFlights.get(storage);
  if (pending) return pending;
  const work = (async () => {
    try {
      const cfg = await loadSupabaseConfig(fetchImpl);
      const r = await fetchImpl(cfg.url + '/auth/v1/token?grant_type=refresh_token', {
        method: 'POST',
        headers: { apikey: cfg.key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: sess.refresh_token })
      });
      if (!r.ok) return null;
      const n = await r.json();
      if (!n || !n.access_token || !n.refresh_token) return null;
      const merged = Object.assign({}, sess, n, {
        expires_at: n.expires_at || Math.floor(Date.now() / 1000) + (n.expires_in || 3600)
      });
      storage.setItem(AUTH_KEY, JSON.stringify(
        j.currentSession ? Object.assign({}, j, { currentSession: merged }) : merged
      ));
      return n.access_token;
    } catch { return null; }
  })();
  refreshFlights.set(storage, work);
  try { return await work; }
  finally { refreshFlights.delete(storage); }
}
export async function fetchBackendRows({ fetchImpl = fetch, token = userToken(), cfg } = {}) {
  if (!token) return { status: 'BLOCKED', reason: '尚未登入 AIVAULT；後端資料表只允許已登入且具天衡審計成員身分的帳號讀取', rows: [] };
  cfg = cfg || await loadSupabaseConfig(fetchImpl);
  const rows = []; let from = 0;
  for (;;) {
    const res = await fetchImpl(cfg.url + '/rest/v1/tax_audit_datasets?select=id,tax_type,collected_amount,source_url,source_hash,metadata&metadata->>dataset_id=eq.' + DATASET_ID + '&order=fiscal_year.asc,period_start.asc', { headers: { apikey: cfg.key, Authorization: 'Bearer ' + token, Accept: 'application/json', Range: from + '-' + (from + PAGE_SIZE - 1) } });
    if (!res.ok) return { status: 'BLOCKED', reason: '後端讀取失敗 HTTP ' + res.status, rows: [] };
    const chunk = await res.json(); rows.push(...chunk); if (chunk.length < PAGE_SIZE) break; from += PAGE_SIZE;
  }
  if (!rows.length) return { status: 'BLOCKED', reason: '已登入，但此帳號不在 tax_audit_memberships（RLS 回傳 0 列）；需由開發者授權成員身分', rows: [] };
  return { status: 'CONFIRMED', source: 'Supabase public.tax_audit_datasets', rows: rows.map(normalizeRow) };
}
async function sha256Hex(buf) { const d = await crypto.subtle.digest('SHA-256', buf); return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join(''); }
export async function fetchRepoRows({ fetchImpl = fetch, base = '' } = {}) {
  const [pj, raw] = await Promise.all([fetchImpl(base + PARSED_PATH), fetchImpl(base + RAW_PATH)]);
  if (!pj.ok || !raw.ok) return { status: 'BLOCKED', reason: 'repo 官方原始檔讀取失敗', rows: [] };
  const doc = await pj.json(); const sha = await sha256Hex(await raw.arrayBuffer());
  if (sha !== doc.raw_sha256) return { status: 'BLOCKED', reason: '原始檔 SHA-256 與解析檔不符，停止分析', rows: [] };
  return { status: 'CONFIRMED', source: 'repo 官方原始檔（SHA-256 ' + sha + ' 已驗證，與後端同一檔）', doc, rows: doc.rows.map((r) => normalizeRow({ ...r, source_sha256: sha, source_file: 'i2401_11001_11512.csv' })) };
}
