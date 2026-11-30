/**
 * 天衡：按月「年中預警」資料集（全部來自真實官方檔）。
 *  - 月資料：財政部統計資料庫 i2401「整體實徵淨額－按稅目別分（會計年度別）」按月，民國 90 年 1 月起。
 *  - 年預算與標籤：財政部 16910「全國賦稅收入實徵淨額與預算數之比較」。
 *
 * 官方沒有結構化的「按月預算（分配預算數）」：統計資料庫的預算表 i2451 只有年度；
 * 月報 PDF 有「累計分配預算數比率」，但 115 年起因預算追加已省略。
 * 所以標籤用「該稅目當年全年實徵 vs 全年預算」（16910 真實值），在每年第 m 月（m=1..11）做預測，
 * 特徵只用當年 1..m 月與以前的資料。12 月不做（累計＝全年實徵，標籤已知）。
 */
import { ruleLabel, strictLabel, TAX_RULE } from './tianheng-tax.mjs';

const num = (v) => { const s = String(v ?? '').trim(); if (!s || s === '－' || s === '-' || s === '…') return null; const n = Number(s.replace(/,/g, '')); return Number.isFinite(n) ? n : null; };
function splitCsvLine(line) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) { const c = line[i]; if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; } else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c; }
  out.push(cur); return out;
}

/** 解析 i2401 月資料 CSV：回傳 { columns, months:[{year,month,values}] }（千元；「－」為 null，不補值）。 */
export function parseMonthlyCsv(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  const header = splitCsvLine(lines[0]);
  const columns = header.slice(1);
  const months = [];
  for (const l of lines.slice(1)) {
    const c = splitCsvLine(l);
    const m = /^(\d+)年\s*(\d+)月$/.exec(c[0].trim());
    if (!m) throw new Error('無法解析年月：' + c[0]);
    const values = {};
    columns.forEach((k, j) => { values[k] = num(c[j + 1]); });
    months.push({ year: Number(m[1]), month: Number(m[2]), values });
  }
  return { columns, months };
}

/** 年度 16910 稅目 → 月資料欄位候選（第一個是同名）。 */
export const ALIASES = Object.freeze({
  '營業稅': ['營業稅(未指定用途)', '營業稅'],
  '金融業營業稅': ['金融業營業稅(撥入金融業特別準備金)'],
  '遺產稅': ['遺產稅'], '贈與稅': ['贈與稅'], '菸酒稅': ['菸酒稅']
});

export const MONTHLY_FEATURE_NAMES = Object.freeze([
  'month_frac',          // m/12
  'pace_dev',            // 依去年季節性推估全年達成率偏離：YTD_t/(預算_t×去年同期占全年比) − 1
  'ytd_yoy',             // YTD_t/YTD_{t-1} − 1
  'month_yoy',           // 當月/去年同月 − 1
  'fc_add_dev',          // (YTD_t + 去年剩餘月份實徵)/預算_t − 1
  'ytd_share_budget',    // YTD_t/預算_t
  'share_prev',          // 去年同期占全年比
  'dev_prev',            // (去年達成率 − 100)/100
  'budget_growth',       // 預算_t/實徵_{t-1} − 1
  'needed_rest_growth',  // (預算_t − YTD_t)/(去年剩餘月份實徵) − 1
  'flag_prev',           // 去年是否被規則判異常
  'is_aggregate',
  'abs_pace_dev',
  'abs_fc_add_dev'
]);
const clip = (x, a = 2) => (Number.isFinite(x) ? Math.max(-a, Math.min(a, x)) : 0);
const rel = (a, b) => (b != null && a != null && b > 0 ? clip(a / b - 1) : 0);

/**
 * 建立月度資料集。
 * annualRecords：parseMofTaxBudgetCsv(16910).records。
 * 欄位對應：每個稅目在 t−1 年的 12 個月合計必須等於 16910 的 t−1 年實徵（預測當時可驗證），才產生 t 年的列。
 * t 年是否相符只記錄、不過濾（避免用到預測當時還不知道的資訊）。
 */
export function buildMonthlyDataset(monthlyText, annualRecords, opts = {}) {
  const { columns, months } = parseMonthlyCsv(monthlyText);
  return buildMonthlyRows(columns, months, annualRecords, opts);
}

