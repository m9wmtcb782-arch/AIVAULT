/** 公司層級稅務資料讀取：優先用使用者登入身分讀後端（RLS：tax_audit_memberships 成員），否則讀 repo 快照並驗 SHA-256。不用 service_role、不寫入。 */
import { loadSupabaseConfig } from './db-client.mjs';
import { userToken } from './tax-monthly-client.mjs';
import { MANIFEST } from './company-tax-manifest.mjs';
const BASE = './data/national-audit/company-tax-110-115/';
const hex = async (buf) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map((b) => b.toString(16).padStart(2, '0')).join('');
export async function fetchCompanyRepo({ fetchImpl = fetch, base = '' } = {}) {
  const res = await fetchImpl(base + BASE + 'company-financials.json');
  if (!res.ok) return { status: 'BLOCKED', reason: 'repo 快照讀取失敗 HTTP ' + res.status, rows: [] };
  const buf = await res.arrayBuffer(); const sha = await hex(buf);
  if (sha !== MANIFEST.snapshot_sha256) return { status: 'BLOCKED', reason: '快照 SHA-256 不符，停止分析（' + sha + '）', rows: [] };
  const j = JSON.parse(new TextDecoder('utf-8').decode(buf));
  const rows = j.rows.map((a) => Object.fromEntries(j.cols.map((c, i) => [c, a[i]])));
  if (rows.length !== MANIFEST.snapshot_rows) return { status: 'BLOCKED', reason: '快照筆數不符', rows: [] };
  const top = await (await fetchImpl(base + BASE + 'flags-top.json')).json();
  return { status: 'CONFIRMED', source: 'repo 快照（SHA-256 ' + sha.slice(0, 12) + '… 已驗證）', rows, top: top.top };
}
export async function fetchCompanyBackend({ fetchImpl = fetch, token = userToken(), cfg } = {}) {
  if (!token) return { status: 'BLOCKED', reason: '尚未登入 AIVAULT', top: [] };
  cfg = cfg || await loadSupabaseConfig(fetchImpl);
  const H = (extra = {}) => ({ apikey: cfg.key, Authorization: 'Bearer ' + token, Accept: 'application/json', ...extra });
  const q = (ds) => cfg.url + '/rest/v1/tax_audit_datasets?metadata->>dataset_id=eq.' + ds;
  const c = await fetchImpl(q(MANIFEST.dataset_rows) + '&select=id', { method: 'HEAD', headers: H({ Prefer: 'count=exact', Range: '0-0' }) });
  const m = c.ok ? /\/(\d+)$/.exec(c.headers.get('content-range') || '') : null; const count = m ? Number(m[1]) : null;
  if (count === null) return { status: 'BLOCKED', reason: '後端讀取失敗（可能不在 tax_audit_memberships）', top: [] };
  if (count === 0) return { status: 'BLOCKED', reason: '已登入但讀到 0 列（RLS：不是審計成員）', top: [] };
  const r = await fetchImpl(q(MANIFEST.dataset_flags) + '&select=metadata&order=metadata->rank', { headers: H() });
  if (!r.ok) return { status: 'BLOCKED', reason: '旗標讀取失敗 HTTP ' + r.status, top: [] };
  const top = (await r.json()).map((x) => x.metadata);
  return { status: count === MANIFEST.snapshot_rows ? 'CONFIRMED' : 'BLOCKED', reason: count === MANIFEST.snapshot_rows ? '' : '後端筆數 ' + count + ' ≠ 快照 ' + MANIFEST.snapshot_rows, count, top, source: 'Supabase public.tax_audit_datasets（使用者登入身分）' };
}
