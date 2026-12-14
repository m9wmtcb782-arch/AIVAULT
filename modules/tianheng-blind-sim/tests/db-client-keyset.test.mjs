import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchRowsForYears, restGetKeyset, PAGE_SIZE } from '../src/db-client.mjs';

const cfg = { url: 'https://example.supabase.test', key: 'test-key' };

// 模擬 PostgREST：依 fiscal_year=eq.、id=gt.、limit 回傳（資料為測試夾具，只驗證分頁邏輯）。
function fakeDb(rowsByYear, opts = {}) {
  const calls = [];
  let failures = opts.failFirst || 0;
  const f = async (u, init) => {
    const url = new URL(String(u));
    calls.push(String(u));
    assert.equal(init.headers.Range, undefined, '不可再用 Range／offset 分頁');
    assert.equal(init.headers.Prefer, undefined, '不可再要求 count=exact');
    if (failures > 0) { failures--; return { ok: false, status: 500, text: async () => 'statement timeout', json: async () => ({}) }; }
    const y = url.searchParams.get('fiscal_year').replace('eq.', '');
    const gt = Number(url.searchParams.get('id').replace('gt.', ''));
    const lim = Number(url.searchParams.get('limit'));
    const rows = (rowsByYear[y] || []).filter((r) => r.id > gt).slice(0, lim);
    return { ok: true, status: 200, json: async () => rows, text: async () => '' };
  };
  return { f, calls };
}
const mk = (y, start, n) => Array.from({ length: n }, (_, i) => ({ id: start + i, fiscal_year: y }));

test('keyset 分頁：2350 列分 3 頁讀完、不重複、id 遞增', async () => {
  const db = fakeDb({ '114': mk('114', 100, 2350) });
  const seen = [];
  const rows = await fetchRowsForYears(cfg, ['114'], db.f, { onProgress: (p) => seen.push(p.totalRows) });
  assert.equal(rows.length, 2350);
  assert.equal(new Set(rows.map((r) => r.id)).size, 2350);
  assert.equal(db.calls.length, 3);
  assert.deepEqual(seen, [1000, 2000, 2350]);
});

test('多個年度逐年讀取並依 id 合併排序', async () => {
  const db = fakeDb({ '113': mk('113', 500, 10), '114': mk('114', 100, 10) });
  const rows = await fetchRowsForYears(cfg, ['113', '114'], db.f);
  assert.equal(rows.length, 20);
  assert.ok(rows.every((r, i) => i === 0 || rows[i - 1].id < r.id));
});

test('剛好整頁的邊界：1000 列會再多問一頁確認結束', async () => {
  const db = fakeDb({ '114': mk('114', 1, PAGE_SIZE) });
  const rows = await fetchRowsForYears(cfg, ['114'], db.f);
  assert.equal(rows.length, PAGE_SIZE);
  assert.equal(db.calls.length, 2);
});

test('500（statement timeout）會重試，之後成功', async () => {
  const db = fakeDb({ '114': mk('114', 1, 5) }, { failFirst: 2 });
  const rows = await fetchRowsForYears(cfg, ['114'], db.f);
  assert.equal(rows.length, 5);
  assert.equal(db.calls.length, 3);
});

test('持續 500 時丟出清楚錯誤，不會無限等待', async () => {
  const db = fakeDb({ '114': mk('114', 1, 5) }, { failFirst: 99 });
  await assert.rejects(() => fetchRowsForYears(cfg, ['114'], db.f), /資料庫讀取失敗 HTTP 500/);
  assert.equal(db.calls.length, 3);
});

test('4xx 不重試，直接回報', async () => {
  let n = 0;
  const f = async () => { n++; return { ok: false, status: 401, text: async () => 'jwt', json: async () => ({}) }; };
  await assert.rejects(() => restGetKeyset(cfg, '/rest/v1/x?select=*', f), /HTTP 401/);
  assert.equal(n, 1);
});

test('請求卡住（永不回應）時會被 abort 並顯示逾時', { timeout: 120000 }, async () => {
  const f = (u, init) => new Promise((_, rej) => { init.signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; rej(e); }); });
  const mod = await import('../src/db-client.mjs');
  const orig = globalThis.setTimeout;
  // 把 20 秒逾時縮成 10ms 以便測試，只影響此測試內的 setTimeout。
  globalThis.setTimeout = (fn, ms, ...a) => orig(fn, ms >= 20000 ? 10 : Math.min(ms, 5), ...a);
  try {
    await assert.rejects(() => mod.restGetKeyset(cfg, '/rest/v1/x?select=*', f), /逾時/);
  } finally { globalThis.setTimeout = orig; }
});
