/**
 * 天衡 12 推理引擎：逐引擎實測運算負載（瀏覽器與 Node 共用，不使用亂數、沒有固定分數）。
 *
 * 做法：engine12.mjs 的 engine12Features() 一次算出 12 個引擎的輸出，無法分開計時；
 * 這裡把「同一組公式」拆成 12 個獨立函式（IMPLS），讓每個引擎能單獨計時。
 * 拆開後的輸出必須與 engine12Features() 逐列、逐引擎完全相同（measureEngines 每次都會核對，
 * 不相同就不顯示負載、回報「未量測」），所以不會因為拆分而算出不同的結果。
 *
 * 負載百分比 ＝ 該引擎的實測耗時 ÷ 12 個引擎實測耗時總和 × 100。
 * 耗時由 performance.now() 量測：每個引擎在同一批已載入的按月資料列上完整跑過若干遍，
 * 取「每遍平均毫秒」（三個區塊取中位數；遍數由校準決定，讓計時區塊夠長、不被計時器解析度吃掉）。
 *
 * 這是天衡自訂的「相對運算占比」定義，不是 CPU 使用率，也不是準確度或風險分數。
 */
import { ENGINE12, engine12Features, totalYoyMap } from './engine12.mjs';
import { buildMonthlyRows } from '../../adaptive-weights/tasks/tianheng-monthly.mjs';

/** 負載分級門檻（單位：占 12 個引擎總耗時的百分比）。12 個引擎平均各占 8.33%。 */
export const LOAD_THRESHOLDS = Object.freeze({ yellow_from: 10, red_from: 20 });
export const LEVEL_LABEL = Object.freeze({ green: '低', yellow: '中', red: '高', none: '未量測' });

/** pct < 10 → green；10 ≤ pct < 20 → yellow；pct ≥ 20 → red；不是有限數字 → none。 */
export function loadLevel(pct) {
  if (typeof pct !== 'number' || !Number.isFinite(pct) || pct < 0) return 'none';
  if (pct >= LOAD_THRESHOLDS.red_from) return 'red';
  if (pct >= LOAD_THRESHOLDS.yellow_from) return 'yellow';
  return 'green';
}

export const LOAD_DEFINITION = '負載百分比＝該引擎的實測耗時 ÷ 12 個引擎實測耗時總和 × 100。耗時用 performance.now() 在已載入的按月資料列上實際執行量測（每個引擎完整跑過多遍，取每遍平均），不是預設分數、不是亂數，也不是 CPU 使用率。引擎沒量到時顯示「未量測」。';

// 與 engine12.mjs 相同的常數與小工具（拆分後由逐列核對保證輸出一致）。
const T = { crit: 50, high: 70, med: 85, over: 150, yoyMed: 20, yoyHigh: 35 };
const clip = (x, a = 2) => (Number.isFinite(x) ? Math.max(-a, Math.min(a, x)) : 0);
const achTier = (p) => (p == null ? 0 : p < T.crit ? 3 : p < T.high ? 2 : p < T.med ? 1 : p >= T.over ? 1 : 0);
const yoyTier = (y) => (y == null || !Number.isFinite(y) ? 0 : Math.abs(y) >= T.yoyHigh ? 2 : Math.abs(y) >= T.yoyMed ? 1 : 0);
const gA = (c, r, y) => c.annual.get(`${y}|${r.item}`);

/** 12 個獨立引擎。c＝{annual, totalYoy}；引擎 12 另吃引擎 1–11 的輸出。 */
export const IMPLS = Object.freeze([
  (r) => achTier(r.pace_achievement_pct),
  (r) => Math.abs(r.x[4]),
  (r) => clip(r.x[8] - r.x[2]),
  (r, c) => { const h = [1, 2, 3, 4, 5].map((k) => gA(c, r, r.year - k)?.achievement_pct).filter((v) => v != null); return h.length ? h.filter((v) => Math.abs(v - 100) > 10).length / h.length : 0; },
  (r) => r.x[1] * r.month / 12,
  (r, c) => { const tot = c.totalYoy.get(`${r.year}|${r.month}`); return tot == null ? 0 : clip(r.x[2] - tot); },
  (r) => (Math.abs(r.x[9]) > 0.2 ? 1 : 0),
  (r, c) => { const h = [1, 2, 3].map((k) => gA(c, r, r.year - k)?.achievement_pct).filter((v) => v != null); return clip(h.length ? h.reduce((s, v) => s + Math.abs(v - 100), 0) / h.length / 100 : 0); },
  (r) => (Math.sign(r.x[1]) === Math.sign(r.x[7]) && Math.abs(r.x[1]) > 0.05 && Math.abs(r.x[7]) > 0.05 ? 1 : 0),
  (r, c) => { const a1 = gA(c, r, r.year - 1)?.actual_thousand, a2 = gA(c, r, r.year - 2)?.actual_thousand; const yoyPrev = a1 != null && a2 > 0 ? 100 * (a1 / a2 - 1) : null; return achTier(gA(c, r, r.year - 1)?.achievement_pct) + yoyTier(100 * r.x[2]) + yoyTier(yoyPrev); },
  (r, c) => { const a1 = gA(c, r, r.year - 1)?.actual_thousand, a4 = gA(c, r, r.year - 4)?.actual_thousand; const g3 = a1 > 0 && a4 > 0 ? (a1 / a4) ** (1 / 3) - 1 : 0; return clip(r.x[8] - g3); },
  (r, c, e) => { const flags = [e[0] > 0, e[1] > 0.1, Math.abs(e[2]) > 0.1, e[3] >= 0.5, Math.abs(e[4]) > 0.05, Math.abs(e[5]) > 0.1, e[6] > 0, e[7] > 0.1, e[8] > 0, e[9] > 0, Math.abs(e[10]) > 0.1]; return flags.filter(Boolean).length / flags.length; }
]);

