import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchRowsForYears, fetchDatasetsForYears, SIM_EXCLUDED_DATASET_PREFIXES } from '../src/db-client.mjs';

const cfg = { url: 'https://example.supabase.test', key: 'test-key' };
function recorder() { const urls = []; const f = async (u) => { urls.push(String(u)); return { ok: true, status: 200, json: async () => [], headers: new Map() }; }; return { urls, f }; }

test('模擬預設匯入排除 ODAP 明細與最終審定數額表參考資料集（資料列與資料集查詢都排除）', async () => {
  const a = recorder(); await fetchRowsForYears(cfg, ['110', '114'], a.f);
  const b = recorder(); await fetchDatasetsForYears(cfg, ['110', '114'], b.f);
  assert.ok(a.urls.length >= 1 && b.urls.length >= 1);
  for (const u of a.urls) { assert.match(decodeURIComponent(u), /and=\(dataset_id\.not\.like\.ODAP-\*,dataset_id\.not\.like\.NAO-FINAL-AMOUNT-\*\)/); assert.match(u, /fiscal_year=eq\.(110|114)&/); assert.match(u, /order=id\.asc&limit=1000/); assert.doesNotMatch(u, /offset=/); }
  for (const u of b.urls) assert.match(decodeURIComponent(u), /and=\(id\.not\.like\.ODAP-\*,id\.not\.like\.NAO-FINAL-AMOUNT-\*\)/);
  assert.deepEqual(SIM_EXCLUDED_DATASET_PREFIXES, ['ODAP-', 'NAO-FINAL-AMOUNT-']);
});
