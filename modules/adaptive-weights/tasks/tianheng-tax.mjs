/**
 * 天衡：稅收預算偏離「事前預警」資料集，全部來自真實官方檔（財政部 16910，民國 90–115 年）。
 *
 * 問題：在年度開始時（只知道當年預算數與前幾年實徵數），能否預測該稅目當年會被天衡規則判為異常？
 * 標籤＝天衡既有規則套在「當年真實實徵結果」上（達成率 < 85% 或 >= 150%），不是人工或官方的違法判定。
 * 特徵只用 t-1、t-2、t-3 年與 t 年預算，不偷看 t 年實徵數。
 * 115 年可能不完整，不放進有標籤的資料（只能拿來預測，標示待驗證）。
 */
import { parseMofTaxBudgetCsv } from '../../tianheng-blind-sim/src/parse.mjs';

export const TAX_RULE = Object.freeze({ shortfall_below: 85, overshoot_at_or_above: 150 });
export const FEATURE_NAMES = Object.freeze([
  'dev_prev',        // (達成率_{t-1} − 100)/100，截斷 ±2
  'absdev_prev',     // |dev_prev|
  'absdev_mean3',    // t-3..t-1 平均 |偏離|
  'flag_prev',       // t-1 年是否被規則判異常
  'flags_3y',        // t-3..t-1 年被判異常的比例
  'budget_vs_prev_actual', // log(預算_t / 實徵_{t-1})，截斷 ±2
  'actual_growth_prev',    // log(實徵_{t-1} / 實徵_{t-2})，截斷 ±2
  'log_scale',       // log10(預算_t 千元)/10
  'is_aggregate',    // 是否為合計／小計列
  'is_subitem'       // 是否為縮排細項（名稱以全形空白開頭）
]);

function clip(x, a = 2) { return Math.max(-a, Math.min(a, x)); }
export function ruleLabel(pct) { return pct < TAX_RULE.shortfall_below || pct >= TAX_RULE.overshoot_at_or_above ? 1 : 0; }
export function shortfallLabel(pct) { return pct < TAX_RULE.shortfall_below ? 1 : 0; }
/** 應需求任務：使用者暫時要求更嚴的門檻（達成率偏離 100% 超過 10 個百分點即預警）。 */
export const STRICT_RULE = Object.freeze({ band_pct: 10 });
export function strictLabel(pct) { return Math.abs(pct - 100) > STRICT_RULE.band_pct ? 1 : 0; }

export function buildTaxDataset(csvText, { retrieved_at } = {}) {
  const parsed = parseMofTaxBudgetCsv(csvText, { retrieved_at });
  const { rows, items, years, skipped } = featuresFromRecords(parsed.records);
  return { rows, items, years, skipped, feature_names: FEATURE_NAMES, rule: TAX_RULE };
}

/**
 * 由已解析的 16910 紀錄算特徵（訓練與天衡引擎共用同一份程式，避免兩邊算法不一致）。
 * 缺少前兩年實徵或當年預算的列不產生特徵（計入 skipped），不補值。
 */
export function featuresFromRecords(records) {
  const by = new Map();
  for (const r of records) by.set(`${r.fiscal_year}|${r.item}`, r);
  const items = [...new Set(records.map((r) => r.item))];
  const years = [...new Set(records.map((r) => Number(r.fiscal_year)))].sort((a, b) => a - b);
  const rows = [];
  const skipped = { no_label: 0, no_history: 0, incomplete_year: 0 };
  for (const item of items) {
    for (const t of years) {
      const cur = by.get(`${t}|${item}`);
      if (!cur) continue;
      const p1 = by.get(`${t - 1}|${item}`), p2 = by.get(`${t - 2}|${item}`), p3 = by.get(`${t - 3}|${item}`);
      if (cur.budget_thousand == null || cur.budget_thousand <= 0) { skipped.no_label++; continue; }
      if (!p1 || p1.achievement_pct == null || p1.actual_thousand == null || p1.actual_thousand <= 0 || !p2 || p2.actual_thousand == null || p2.actual_thousand <= 0) { skipped.no_history++; continue; }
      const hist = [p3, p2, p1].filter((p) => p && p.achievement_pct != null);
      const dev = (p) => (p.achievement_pct - 100) / 100;
      const x = [
        clip(dev(p1)),
        Math.abs(clip(dev(p1))),
        hist.reduce((s, p) => s + Math.abs(clip(dev(p))), 0) / hist.length,
        ruleLabel(p1.achievement_pct),
        hist.reduce((s, p) => s + ruleLabel(p.achievement_pct), 0) / hist.length,
        clip(Math.log(cur.budget_thousand / p1.actual_thousand)),
        clip(Math.log(p1.actual_thousand / p2.actual_thousand)),
        Math.log10(cur.budget_thousand) / 10,
        /(總計|合計|小計|稅課收入)/.test(item) ? 1 : 0,
        /^\u3000/.test(item) ? 1 : 0
      ];
      const complete = cur.completeness !== 'possibly_incomplete_current_year';
      const labelled = complete && cur.achievement_pct != null;
      if (!complete) skipped.incomplete_year++;
      rows.push({
        item, year: t, x,
        y: labelled ? ruleLabel(cur.achievement_pct) : null,
        y_shortfall: labelled ? shortfallLabel(cur.achievement_pct) : null,
        y_strict: labelled ? strictLabel(cur.achievement_pct) : null,
        achievement_pct: cur.achievement_pct,
        complete
      });
    }
  }
  return { rows, items: items.length, years: [years[0], years[years.length - 1]], skipped };
}

