/**
 * 一層隱藏層（tanh）二元分類器。全批次 Adam、L2、可選類別權重；決定性初始化（種子）。
 * 參數群組：W1（h×d）、b1（h）、w2（h）、b2（1）。
 */
import { mulberry32 } from './rng.mjs';

export function initMlp(d, h, seed = 1) {
  const r = mulberry32(seed);
  const s1 = Math.sqrt(1 / d), s2 = Math.sqrt(1 / h);
  const W1 = new Float64Array(h * d); for (let i = 0; i < W1.length; i++) W1[i] = (r() * 2 - 1) * s1;
  const w2 = new Float64Array(h); for (let i = 0; i < h; i++) w2[i] = (r() * 2 - 1) * s2;
  return { W1, b1: new Float64Array(h), w2, b2: new Float64Array(1), d, h };
}

export function predictMlp(m, X) {
  const { W1, b1, w2, b2, d, h } = m; const p = new Float64Array(X.length); const a = new Float64Array(h);
  for (let n = 0; n < X.length; n++) {
    const x = X[n]; let z = b2[0];
    for (let k = 0; k < h; k++) { let s = b1[k]; for (let j = 0; j < d; j++) s += W1[k * d + j] * x[j]; a[k] = Math.tanh(s); z += w2[k] * a[k]; }
    p[n] = 1 / (1 + Math.exp(-z));
  }
  return p;
}

export function fitMlp(init, X, y, { epochs = 800, lr = 0.01, l2 = 1e-2, weights = null } = {}) {
  const m = { ...init, W1: Float64Array.from(init.W1), b1: Float64Array.from(init.b1), w2: Float64Array.from(init.w2), b2: Float64Array.from(init.b2) };
  const { d, h } = m; const keys = ['W1', 'b1', 'w2', 'b2'];
  const M = Object.fromEntries(keys.map((k) => [k, new Float64Array(m[k].length)]));
  const Vv = Object.fromEntries(keys.map((k) => [k, new Float64Array(m[k].length)]));
  const wsum = weights ? weights.reduce((s, v) => s + v, 0) : X.length;
  const a = new Float64Array(h);
  for (let t = 1; t <= epochs; t++) {
    const G = Object.fromEntries(keys.map((k) => [k, new Float64Array(m[k].length)]));
    for (let n = 0; n < X.length; n++) {
      const x = X[n]; let z = m.b2[0];
      for (let k = 0; k < h; k++) { let s = m.b1[k]; for (let j = 0; j < d; j++) s += m.W1[k * d + j] * x[j]; a[k] = Math.tanh(s); z += m.w2[k] * a[k]; }
      const p = 1 / (1 + Math.exp(-z)); const g = (p - y[n]) * (weights ? weights[n] : 1) / wsum;
      G.b2[0] += g;
      for (let k = 0; k < h; k++) {
        G.w2[k] += g * a[k];
        const gh = g * m.w2[k] * (1 - a[k] * a[k]);
        G.b1[k] += gh; for (let j = 0; j < d; j++) G.W1[k * d + j] += gh * x[j];
      }
    }
    for (let i = 0; i < m.W1.length; i++) G.W1[i] += l2 * m.W1[i];
    for (let i = 0; i < h; i++) G.w2[i] += l2 * m.w2[i];
    const c = lr * Math.sqrt(1 - 0.999 ** t) / (1 - 0.9 ** t);
    for (const k of keys) for (let i = 0; i < m[k].length; i++) {
      M[k][i] = 0.9 * M[k][i] + 0.1 * G[k][i]; Vv[k][i] = 0.999 * Vv[k][i] + 0.001 * G[k][i] ** 2;
      m[k][i] -= c * M[k][i] / (Math.sqrt(Vv[k][i]) + 1e-8);
    }
  }
  return m;
}
