/**
 * 天衡｜為 PDF 匯出準備稅收異常線索：讀 repo 官方原始檔（驗 SHA-256，與後端同一檔），跑與面板相同的確定性偵測，
 * 並嘗試讀查證資料檔（沒有就回 null，由報告顯示「查證資料尚未載入」）。零成本、不呼叫任何付費 API、不寫入。
 */
import { fetchRepoRows } from '../src/tax-monthly-client.mjs';
import { fetchFinerRepo } from '../src/tax-finer-client.mjs';
import { detectAnomalies, focusOnly } from '../src/tax-monthly-anomaly.mjs';
import { detectFiner, focusFiner, reconcileFiner, crossCheckI2401, DATASETS } from '../src/tax-finer-anomaly.mjs';
import { VERDICT_PATH } from '../src/tax-leads-report.mjs';
let cache = null;
let verdictP = null;
/** 查證資料檔（lead-verdicts.json）還沒產生時視為「尚未載入」，整個工作階段只問一次，不當成錯誤。 */
export function loadVerdictDoc(fetchImpl = fetch) {
  if (!verdictP) verdictP = readVerdictDoc(fetchImpl);
  return verdictP;
}
async function readVerdictDoc(fetchImpl) {
  try { const r = await fetchImpl(VERDICT_PATH, { cache: 'no-cache' }); if (!r.ok) return null; const j = await r.json(); return j && Array.isArray(j.verdicts) ? j : null; } catch (e) { return null; }
}
export async function loadTaxLeadSections(onProgress) {
  if (cache) return cache;
  const say = onProgress || (() => {});
  say('讀取 i2401 全國逐月資料…');
  const base = await fetchRepoRows();
  if (base.status !== 'CONFIRMED') throw new Error('i2401 官方原始檔無法驗證：' + base.reason);
  const sections = [{ ds: 'i2401', source: base.source, file: 'i2401_11001_11512.csv', sha: base.doc.raw_sha256, leads: focusOnly(detectAnomalies(base.rows)) }];
  sections[0].total = sections[0].leads.length;
  for (const ds of ['i2403', 'i2404']) {
    say('讀取 ' + ds + ' 細表並偵測…');
    const st = await fetchFinerRepo(ds);
    if (st.status !== 'CONFIRMED') throw new Error(ds + ' 官方原始檔無法驗證：' + st.reason);
    const leads = focusFiner(detectFiner(st.rows, ds));
    const recon = reconcileFiner(st.rows, ds);
    const cross = ds === 'i2403' ? crossCheckI2401(st.rows, base.rows) : null;
    sections.push({ ds, source: st.source, file: DATASETS[ds].raw.split('/').pop(), sha: DATASETS[ds].sha, leads, total: leads.length, recon, cross });
  }
  const verdictDoc = await loadVerdictDoc();
  cache = { sections, verdictDoc };
  return cache;
}
export async function taxLeadsHtml(onProgress) {
  const { buildTaxLeadsHtml } = await import('../src/tax-leads-report.mjs');
  const d = await loadTaxLeadSections(onProgress);
  d.verdictDoc = await loadVerdictDoc();
  return buildTaxLeadsHtml({ sections: d.sections, verdictDoc: d.verdictDoc, topN: 60 });
}
