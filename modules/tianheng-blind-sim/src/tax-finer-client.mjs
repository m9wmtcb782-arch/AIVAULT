/** 細表（i2403／i2404）讀取：優先用使用者登入身分讀後端 tax_audit_datasets（RLS：chief_auditor 等成員），否則用 repo 官方原檔（驗 SHA-256）。不使用 service_role、不寫入。 */
import { loadSupabaseConfig } from './db-client.mjs';
import { userToken } from './tax-monthly-client.mjs';
import { DATASETS, parseFinerCsv } from './tax-finer-anomaly.mjs';
const hex = async (buf) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map((b) => b.toString(16).padStart(2, '0')).join('');
export async function fetchFinerRepo(dataset, { fetchImpl = fetch, base = '' } = {}) {
  const d = DATASETS[dataset]; const res = await fetchImpl(base + d.raw);
  if (!res.ok) return { status: 'BLOCKED', reason: 'repo 官方原檔讀取失敗 HTTP ' + res.status, rows: [] };
  const buf = await res.arrayBuffer(); const sha = await hex(buf);
  if (sha !== d.sha) return { status: 'BLOCKED', reason: '原始檔 SHA-256 不符，停止分析（' + sha + '）', rows: [] };
  const p = parseFinerCsv(new TextDecoder('utf-8').decode(buf), dataset);
  return { status: 'CONFIRMED', source: 'repo 官方原始檔（SHA-256 ' + sha + ' 已驗證）', rows: p.rows };
}
export async function fetchFinerBackend(dataset, { fetchImpl = fetch, token = userToken(), cfg, pageSize = 1000, parallel = 6 } = {}) {
  if (!token) return { status: 'BLOCKED', reason: '尚未登入 AIVAULT', rows: [] };
  const d = DATASETS[dataset]; cfg = cfg || await loadSupabaseConfig(fetchImpl);
  const H = (extra = {}) => ({ apikey: cfg.key, Authorization: 'Bearer ' + token, Accept: 'application/json', ...extra });
  const q = '/rest/v1/tax_audit_datasets?metadata->>dataset_id=eq.' + d.id;
  const count = async (extra) => { const r = await fetchImpl(cfg.url + q + extra + '&select=id', { method: 'HEAD', headers: H({ Prefer: 'count=exact', Range: '0-0' }) }); if (!r.ok) return null; const m = /\/(\d+)$/.exec(r.headers.get('content-range') || ''); return m ? Number(m[1]) : null; };
  const numeric = await count('&collected_amount=not.is.null'); const dash = await count('&collected_amount=is.null');
  if (numeric === null) return { status: 'BLOCKED', reason: '後端讀取失敗（可能不在 tax_audit_memberships）', rows: [] };
  if (numeric === 0) return { status: 'BLOCKED', reason: '已登入但讀到 0 列（RLS：不是審計成員）', rows: [] };
  const sel = '&select=id,tax_type,agency,collected_amount,roc:metadata->>roc_year,mon:metadata->>month,loc:metadata->>traceable_location&collected_amount=not.is.null&order=id';
  const pages = Math.ceil(numeric / pageSize); const rows = [];
  for (let i = 0; i < pages; i += parallel) {
    const part = await Promise.all(Array.from({ length: Math.min(parallel, pages - i) }, async (_, j) => { const from = (i + j) * pageSize; const r = await fetchImpl(cfg.url + q + sel, { headers: H({ Range: from + '-' + (from + pageSize - 1) }) }); if (!r.ok) throw new Error('後端分頁讀取失敗 HTTP ' + r.status); return r.json(); }));
    for (const p of part) for (const x of p) { const m = /第(\d+)列第(\d+)欄/.exec(x.loc || ''); rows.push({ ds: dataset, id: x.id, y: +x.roc, m: +x.mon, item: x.tax_type, col: x.agency, v: Number(x.collected_amount), line: m ? +m[1] : null, ci: m ? +m[2] : null, original: String(Number(x.collected_amount)) }); }
  }
  if (rows.length !== numeric) return { status: 'BLOCKED', reason: '分頁筆數 ' + rows.length + ' ≠ 後端計數 ' + numeric, rows: [] };
  return { status: 'CONFIRMED', source: 'Supabase public.tax_audit_datasets（使用者登入身分）', rows, backend_counts: { numeric, no_value_dash: dash, expected_numeric: d.numeric, expected_dash: d.dash } };
}