/** 依年份切：訓練／驗證／測試（不打亂時間，避免偷看未來）。 */
export function temporalSplit(rows, { train = [92, 107], val = [108, 110], test = [111, 114] } = {}) {
  const pick = ([a, b]) => rows.filter((r) => r.y != null && r.year >= a && r.year <= b);
  return { train: pick(train), val: pick(val), test: pick(test), ranges: { train, val, test } };
}

/** 標準化（只用訓練集的平均與標準差）。 */
export function standardizer(trainRows) {
  const n = trainRows.length, d = trainRows[0].x.length;
  const mu = new Float64Array(d), sd = new Float64Array(d);
  for (const r of trainRows) for (let j = 0; j < d; j++) mu[j] += r.x[j] / n;
  for (const r of trainRows) for (let j = 0; j < d; j++) sd[j] += (r.x[j] - mu[j]) ** 2 / n;
  for (let j = 0; j < d; j++) sd[j] = Math.sqrt(sd[j]) || 1;
  return { mu, sd, apply: (rows) => rows.map((r) => r.x.map((v, j) => (v - mu[j]) / sd[j])) };
}

/**
 * 第二版特徵（只用 t-1、t-2、t-3 年與 t 年預算，不看 t 年實徵）。在第一版 10 個特徵後面追加。
 * 稅目分組是事前依稅目性質人工分的（不是看標籤分的）。
 */
export const FEATURE_NAMES_V2 = Object.freeze([
  ...FEATURE_NAMES,
  'strict_flag_prev',     // t-1 年偏離 > 10 個百分點
  'strict_flags_3y',      // t-3..t-1 年偏離 > 10 個百分點的比例
  'dev_prev2',            // t-2 年偏離（有號）
  'dev_mean3',            // t-3..t-1 平均偏離（有號）
  'dev_std3',             // t-3..t-1 偏離標準差（波動）
  'dev_trend',            // dev_{t-1} − dev_{t-2}
  'budget_growth',        // log(預算_t / 預算_{t-1})
  'actual_growth_prev2',  // log(實徵_{t-2} / 實徵_{t-3})
  'macro_total_dev_prev', // 同年度「總計」t-1 年偏離（整體環境）
  'cat_income', 'cat_asset_market', 'cat_consumption', 'cat_property'
]);
export const TAX_GROUPS = Object.freeze({
  income: ['營利事業所得稅', '綜合所得稅'],
  asset_market: ['證券交易稅', '期貨交易稅', '土地增值稅', '契稅', '遺產稅', '贈與稅', '遺產及贈與稅', '特種貨物及勞務稅'],
  consumption: ['營業稅', '金融業營業稅', '貨物稅', '菸酒稅', '關稅', '娛樂稅', '健康福利捐', '印花稅'],
  property: ['地價稅', '房屋稅', '使用牌照稅']
});

export function featuresFromRecordsV2(records) {
  const base = featuresFromRecords(records);
  const by = new Map();
  for (const r of records) by.set(`${r.fiscal_year}|${r.item}`, r);
  const dev = (p) => (p && p.achievement_pct != null ? clip((p.achievement_pct - 100) / 100) : null);
  const lg = (a, b) => (a != null && b != null && a > 0 && b > 0 ? clip(Math.log(a / b)) : 0);
  const name = (it) => it.replace(/^\u3000+/, '');
  for (const row of base.rows) {
    const t = row.year, it = row.item;
    const p1 = by.get(`${t - 1}|${it}`), p2 = by.get(`${t - 2}|${it}`), p3 = by.get(`${t - 3}|${it}`), cur = by.get(`${t}|${it}`);
    const ds = [dev(p3), dev(p2), dev(p1)].filter((v) => v != null);
    const mean = ds.reduce((s, v) => s + v, 0) / ds.length;
    const std = Math.sqrt(ds.reduce((s, v) => s + (v - mean) ** 2, 0) / ds.length);
    const strict = (v) => (v != null && Math.abs(v) > 0.1 ? 1 : 0);
    const tot = dev(by.get(`${t - 1}|總計`));
    const n = name(it);
    row.x2 = [
      ...row.x,
      strict(dev(p1)),
      ds.reduce((s, v) => s + strict(v), 0) / ds.length,
      dev(p2) ?? 0,
      mean,
      std,
      (dev(p1) ?? 0) - (dev(p2) ?? 0),
      lg(cur?.budget_thousand, p1?.budget_thousand),
      lg(p2?.actual_thousand, p3?.actual_thousand),
      tot ?? 0,
      TAX_GROUPS.income.includes(n) ? 1 : 0,
      TAX_GROUPS.asset_market.includes(n) ? 1 : 0,
      TAX_GROUPS.consumption.includes(n) ? 1 : 0,
      TAX_GROUPS.property.includes(n) ? 1 : 0
    ];
  }
  return base;
}
