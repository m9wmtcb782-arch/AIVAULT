import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { fetchFinerBackend } from '../src/tax-finer-client.mjs';
import { parseFinerCsv, DATASETS } from '../src/tax-finer-anomaly.mjs';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
test('後端讀取路徑（以假的 fetch 回放官方資料，不連網）：分頁、計數、RLS 0 列被擋', async () => {
  const p = parseFinerCsv(readFileSync(join(ROOT, DATASETS.i2403.raw.replace('./', '')), 'utf8'), 'i2403');
  const num = p.rows.filter((r) => r.v !== null).map((r, i) => ({ id: 'id' + i, tax_type: r.item, agency: r.col, collected_amount: String(r.v), roc: String(r.y), mon: String(r.m), loc: '第' + r.line + '列第' + r.ci + '欄' }));
  const mk = (rowsAll, dash) => async (url, init = {}) => {
    const hdr = (k) => (init.headers || {})[k];
    assert.ok(/Bearer tok/.test(hdr('Authorization')), '必須帶使用者 JWT'); assert.ok(!/service_role/.test(JSON.stringify(init.headers)));
    if (init.method === 'HEAD') return { ok: true, headers: { get: () => '0-0/' + (url.includes('collected_amount=is.null') ? dash : rowsAll.length) } };
    const m = /^(\d+)-(\d+)$/.exec(hdr('Range')); return { ok: true, json: async () => rowsAll.slice(+m[1], +m[2] + 1) };
  };
  const ok = await fetchFinerBackend('i2403', { fetchImpl: mk(num, 109579), token: 'tok', cfg: { url: 'https://x.invalid', key: 'k' } });
  assert.equal(ok.status, 'CONFIRMED'); assert.equal(ok.rows.length, DATASETS.i2403.numeric); assert.equal(ok.backend_counts.no_value_dash, 109579);
  const blocked = await fetchFinerBackend('i2403', { fetchImpl: mk([], 0), token: 'tok', cfg: { url: 'https://x.invalid', key: 'k' } });
  assert.equal(blocked.status, 'BLOCKED');
  assert.equal((await fetchFinerBackend('i2403', { token: null })).status, 'BLOCKED');
});
