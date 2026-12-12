import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMofTaxBudgetCsv } from '../src/parse.mjs';
import { monthlySourceFromRowsFile } from '../src/monthly-rank.mjs';
import { ENGINE12, engine12Features } from '../src/engine12.mjs';
import { LOAD_THRESHOLDS, loadLevel, measureEngines, engineInputFromSources, IMPLS } from '../src/engine12-timed.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const html = readFileSync(resolve(ROOT, 'ai-tax-jarvis-command.html'), 'utf8');
const rd = (p) => readFileSync(resolve(ROOT, p), 'utf8');

function realInput() {
  const man = JSON.parse(rd('data/national-audit/manifest.json'));
  const a = man.datasets.find((d) => d.id === 'MOF-TAX-BUDGET-ACTUAL-16910'), m = man.datasets.find((d) => d.id === 'MOF-TAX-MONTHLY-I2401');
  const ann = parseMofTaxBudgetCsv(rd('data/national-audit/raw/' + a.original_filename), { retrieved_at: a.downloaded_at });
  const rowsDoc = JSON.parse(rd('data/national-audit/' + m.parsed_rows_file));
  return engineInputFromSources([{ source: { source_id: a.id }, parsed: ann }, monthlySourceFromRowsFile(rowsDoc)]);
}

test('engine12.mjs 與 Draft PR #119（b31429a）逐位元組相同（git blob 5e0e24ab…）', () => {
  const buf = readFileSync(resolve(ROOT, 'modules/tianheng-blind-sim/src/engine12.mjs'));
  const blob = createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${buf.length}\0`), buf])).digest('hex');
  assert.equal(blob, '5e0e24abb4dccc1538d3a68f644e8b8b0a70f053');
});

test('頁面 ENGINES 與 ENGINE12 的 id、名稱一致，且不再有任何分數／等級欄位', () => {
  const m = html.match(/const ENGINES = \[([\s\S]*?)\];/); assert.ok(m, '找不到 ENGINES');
  const page = [...m[1].matchAll(/\{id:(\d+),name:"([^"]+)"\}/g)].map((x) => [Number(x[1]), x[2]]);
  assert.deepEqual(page.slice(0, 12), ENGINE12.map((e) => [e.id, e.name]));
  assert.deepEqual(page[12], [13, '股市判斷分析推理']); // 第 13 個為獨立偵測器（見 engine13.test.mjs）
  assert.equal(page.length, 13);
  assert.doesNotMatch(m[1], /score|level/);
  // 舊的寫死分數與假時間軸都不能再出現
  for (const bad of ['score:88', 'score:92', 'score:76', 'simulateTimeline', 'seededRand', 'EVENT_TYPES', 'generateDetail', 'showTrend', 'trendCanvas', 'orb-ring', 'class="orb']) assert.equal(html.includes(bad), false, bad);
});

test('光圈：12 個、顏色門檻 <10 綠、10–<20 黃、≥20 紅、其餘未量測；圖例與程式常數一致', () => {
  assert.deepEqual({ ...LOAD_THRESHOLDS }, { yellow_from: 10, red_from: 20 });
  const cases = [[0, 'green'], [0.4, 'green'], [9.999, 'green'], [10, 'yellow'], [15, 'yellow'], [19.999, 'yellow'], [20, 'red'], [36.7, 'red'], [100, 'red'], [null, 'none'], [undefined, 'none'], [NaN, 'none'], [Infinity, 'none'], [-1, 'none'], ['12', 'none']];
  for (const [v, want] of cases) assert.equal(loadLevel(v), want, String(v));
  const lg = html.slice(html.indexOf('id="siafic-engine-legend"'), html.indexOf('id="siafic-engine-detail"'));
  assert.match(lg, new RegExp(`綠＝低（低於 ${LOAD_THRESHOLDS.yellow_from}%）`));
  assert.match(lg, new RegExp(`黃＝中（${LOAD_THRESHOLDS.yellow_from}% 以上、未滿 ${LOAD_THRESHOLDS.red_from}%）`));
  assert.match(lg, new RegExp(`紅＝高（${LOAD_THRESHOLDS.red_from}% 以上）`));
  assert.match(lg, /灰＝未量測/);
  const def = html.slice(html.indexOf('id="siafic-engine-def"'), html.indexOf('id="siafic-engine-defs"'));
  for (const w of ['實測耗時', '總和', 'performance.now()', '未量測']) assert.ok(def.includes(w), w);
});

test('引擎路徑沒有 Math.random（engine12、engine12-timed、整個頁面）', () => {
  assert.equal(/Math\.random/.test(rd('modules/tianheng-blind-sim/src/engine12.mjs')), false);
  assert.equal(/Math\.random/.test(rd('modules/tianheng-blind-sim/src/engine12-timed.mjs')), false);
  assert.equal(/Math\.random/.test(html), false);
  const js = html.slice(html.indexOf('<script id="engine-rings-js">'), html.indexOf('</script>', html.indexOf('<script id="engine-rings-js">')));
  assert.equal(/random|setInterval|requestAnimationFrame|@keyframes|animation/.test(js), false, '光圈程式不得有亂數或動畫');
  assert.equal(/@keyframes|animation:/.test(html.slice(html.indexOf('<style id="engine-rings-css">'), html.indexOf('</style>', html.indexOf('<style id="engine-rings-css">')))), false);
});

test('實測：真實資料上 12 引擎輸出與 engine12Features 逐列相同，負載＝耗時占比，總和 100，顏色依門檻', () => {
  const input = realInput();
  assert.ok(input.rows.length > 500, `資料列 ${input.rows.length}`);
  const r = measureEngines(input);
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.engines.length, 12);
  assert.deepEqual(r.engines.map((e) => [e.id, e.name]), ENGINE12.map((e) => [e.id, e.name]));
  const sumMs = r.engines.reduce((s, e) => s + e.ms_per_pass, 0);
  assert.ok(Math.abs(sumMs - r.total_ms) < 1e-9);
  let sumPct = 0;
  for (const e of r.engines) {
    assert.ok(e.ms_per_pass > 0 && Number.isFinite(e.ms_per_pass) && e.passes >= 1, e.name);
    assert.ok(Math.abs(e.load_pct - 100 * e.ms_per_pass / r.total_ms) < 1e-9, e.name);
    assert.equal(e.level, loadLevel(e.load_pct), e.name);
    sumPct += e.load_pct;
  }
  assert.ok(Math.abs(sumPct - 100) < 1e-9);
  // 拆分後的函式與 engine12Features 直接比對（抽樣），不只信 measureEngines 內建核對
  const c = { annual: input.annual, totalYoy: input.totalYoy };
  for (let i = 0; i < input.rows.length; i += 37) {
    const ref = engine12Features(input.rows[i], input.annual, input.totalYoy);
    const got = IMPLS.slice(0, 11).map((f) => f(input.rows[i], c)); got.push(IMPLS[11](input.rows[i], c, got));
    assert.deepEqual(got, ref);
  }
});

test('數值來自量測：假時鐘決定耗時，負載就依耗時算出；時鐘壞掉就「未量測」，不給預設值', () => {
  const input = realInput();
  // 假時鐘：每次呼叫前進 STEP[目前引擎] 毫秒 → 每個計時區塊耗時 = STEP[j]（遍數 1）→ 每遍 = STEP[j]
  const STEP = [100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 300, 1000];
  let t = 0, cur = 0;
  const fake = measureEngines(input, { now: () => (t += STEP[cur]), onEngine: (j) => { cur = j; }, minBlockMs: 20 });
  assert.equal(fake.ok, true);
  const total = STEP.reduce((s, v) => s + v, 0);
  fake.engines.forEach((e, j) => { assert.equal(e.ms_per_pass, STEP[j]); assert.ok(Math.abs(e.load_pct - 100 * STEP[j] / total) < 1e-9); });
  assert.deepEqual(fake.engines.map((e) => e.level), fake.engines.map((e, j) => loadLevel(100 * STEP[j] / total)));
  assert.deepEqual([...new Set(fake.engines.map((e) => e.level))].sort(), ['green', 'red', 'yellow']);
  // 時鐘不動 → 總耗時 0 → 未量測
  const flat = measureEngines(input, { now: () => 5 });
  assert.equal(flat.ok, false); assert.ok(flat.engines.every((e) => e.level === 'none' && e.load_pct === null && e.ms_per_pass === null));
  // 沒有 performance.now
  const nan = measureEngines(input, { now: () => NaN });
  assert.equal(nan.ok, false); assert.ok(nan.engines.every((e) => e.level === 'none'));
  // 沒有資料列
  for (const bad of [null, { rows: [], annual: new Map(), totalYoy: new Map() }]) { const x = measureEngines(bad); assert.equal(x.ok, false); assert.equal(x.engines.length, 12); assert.ok(x.engines.every((e) => e.level === 'none' && e.load_pct === null)); }
  assert.equal(engineInputFromSources([]), null);
});

test('頁面接線：只在「執行模擬」完成後量測；開始時清掉舊值；每次執行都通知（四種模式共用同一路徑）', () => {
  assert.match(html, /window\.dispatchEvent\(new CustomEvent\('thbs-sim-start'\)\);\s*\n\s*if \(!importedBundles\.length/);
  assert.match(html, /window\.dispatchEvent\(new CustomEvent\('thbs-sim-run', \{ detail: \{ mode:/);
  const js = html.slice(html.indexOf('<script id="engine-rings-js">'), html.indexOf('</script>', html.indexOf('<script id="engine-rings-js">')));
  assert.match(js, /engine12-timed\.mjs/); assert.match(js, /measureEngines/); assert.match(js, /thbs-sim-run/); assert.match(js, /thbs-sim-start/);
  assert.equal(/load_pct\s*[:=]\s*\d/.test(js), false, '光圈程式不得寫死百分比');
});

test('WebKit 實機：12 光圈、執行前未量測、四種模式各跑一次都更新、值＝量測值、桌機 1366 每列 4–6 個、手機 390 每列 2–3 個、不重疊、不橫向捲動、無空白帶', (t) => {
  try { execFileSync('python3', ['-c', 'import playwright']); } catch { t.skip('沒有 Python Playwright'); return; }
  const out = JSON.parse(execFileSync('python3', ['-B', resolve(ROOT, 'modules/tianheng-blind-sim/tests/engine_rings_check.py'), ROOT], { timeout: 280000, maxBuffer: 64 * 1024 * 1024 }).toString().trim().split('\n').pop());
  const th = (p) => (p < 10 ? 'green' : p < 20 ? 'yellow' : 'red');
  for (const [k, perRow] of [['desktop', [4, 6]], ['mobile', [2, 3]]]) {
    const r = out[k];
    assert.deepEqual(r.errors, [], `${k} 頁面錯誤`);
    assert.equal(r.before.length, 12);
    assert.deepEqual(r.before.map((x) => x.id), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    assert.ok(r.before.every((x) => x.level === 'none' && x.load === null && x.text === '未量測'), `${k} 執行前必須全是未量測`);
    assert.equal(r.before_sandbox.length, 12); assert.ok(r.before_sandbox.every((x) => x === 'none|未量測'));
    assert.equal(r.before_global, null);
    assert.match(r.legend, /綠＝低（低於 10%）/); assert.match(r.legend, /黃＝中（10% 以上、未滿 20%）/); assert.match(r.legend, /紅＝高（20% 以上）/); assert.match(r.legend, /灰＝未量測/);
    assert.match(r.definition, /實測耗時 ÷ 12 個引擎實測耗時總和 × 100/);
    assert.deepEqual(r.runs.map((x) => x.mode), ['fixed', 'mutable', 'on_demand', 'recall_priority']);
    for (const run of r.runs) {
      const g = run.global; assert.equal(g.measured, true); assert.equal(g.mode, run.mode); assert.equal(g.engines.length, 12);
      assert.ok(Math.abs(g.engines.reduce((s, e) => s + e.load_pct, 0) - 100) < 1e-6);
      run.rings.forEach((ring, i) => {
        const e = g.engines[i];
        assert.equal(ring.id, e.id); assert.equal(ring.load, e.load_pct, `${run.mode} ${e.name}：光圈值必須等於量測值`);
        assert.equal(ring.level, th(e.load_pct)); assert.equal(ring.level, e.level); assert.equal(ring.text, e.load_pct.toFixed(1) + '%');
      });
      assert.deepEqual(run.sandbox, g.engines.map((e) => `${e.level}|${e.load_pct}`), '沙盒區的光圈與儀表板一致');
      assert.ok(run.status.includes({ fixed: '固定', mutable: '變動', on_demand: '應需求變動', recall_priority: '抓出問題優先' }[run.mode]));
      assert.ok(run.layout.perRow.every((n) => n >= perRow[0] && n <= perRow[1]), `${k} 每列 ${run.layout.perRow}`);
    }
    for (const L of [r.before_layout, ...r.runs.map((x) => x.layout)]) {
      assert.equal(L.count, 12); assert.equal(L.overlap, 0); assert.equal(L.outside, 0); assert.equal(L.beyondRight, 0);
      assert.ok(L.scrollW <= L.W && L.bodyScrollW <= L.W, `${k} 橫向捲動 ${L.scrollW}>${L.W}`);
      assert.ok(L.maxGap <= 24 && L.gridToLegend <= 24, `${k} 空白帶 ${L.maxGap}/${L.gridToLegend}`);
    }
    assert.equal(r.dock_overlap, 0, '捲到底時暗星浮動窗不蓋住光圈與說明');
    assert.deepEqual(r.no_import_run, Array(12).fill('none'), '沒匯入就執行：回到未量測');
    assert.deepEqual(r.blocked_writes, [], '不得有任何資料庫寫入請求');
  }
});
