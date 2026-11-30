/**
 * 二元邏輯斯迴歸（權重＝各風險特徵的可學權重）。全批次 Adam、決定性。
 * 參數群組：w（特徵權重）、b（截距）。
 */
import { mulberry32 } from './rng.mjs';

export function initLogistic(nFeatures, seed = 1) {
  const r = mulberry32(seed);
  const w = new Float64Array(nFeatures);
  for (let i = 0; i < nFeatures; i++) w[i] = (r() - 0.5) * 0.02;
  return { w, b: new Float64Array(1) };
}

export function predict(groups, X) {
  const { w, b } = groups;
  const p = new Float64Array(X.length);
  for (let i = 0; i < X.length; i++) {
    let z = b[0]; const x = X[i];
    for (let j = 0; j < w.length; j++) z += w[j] * x[j];
    p[i] = 1 / (1 + Math.exp(-z));
  }
  return p;
}

/**
 * 訓練。trainable: 'all' | 'delta'。delta 模式時 base 固定，只學 delta（應需求變動 adapter）。
 * 回傳新參數（不修改輸入）與每步 loss。
 */
export function fit(base, X, y, { epochs = 400, lr = 0.05, l2 = 1e-3, delta = null, deltaGroups = ['w', 'b'], weights = null } = {}) {
  const nf = base.w.length;
  const params = delta
    ? { w: new Float64Array(nf), b: new Float64Array(1) }
    : { w: Float64Array.from(base.w), b: Float64Array.from(base.b) };
  const m = { w: new Float64Array(nf), b: new Float64Array(1) };
  const v = { w: new Float64Array(nf), b: new Float64Array(1) };
  const b1 = 0.9, b2 = 0.999, eps = 1e-8;
  const losses = [];
  const W = weights || null;
  const wsum = W ? W.reduce((s, x) => s + x, 0) : X.length;
  for (let t = 1; t <= epochs; t++) {
    const eff = delta ? addGroups(base, params) : params;
    const gw = new Float64Array(nf); let gb = 0; let loss = 0;
    for (let i = 0; i < X.length; i++) {
      let z = eff.b[0]; const x = X[i];
      for (let j = 0; j < nf; j++) z += eff.w[j] * x[j];
      const p = 1 / (1 + Math.exp(-z));
      const wi = W ? W[i] : 1;
      const g = (p - y[i]) * wi;
      for (let j = 0; j < nf; j++) gw[j] += g * x[j];
      gb += g;
      const q = Math.min(1 - 1e-12, Math.max(1e-12, p));
      loss -= wi * (y[i] ? Math.log(q) : Math.log(1 - q));
    }
    loss /= wsum;
    // L2：完整訓練時拉向 0；delta 時拉向 0 的 delta（＝不離基底太遠）
    for (let j = 0; j < nf; j++) { gw[j] = gw[j] / wsum + l2 * params.w[j]; loss += 0.5 * l2 * params.w[j] ** 2; }
    gb /= wsum;
    losses.push(loss);
    const lrT = lr * Math.sqrt(1 - b2 ** t) / (1 - b1 ** t);
    if (deltaGroups.includes('w')) for (let j = 0; j < nf; j++) {
      m.w[j] = b1 * m.w[j] + (1 - b1) * gw[j]; v.w[j] = b2 * v.w[j] + (1 - b2) * gw[j] * gw[j];
      params.w[j] -= lrT * m.w[j] / (Math.sqrt(v.w[j]) + eps);
    }
    if (deltaGroups.includes('b')) {
      m.b[0] = b1 * m.b[0] + (1 - b1) * gb; v.b[0] = b2 * v.b[0] + (1 - b2) * gb * gb;
      params.b[0] -= lrT * m.b[0] / (Math.sqrt(v.b[0]) + eps);
    }
  }
  return { params, losses };
}

export function addGroups(a, d) {
  const out = {};
  for (const k of Object.keys(a)) {
    const x = Float64Array.from(a[k]);
    if (d[k]) for (let i = 0; i < x.length; i++) x[i] += d[k][i];
    out[k] = x;
  }
  return out;
}
