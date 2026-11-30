/**
 * 冠軍／挑戰者控制器：固定權重（或固定規則）是冠軍；調整過的權重（變動、疊加層）是挑戰者。
 * 只用驗證集決定要不要換。挑戰者必須同時：
 *   (1) 驗證指標比冠軍好至少 margin；
 *   (2) 成對 bootstrap 信賴區間下界 > 0（同樣做 Bonferroni：下界分位數＝alpha／挑戰者數／2）；
 *   (3) 指標是正確率時，McNemar 精確檢定 p < alpha / 挑戰者數（Bonferroni，避免挑很多次碰運氣）。
 * 任何一項不過就自動退回冠軍（固定）。每次都記錄理由。
 */
import { thresholdReport, auc } from './metrics.mjs';
import { mulberry32 } from './rng.mjs';

function logChoose(n, k) { let s = 0; for (let i = 1; i <= k; i++) s += Math.log(n - k + i) - Math.log(i); return s; }
/** McNemar 精確檢定（雙尾）：b＝只有挑戰者對、c＝只有冠軍對。 */
export function mcnemarExact(b, c) {
  const n = b + c; if (!n) return 1;
  const k = Math.min(b, c); let p = 0;
  for (let i = 0; i <= k; i++) p += Math.exp(logChoose(n, i) - n * Math.LN2);
  return Math.min(1, 2 * p);
}

function metricOf(metric, y, p, thr) { return metric === 'auc' ? auc(y, p) : thresholdReport(y, p, thr)[metric]; }
const recallOf = (y, p, thr) => thresholdReport(y, p, thr).recall;

/**
 * max_recall_drop（可選）：偵測優先時，挑戰者在驗證上抓到的真異常比例（召回率）不得比冠軍低超過此值。
 */
/**
 * clusters（可選）：每列所屬群組（例如「稅目|年度」）。同群組的列高度相關（同一稅目同一年的 11 個月），
 * 給了就改用「整群重抽」的 bootstrap，且不做 McNemar（McNemar 假設各列獨立，不成立）。
 */
export function championChallenger({ task, y, champion, challengers, metric = 'accuracy', margin = 0.02, alpha = 0.05, B = 2000, seed = 1, max_recall_drop = null, clusters = null }) {
  let groups = null;
  if (clusters) { const g = new Map(); clusters.forEach((c, i) => { if (!g.has(c)) g.set(c, []); g.get(c).push(i); }); groups = [...g.values()]; }
  const champVal = metricOf(metric, y, champion.p, champion.thr);
  if (!challengers.length) return { task, metric, champion: { id: champion.id, val: champVal }, decision: 'keep_fixed', chosen: champion.id, reasons: [`任務「${task}」：沒有挑戰者，維持固定。`], challengers: [], at: new Date().toISOString() };
  const k = challengers.length;
  const rows = [];
  for (const ch of challengers) {
    const val = metricOf(metric, y, ch.p, ch.thr);
    const diff = val - champVal;
    const r = mulberry32(seed); const ds = [];
    for (let b = 0; b < B; b++) {
      const idx = groups ? groups.length && Array.from({ length: groups.length }, () => groups[Math.floor(r() * groups.length)]).flat() : Array.from({ length: y.length }, () => Math.floor(r() * y.length));
      const yy = idx.map((i) => y[i]);
      const a = metricOf(metric, yy, idx.map((i) => ch.p[i]), ch.thr), c = metricOf(metric, yy, idx.map((i) => champion.p[i]), champion.thr);
      if (a != null && c != null) ds.push(a - c);
    }
    ds.sort((p, q) => p - q);
    const q = alpha / k / 2;
    const lo = ds[Math.floor(q * ds.length)], hi = ds[Math.min(ds.length - 1, Math.floor((1 - q) * ds.length))];
    let mcn = null;
    if (metric === 'accuracy' && !groups) {
      let bb = 0, cc = 0;
      for (let i = 0; i < y.length; i++) {
        const okA = (ch.p[i] >= ch.thr ? 1 : 0) === y[i], okC = (champion.p[i] >= champion.thr ? 1 : 0) === y[i];
        if (okA && !okC) bb++; else if (!okA && okC) cc++;
      }
      mcn = { only_challenger_right: bb, only_champion_right: cc, p: mcnemarExact(bb, cc), alpha_bonferroni: alpha / k };
    }
    const recall = metric === 'auc' ? null : { challenger: recallOf(y, ch.p, ch.thr), champion: recallOf(y, champion.p, champion.thr) };
    const checks = { margin: diff >= margin, bootstrap_lower_gt_0: lo > 0, mcnemar: mcn ? mcn.p < alpha / k : true };
    if (max_recall_drop != null && recall) checks.recall_guard = recall.challenger >= recall.champion - max_recall_drop;
    rows.push({ id: ch.id, thr: ch.thr, val, diff, ci95: [lo, hi], mcnemar: mcn, recall, checks, pass: Object.values(checks).every(Boolean) });
  }
  const winners = rows.filter((x) => x.pass).sort((a, b) => b.diff - a.diff);
  const choice = winners[0] || null;
  const reasons = [];
  reasons.push(`任務「${task}」：冠軍＝${champion.id}（驗證 ${metric}=${champVal.toFixed(4)}）。換人條件：至少好 ${margin}、Bonferroni 校正 bootstrap（${(100 * (1 - alpha / k)).toFixed(2)}% 區間）下界 > 0${metric === 'accuracy' && !groups ? `、McNemar p < ${(alpha / k).toFixed(4)}` : ''}${groups ? `（整群 bootstrap：${groups.length} 群）` : ''}${max_recall_drop != null && metric !== 'auc' ? `、召回率不得比冠軍低超過 ${max_recall_drop}` : ''}。`);
  if (choice) reasons.push(`採用挑戰者 ${choice.id}：驗證 ${metric} 高 ${choice.diff.toFixed(4)}，校正區間 [${choice.ci95[0].toFixed(4)}, ${choice.ci95[1].toFixed(4)}]${choice.mcnemar ? `，McNemar p=${choice.mcnemar.p.toFixed(4)}` : ''}。`);
  else {
    const best = [...rows].sort((a, b) => b.diff - a.diff)[0];
    reasons.push(`沒有挑戰者通過，自動退回固定。最接近的是 ${best.id}：差 ${best.diff.toFixed(4)}，校正區間 [${best.ci95[0].toFixed(4)}, ${best.ci95[1].toFixed(4)}]${best.mcnemar ? `，McNemar p=${best.mcnemar.p.toFixed(4)}` : ''}；未過：${Object.entries(best.checks).filter(([, v]) => !v).map(([k2]) => k2).join('、')}。`);
  }
  return { task, metric, champion: { id: champion.id, val: champVal }, decision: choice ? 'adjust' : 'keep_fixed', chosen: choice ? choice.id : champion.id, reasons, challengers: rows, at: new Date().toISOString() };
}
