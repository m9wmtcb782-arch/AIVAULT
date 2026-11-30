/** 評估指標：logloss、正確率、AUC、Brier、bits per byte。 */
const EPS = 1e-12;
export function logLoss(y, p) {
  let s = 0;
  for (let i = 0; i < y.length; i++) { const q = Math.min(1 - EPS, Math.max(EPS, p[i])); s -= y[i] ? Math.log(q) : Math.log(1 - q); }
  return y.length ? s / y.length : null;
}
export function accuracy(y, p, thr = 0.5) {
  let c = 0; for (let i = 0; i < y.length; i++) c += (p[i] >= thr ? 1 : 0) === y[i] ? 1 : 0;
  return y.length ? c / y.length : null;
}
export function brier(y, p) { let s = 0; for (let i = 0; i < y.length; i++) s += (p[i] - y[i]) ** 2; return y.length ? s / y.length : null; }
/** AUC（Mann–Whitney，同分取平均名次）。只有單一類別時回傳 null。 */
export function auc(y, p) {
  const idx = Array.from(y, (_, i) => i).sort((a, b) => p[a] - p[b]);
  const ranks = new Float64Array(y.length);
  for (let i = 0; i < idx.length;) {
    let j = i; while (j + 1 < idx.length && p[idx[j + 1]] === p[idx[i]]) j++;
    const r = (i + j) / 2 + 1; for (let k = i; k <= j; k++) ranks[idx[k]] = r; i = j + 1;
  }
  let pos = 0, sum = 0; for (let i = 0; i < y.length; i++) if (y[i]) { pos++; sum += ranks[i]; }
  const neg = y.length - pos;
  if (!pos || !neg) return null;
  return (sum - pos * (pos + 1) / 2) / (pos * neg);
}
export function binaryReport(y, p) {
  const pos = y.reduce((s, v) => s + v, 0);
  return { n: y.length, positives: pos, base_rate: y.length ? pos / y.length : null, logloss: logLoss(y, p), accuracy: accuracy(y, p), majority_accuracy: y.length ? Math.max(pos, y.length - pos) / y.length : null, auc: auc(y, p), brier: brier(y, p) };
}
export function round(x, d = 6) { return x == null ? null : Math.round(x * 10 ** d) / 10 ** d; }
export function roundReport(r, d = 6) { return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'number' ? round(v, d) : v])); }

/** 指定門檻下的混淆矩陣指標（不平衡資料要看平衡正確率與 F1）。 */
export function thresholdReport(y, p, thr = 0.5) {
  let tp = 0, fp = 0, tn = 0, fn = 0;
  for (let i = 0; i < y.length; i++) { const h = p[i] >= thr ? 1 : 0; if (h && y[i]) tp++; else if (h) fp++; else if (y[i]) fn++; else tn++; }
  const tpr = tp + fn ? tp / (tp + fn) : null, tnr = tn + fp ? tn / (tn + fp) : null;
  const prec = tp + fp ? tp / (tp + fp) : null;
  return { threshold: thr, accuracy: (tp + tn) / y.length, balanced_accuracy: tpr != null && tnr != null ? (tpr + tnr) / 2 : null, f1: prec && tpr ? 2 * prec * tpr / (prec + tpr) : 0, recall: tpr, specificity: tnr, precision: prec, tp, fp, tn, fn };
}

/** 成對 bootstrap：同一組重抽樣同時算兩個模型，給差值的信賴區間。 */
export function pairedBootstrap(y, pa, pb, { thrA = 0.5, thrB = 0.5, B = 5000, seed = 1 } = {}) {
  let s = seed >>> 0; const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const n = y.length; const accA = [], accB = [], diff = [], aucA = [], aucB = [], aucD = [];
  for (let b = 0; b < B; b++) {
    const idx = Array.from({ length: n }, () => Math.floor(rnd() * n));
    const yy = idx.map((i) => y[i]), a = idx.map((i) => pa[i]), c = idx.map((i) => pb[i]);
    const xa = thresholdReport(yy, a, thrA).accuracy, xb = thresholdReport(yy, c, thrB).accuracy;
    accA.push(xa); accB.push(xb); diff.push(xa - xb);
    const ua = auc(yy, a), ub = auc(yy, c); if (ua != null) aucA.push(ua); if (ub != null) aucB.push(ub); if (ua != null && ub != null) aucD.push(ua - ub);
  }
  const ci = (v) => { const x = [...v].sort((p, q) => p - q); return [x[Math.floor(0.025 * x.length)], x[Math.floor(0.975 * x.length)]]; };
  return { B, acc_A_ci95: ci(accA), acc_B_ci95: ci(accB), acc_diff_A_minus_B_ci95: ci(diff), p_A_not_better: diff.filter((d) => d <= 0).length / B, auc_A_ci95: ci(aucA), auc_B_ci95: ci(aucB), auc_diff_A_minus_B_ci95: ci(aucD), p_auc_A_not_better: aucD.filter((d) => d <= 0).length / aucD.length };
}