/** 由 16910（年度）與 i2401（按月）來源建立引擎輸入列；與頁面「月度資料」同一份資料。 */
export function engineInputFromSources(sources) {
  const ann = (sources || []).find((s) => s.parsed?.kind === 'mof-tax-budget-actual-16910');
  const mon = (sources || []).find((s) => s.parsed?.kind === 'mof-tax-monthly-i2401');
  if (!ann || !mon) return null;
  const rows = buildMonthlyRows(mon.parsed.columns, mon.parsed.months, ann.parsed.records || []).rows;
  const annual = new Map((ann.parsed.records || []).map((r) => [`${Number(r.fiscal_year)}|${r.item}`, r]));
  return { rows, annual, totalYoy: totalYoyMap(rows) };
}

const defaultNow = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : NaN);

/**
 * 在 rows 上實測 12 個引擎。回傳 { ok, reason?, n_rows, total_ms, engines:[{id,name,key,def,ms_per_pass,passes,load_pct,level}] }。
 * opts.now 只供測試注入假時鐘；正式使用一律是 performance.now()。
 */
export function measureEngines(input, opts = {}) {
  const now = opts.now || defaultNow;
  const minBlockMs = opts.minBlockMs ?? 20, maxPasses = opts.maxPasses ?? 20000;
  const fail = (reason) => ({ ok: false, reason, n_rows: input?.rows?.length || 0, total_ms: null, engines: ENGINE12.map((e) => ({ id: e.id, name: e.name, key: e.key, def: e.def, ms_per_pass: null, passes: 0, load_pct: null, level: 'none' })) });
  if (!input || !input.rows || !input.rows.length) return fail('沒有可供引擎執行的按月資料列。');
  if (!Number.isFinite(now())) return fail('此瀏覽器沒有 performance.now()，無法量測。');
  const { rows } = input; const c = { annual: input.annual, totalYoy: input.totalYoy };
  const outs = []; // outs[j][i]：引擎 j 在第 i 列的輸出
  const stats = [];
  for (let j = 0; j < 12; j++) {
    const f = IMPLS[j];
    // 引擎 12 的輸入（引擎 1–11 的輸出向量）先在計時外組好，計時只含共識計算本身。
    const vecs = j === 11 ? rows.map((_, i) => outs.map((o) => o[i])) : null;
    const pass = j < 11 ? () => { const o = new Array(rows.length); for (let i = 0; i < rows.length; i++) o[i] = f(rows[i], c); return o; }
      : () => { const o = new Array(rows.length); for (let i = 0; i < rows.length; i++) o[i] = f(rows[i], c, vecs[i]); return o; };
    outs[j] = pass(); for (let w = 0; w < 4; w++) pass(); // 暖機＋取得輸出（不計時）
    // 校準：逐步加大遍數，直到整個計時區塊 ≥ minBlockMs（計時器解析度再粗，誤差也只占區塊的一小部分）；
    // 之後同樣遍數再量兩個區塊，三個區塊取中位數，「耗時 ÷ 遍數」就是該引擎的每遍毫秒。
    if (opts.onEngine) opts.onEngine(j);
    let n = 1, el = 0;
    for (;;) {
      const b0 = now(); for (let p = 0; p < n; p++) pass(); el = now() - b0;
      if (el >= minBlockMs || n >= maxPasses) break;
      if (!(el > 0) && n >= 2000) return fail('計時器解析度太粗（跑了 2000 遍仍量到 0 毫秒），無法量測各引擎耗時。');
      n = Math.min(maxPasses, el > 0 ? Math.max(n + 1, Math.ceil(n * minBlockMs * 1.2 / el)) : n * 10);
    }
    // 再量兩個同樣遍數的區塊，三個區塊取中位數（降低垃圾回收等偶發抖動）。
    const blocks = [el];
    for (let k = 0; k < 2; k++) { const b0 = now(); for (let p = 0; p < n; p++) pass(); blocks.push(now() - b0); }
    blocks.sort((x, y) => x - y);
    stats.push({ passes: n, ms_per_pass: blocks[1] / n });
  }
  // 核對：拆分後的 12 個引擎必須與 engine12Features() 完全一致。
  for (let i = 0; i < rows.length; i++) {
    const ref = engine12Features(rows[i], input.annual, input.totalYoy);
    for (let j = 0; j < 12; j++) if (!Object.is(ref[j], outs[j][i]) && !(ref[j] === outs[j][i])) return fail(`引擎 ${j + 1} 與 engine12Features 輸出不一致（第 ${i} 列），不顯示負載。`);
  }
  const total = stats.reduce((s, x) => s + x.ms_per_pass, 0);
  if (!(total > 0) || stats.some((x) => !Number.isFinite(x.ms_per_pass) || x.ms_per_pass < 0)) return fail('計時器沒有回傳可用的耗時（總耗時為 0），無法計算占比。');
  const engines = ENGINE12.map((e, j) => { const pct = 100 * stats[j].ms_per_pass / total; return { id: e.id, name: e.name, key: e.key, def: e.def, ms_per_pass: stats[j].ms_per_pass, passes: stats[j].passes, load_pct: pct, level: loadLevel(pct) }; });
  return { ok: true, n_rows: rows.length, total_ms: total, engines };
}
