/** 天衡：股市判斷分析推理引擎（第 13 引擎的資料層）。純規則、可重現，不用 LLM、不預測未來。
 * 輸入皆來自後端 public.tax_audit_datasets（官方公開資料擷取後存檔）。結果「分析非投資建議、非違法判定」。 */
export const DISCLAIMER = '分析非投資建議、非違法判定';
export const TH = {
  MA_SHORT: 20, MA_LONG: 60, SLOPE_DAYS: 20, SLOPE_PCT: 2,
  VOL_SPIKE_X: 3, VOL_BASE_DAYS: 20, RET_Z: 3.5, RET_MIN_PCT: 5, RET_BASE_DAYS: 60, OVERLAP_DAYS: 5,
};
export const RULE_TEXT = {
  TREND: '多頭：收盤 > MA60 且 MA20 > MA60 且 MA60 近 20 日斜率 ≥ +2%；空頭：收盤 < MA60 且 MA20 < MA60 且斜率 ≤ −2%；其餘為盤整；資料 < 60 個交易日為「資料不足」',
  VOL_SPIKE: '成交股數 ≥ 前 20 個交易日中位數的 3 倍',
  PRICE_JUMP: '單日報酬絕對值 ≥ 前 60 日報酬標準差 × 3.5，且 ≥ 5%',
  OVERLAP: '價量異常日與重大訊息／注意處置／財報旗標申報期限日相距 ≤ 5 個日曆日',
};
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const sd = (a) => { const m = mean(a); return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / Math.max(1, a.length - 1)); };
const med = (a) => { const s = [...a].sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
const r2 = (v, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
const dayDiff = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5);
/** 申報期限（證交法第 36 條）：Q1 5/15、Q2 8/14、Q3 11/14、Q4 次年 3/31。 */
export function filingDeadline(y, q) { return q === 4 ? (y + 1) + '-03-31' : y + ['', '-05-15', '-08-14', '-11-14'][q]; }
export function analyzePrice(daysIn) {
  const days = daysIn.filter((d) => d && d.date && Number.isFinite(d.close) && d.close > 0).sort((a, b) => a.date.localeCompare(b.date));
  const n = days.length;
  if (!n) return { status: 'NO_DATA', n: 0, steps: ['後端沒有此股票的日成交資料'] };
  const close = days.map((d) => d.close);
  const ma = (k, i) => (i + 1 >= k ? mean(close.slice(i + 1 - k, i + 1)) : null);
  const last = days[n - 1]; const i = n - 1;
  const ma20 = ma(TH.MA_SHORT, i), ma60 = ma(TH.MA_LONG, i), ma60p = i - TH.SLOPE_DAYS >= 0 ? ma(TH.MA_LONG, i - TH.SLOPE_DAYS) : null;
  const slope = ma60 !== null && ma60p ? ((ma60 - ma60p) / ma60p) * 100 : null;
  let trend = '資料不足'; const steps = [];
  if (ma60 !== null && slope !== null) {
    steps.push('最後交易日 ' + last.date + ' 收盤 ' + last.close + '；MA20 ' + r2(ma20) + '；MA60 ' + r2(ma60) + '；MA60 近 ' + TH.SLOPE_DAYS + ' 日斜率 ' + r2(slope) + '%');
    if (last.close > ma60 && ma20 > ma60 && slope >= TH.SLOPE_PCT) trend = '多頭';
    else if (last.close < ma60 && ma20 < ma60 && slope <= -TH.SLOPE_PCT) trend = '空頭';
    else trend = '盤整';
    steps.push('依規則判定：' + trend + '（' + RULE_TEXT.TREND + '）');
  } else steps.push('交易日數 ' + n + ' < ' + (TH.MA_LONG + TH.SLOPE_DAYS) + '，無法計算 MA60 斜率');
  const rets = []; for (let k = 1; k < n; k++) rets.push(Math.log(close[k] / close[k - 1]));
  const vol = rets.length >= 20 ? sd(rets) * Math.sqrt(252) * 100 : null;
  let peak = close[0], peakD = days[0].date, mdd = 0, mddPeak = null, mddTrough = null;
  for (const d of days) { if (d.close > peak) { peak = d.close; peakD = d.date; } const dd = (d.close / peak - 1) * 100; if (dd < mdd) { mdd = dd; mddPeak = peakD; mddTrough = d.date; } }
  const anomalies = [];
  for (let k = 1; k < n; k++) {
    const d = days[k];
    if (k >= TH.VOL_BASE_DAYS && Number.isFinite(d.shares)) { const base = med(days.slice(k - TH.VOL_BASE_DAYS, k).map((x) => x.shares).filter(Number.isFinite)); if (base && d.shares >= TH.VOL_SPIKE_X * base) anomalies.push({ date: d.date, type: 'VOL_SPIKE', label: '爆量', value: d.shares, baseline: base, ratio: r2(d.shares / base), close: d.close, source: d.source || null }); }
    if (k > TH.RET_BASE_DAYS) { const s = sd(rets.slice(k - 1 - TH.RET_BASE_DAYS, k - 1)); const rr = rets[k - 1]; const pct = (Math.exp(rr) - 1) * 100; if (s > 0 && Math.abs(rr) >= TH.RET_Z * s && Math.abs(pct) >= TH.RET_MIN_PCT) anomalies.push({ date: d.date, type: 'PRICE_JUMP', label: pct > 0 ? '急漲' : '急跌', value: r2(pct), baseline_sd_pct: r2(s * 100), close: d.close, source: d.source || null }); }
  }
  return { status: 'OK', n, first_date: days[0].date, last_date: last.date, last_close: last.close, period_return_pct: r2((last.close / close[0] - 1) * 100), ma20: r2(ma20), ma60: r2(ma60), ma60_slope_pct: r2(slope), trend, annual_volatility_pct: r2(vol), max_drawdown_pct: r2(mdd), max_drawdown_peak: mddPeak, max_drawdown_trough: mddTrough, anomalies, steps };
}
/** 把價量異常日與事件（重大訊息、注意處置、財報旗標）對齊。 */
export function overlaps(anomalies, events) {
  const out = [];
  for (const a of anomalies) for (const e of events) { if (!e.date) continue; const g = dayDiff(a.date, e.date); if (Math.abs(g) <= TH.OVERLAP_DAYS) out.push({ anomaly_date: a.date, anomaly: a.label, event_date: e.date, event_type: e.type, event_title: e.title, gap_days: g, source: e.url || null }); }
  return out;
}
/** 市場狀態：依 TWSE 官方休市日（holidaySchedule）＋交易時間 09:00–13:30（Asia/Taipei）。 */
export function marketStatus(nowMs, holidays) {
  const t = new Date(nowMs + 8 * 3600e3); const ymd = t.toISOString().slice(0, 10); const wd = t.getUTCDay(); const hm = t.getUTCHours() * 60 + t.getUTCMinutes();
  const roc = (t.getUTCFullYear() - 1911) + ymd.slice(5, 7) + ymd.slice(8, 10);
  const hol = (holidays || []).find((h) => String(h.Date) === roc && !/開始交易|最後交易|交易日/.test((h.Name || '') + (h.Description || '')));
  if (wd === 0 || wd === 6) return { status: '休市', reason: '週末', date: ymd };
  if (hol) return { status: '休市', reason: hol.Name, date: ymd };
  if (hm < 540) return { status: '盤前', date: ymd };
  if (hm <= 810) return { status: '開盤中', date: ymd };
  return { status: '已收盤', date: ymd };
}
export function industryCompare(rows, code) {
  const etr = (r) => (r.pbt_ytd >= 50000 && Number.isFinite(r.tax_ytd) ? r.tax_ytd / r.pbt_ytd : null);
  const by = new Map(); for (const r of rows) { const e = etr(r); if (e === null) continue; const k = r.y + 'Q' + r.q; if (!by.has(k)) by.set(k, { peers: [], self: null }); const o = by.get(k); if (r.code === code) o.self = e; else o.peers.push(e); }
  return [...by.entries()].filter(([, v]) => v.self !== null).sort().map(([k, v]) => ({ period: k, etr_pct: r2(v.self * 100), industry_median_pct: v.peers.length >= 8 ? r2(med(v.peers) * 100) : null, peers: v.peers.length }));
}
