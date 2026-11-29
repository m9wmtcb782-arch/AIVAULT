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
