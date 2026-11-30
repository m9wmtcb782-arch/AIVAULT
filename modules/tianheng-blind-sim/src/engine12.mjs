/**
 * 天衡 12 推理引擎的「資料化」版本：名稱與頁面 ENGINES（id 1–12）一致，
 * 但每一項都改成逐稅目、逐月、只用預測當月以前已公布官方資料的計算（不是頁面上的固定分數）。
 * 這是天衡自訂的對應定義，不是學術標準，也不是違法判定。
 */
export const ENGINE12 = Object.freeze([
  { id: 1, name: '邏輯推理', key: 'e01_logic', def: '天衡達成率分級規則（<50/<70/<85/≥150）套在步調推估全年達成率，輸出 0–3' },
  { id: 2, name: '數學推理', key: 'e02_math', def: '算術推估：(累計＋去年剩餘月份實徵)/預算−1 的絕對值' },
  { id: 3, name: '因果推理', key: 'e03_causal', def: '預算編列成長（預算_t/實徵_{t−1}−1）與累計年增率之差：預算假設與實際走勢的落差' },
  { id: 4, name: '機率推理', key: 'e04_prob', def: '該稅目 t−5..t−1 年全年偏離預算超過 10 個百分點的歷史比率（16910 年度值）' },
  { id: 5, name: '時間推理', key: 'e05_time', def: '季節步調偏離 × 已過月份比例（越接近年底越可信）' },
  { id: 6, name: '空間推理', key: 'e06_space', def: '橫向比較：本稅目累計年增率減去同年同月「總計」累計年增率' },
  { id: 7, name: '常識推理', key: 'e07_common', def: '剩餘月份需要的成長率絕對值 > 20% 視為不合常理（0/1）' },
  { id: 8, name: '科學推理', key: 'e08_science', def: 't−3..t−1 年達成率偏離的平均絕對值（經驗趨勢）' },
  { id: 9, name: '多模態推理', key: 'e09_multimodal', def: '按月訊號（步調偏離）與年度訊號（前一年偏離）同向且皆 > 5% 為 1' },
  { id: 10, name: '程式推理', key: 'e10_program', def: '天衡規則引擎可在預測時點算出的旗標加總：前一年達成率分級＋累計年增率跨年規則＋前一年 vs 前兩年跨年規則' },
  { id: 11, name: '規劃策略', key: 'e11_plan', def: '預算成長相對前三年平均實徵成長的差（預算是否編得過於樂觀／保守）' },
  { id: 12, name: '多智能體協作', key: 'e12_consensus', def: '引擎 1–11 中觸發警示的比例（共識）' }
]);

const T = { crit: 50, high: 70, med: 85, over: 150, yoyMed: 20, yoyHigh: 35 };
const clip = (x, a = 2) => (Number.isFinite(x) ? Math.max(-a, Math.min(a, x)) : 0);
const achTier = (p) => (p == null ? 0 : p < T.crit ? 3 : p < T.high ? 2 : p < T.med ? 1 : p >= T.over ? 1 : 0);
const yoyTier = (y) => (y == null || !Number.isFinite(y) ? 0 : Math.abs(y) >= T.yoyHigh ? 2 : Math.abs(y) >= T.yoyMed ? 1 : 0);

/** annual：Map(`${年}|${稅目}` → 16910 列)；totalYoy：Map(`${年}|${月}` → 總計累計年增率)。只讀 t−1 以前與當年已公布月份。 */
export function engine12Features(r, annual, totalYoy) {
  const g = (y) => annual.get(`${y}|${r.item}`);
  const [, pace, ytdYoy, , fcAdd, , , devPrev, budgetGrowth, needRest] = r.x;
  const hist = [1, 2, 3, 4, 5].map((k) => g(r.year - k)?.achievement_pct).filter((v) => v != null);
  const e04 = hist.length ? hist.filter((v) => Math.abs(v - 100) > 10).length / hist.length : 0;
  const h3 = [1, 2, 3].map((k) => g(r.year - k)?.achievement_pct).filter((v) => v != null);
  const e08 = h3.length ? h3.reduce((s, v) => s + Math.abs(v - 100), 0) / h3.length / 100 : 0;
  const a1 = g(r.year - 1)?.actual_thousand, a2 = g(r.year - 2)?.actual_thousand, a4 = g(r.year - 4)?.actual_thousand;
  const g3 = a1 > 0 && a4 > 0 ? (a1 / a4) ** (1 / 3) - 1 : 0;
  const yoyPrev = a1 != null && a2 > 0 ? 100 * (a1 / a2 - 1) : null;
  const tot = totalYoy.get(`${r.year}|${r.month}`);
  const e = [
    achTier(r.pace_achievement_pct),
    Math.abs(fcAdd),
    clip(budgetGrowth - ytdYoy),
    e04,
    pace * r.month / 12,
    tot == null ? 0 : clip(ytdYoy - tot),
    Math.abs(needRest) > 0.2 ? 1 : 0,
    clip(e08),
    Math.sign(pace) === Math.sign(devPrev) && Math.abs(pace) > 0.05 && Math.abs(devPrev) > 0.05 ? 1 : 0,
    achTier(g(r.year - 1)?.achievement_pct) + yoyTier(100 * ytdYoy) + yoyTier(yoyPrev),
    clip(budgetGrowth - g3)
  ];
  const flags = [e[0] > 0, e[1] > 0.1, Math.abs(e[2]) > 0.1, e[3] >= 0.5, Math.abs(e[4]) > 0.05, Math.abs(e[5]) > 0.1, e[6] > 0, e[7] > 0.1, e[8] > 0, e[9] > 0, Math.abs(e[10]) > 0.1];
  e.push(flags.filter(Boolean).length / flags.length);
  return e;
}

export function totalYoyMap(rows) {
  const m = new Map(); for (const r of rows) if (r.item === '總計') m.set(`${r.year}|${r.month}`, r.x[2]); return m;
}