/** 由已解析的月資料（columns＋months）建列；引擎（瀏覽器）與訓練共用同一份程式。 */
export function buildMonthlyRows(columns, months, annualRecords, { months: predMonths = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], years: onlyYears = null } = {}) {
  const M = new Map(); for (const r of months) M.set(`${r.year}|${r.month}`, r.values);
  const A = new Map(); for (const r of annualRecords) A.set(`${r.fiscal_year}|${r.item}`, r);
  const years = [...new Set(months.map((r) => r.year))].sort((a, b) => a - b);
  const items = [...new Set(annualRecords.map((r) => r.item))];
  const sumYear = (col, y, upto = 12) => { let s = 0; for (let m = 1; m <= upto; m++) { const v = M.get(`${y}|${m}`); if (!v || !(col in v)) return null; s += v[col] ?? 0; } return s; };
  const fullYear = (y) => M.has(`${y}|12`);
  const stats = { item_years_considered: 0, no_monthly_column: new Set(), prev_year_mismatch: 0, cur_year_mismatch: 0, cur_year_checked: 0, rows: 0 };
  const rows = [];
  for (const item of items) {
    const cands = (ALIASES[item] || [item]).filter((c) => columns.includes(c));
    if (!cands.length) { stats.no_monthly_column.add(item); continue; }
    for (const t of years) {
      if (onlyYears && !onlyYears.includes(t)) continue;
      const cur = A.get(`${t}|${item}`), p1 = A.get(`${t - 1}|${item}`);
      if (!cur || !p1 || cur.budget_thousand == null || cur.budget_thousand <= 0 || p1.actual_thousand == null || p1.actual_thousand <= 0 || p1.achievement_pct == null) continue;
      if (!fullYear(t - 1)) continue;
      stats.item_years_considered++;
      const col = cands.find((c) => { const s = sumYear(c, t - 1); return s != null && Math.abs(s - p1.actual_thousand) <= 1; });
      if (!col) { stats.prev_year_mismatch++; continue; }
      const complete = fullYear(t) && cur.completeness !== 'possibly_incomplete_current_year' && cur.achievement_pct != null;
      if (complete) { stats.cur_year_checked++; const s = sumYear(col, t); if (s == null || Math.abs(s - cur.actual_thousand) > 1) stats.cur_year_mismatch++; }
      const B = cur.budget_thousand, Ap = p1.actual_thousand;
      for (const m of predMonths) {
        if (!M.has(`${t}|${m}`)) continue;
        const ytd = sumYear(col, t, m), ytdp = sumYear(col, t - 1, m);
        const mt = M.get(`${t}|${m}`)[col], mp = M.get(`${t - 1}|${m}`)[col];
        if (ytd == null || ytdp == null) continue;
        const share = ytdp / Ap;
        const pace = share > 0 ? clip(ytd / (B * share) - 1) : 0;
        const fcAdd = clip((ytd + Ap - ytdp) / B - 1);
        const x = [
          m / 12, pace, rel(ytd, ytdp), rel(mt, mp), fcAdd, clip(ytd / B), clip(share),
          clip((p1.achievement_pct - 100) / 100), rel(B, Ap), rel(B - ytd, Ap - ytdp),
          ruleLabel(p1.achievement_pct), /(總計|合計|小計|稅課收入)/.test(item) ? 1 : 0, Math.abs(pace), Math.abs(fcAdd)
        ];
        rows.push({
          item, year: t, month: m, cluster: `${item}|${t}`, column: col, x,
          pace_achievement_pct: 100 * (1 + pace),
          ytd_thousand: ytd, budget_thousand: B, is_aggregate: x[11] === 1,
          y: complete ? ruleLabel(cur.achievement_pct) : null,
          y_strict: complete ? strictLabel(cur.achievement_pct) : null,
          achievement_pct: complete ? cur.achievement_pct : null,
          complete
        });
      }
    }
  }
  stats.rows = rows.length; stats.no_monthly_column = [...stats.no_monthly_column];
  return { rows, stats, feature_names: MONTHLY_FEATURE_NAMES, label_rule: { rule: TAX_RULE, strict_band_pct: 10 } };
}
