/** 天衡｜官方佐證讀取：優先以使用者登入身分讀後端（RLS 審計成員），否則讀 repo evidence.json。不使用 service_role、不寫入。 */
import { loadSupabaseConfig } from './db-client.mjs';
import { userToken } from './tax-monthly-client.mjs';
export const EVIDENCE_PATH = './data/national-audit/tax-evidence-110-115/evidence.json';
export const EVIDENCE_DATASETS = { news: 'MOF-NEWS-TAX-MONTHLY-110-115', twse: 'TWSE-FMTQIK-MONTHLY-TURNOVER', nta: 'NTA-NEWS-TAX-110-115' };
export async function fetchEvidenceBackend({ fetchImpl = fetch, token = userToken(), cfg } = {}) {
  if (!token) return { status: 'BLOCKED', reason: '尚未登入 AIVAULT' };
  cfg = cfg || await loadSupabaseConfig(fetchImpl);
  const out = { news: [], twse: [], nta: [] };
  for (const [k, id] of Object.entries(EVIDENCE_DATASETS)) {
    for (let from = 0; ; from += 1000) {
      const r = await fetchImpl(cfg.url + '/rest/v1/tax_audit_datasets?select=id,source_url,source_hash,data_quality,metadata&metadata->>dataset_id=eq.' + id + '&order=id', { headers: { apikey: cfg.key, Authorization: 'Bearer ' + token, Accept: 'application/json', Range: from + '-' + (from + 999) } });
      if (!r.ok) return { status: 'BLOCKED', reason: '後端佐證讀取失敗 HTTP ' + r.status };
      const chunk = await r.json();
      for (const x of chunk) out[k].push(Object.assign({}, x.metadata, { id: x.id, url: x.source_url, sha256: x.source_hash, verified: x.data_quality === 'validated' }));
      if (chunk.length < 1000) break;
    }
  }
  if (!out.news.length) return { status: 'BLOCKED', reason: '已登入但讀到 0 筆佐證（RLS：不是審計成員）' };
  return { status: 'CONFIRMED', source: 'Supabase tax_audit_datasets（佐證已與原始檔核對）', ...out };
}
export async function fetchEvidenceRepo({ fetchImpl = fetch, base = '' } = {}) {
  const r = await fetchImpl(base + EVIDENCE_PATH); if (!r.ok) return { status: 'BLOCKED', reason: 'repo 佐證檔讀取失敗 HTTP ' + r.status, news: [], twse: [] };
  const d = await r.json(); return { status: 'CONFIRMED', source: 'repo evidence.json（原始 PDF／JSON 與 SHA-256 一併存於 repo）', news: d.news, twse: d.twse, files: d.files };
}
export async function fetchEvidence(opt = {}) {
  let b; try { b = await fetchEvidenceBackend(opt); } catch (e) { b = { status: 'BLOCKED', reason: String(e.message || e) }; }
  if (b.status === 'CONFIRMED') return b;
  const r = await fetchEvidenceRepo(opt); r.backend = b; return r;
}
