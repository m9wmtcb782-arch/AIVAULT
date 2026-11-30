/**
 * Grok NCL 用的位元組語言模型（1 token＝1 byte，與 NCL v7 相同的切法）。
 * 雜湊 n-gram 特徵 → 256 類 softmax。參數：E（H 列 × 256）、b（256）。
 * 初值全為 0（沒有種子亂數權重）；被梯度碰過的列才算學過。
 * 這是 CPU 上的小型示範模型，不是 NCL v7 的 WGSL 引擎，也不是大型語言模型。
 */
export const V = 256;

function hash32(x) {
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d); x = Math.imul(x ^ (x >>> 15), 0x846ca68b); return (x ^ (x >>> 16)) >>> 0;
}

export function featureRows(bytes, i, H, orders) {
  const rows = new Int32Array(orders.length);
  for (let k = 0; k < orders.length; k++) {
    const o = orders[k];
    let h = 0x9e3779b9 ^ o;
    for (let j = 1; j <= o; j++) h = hash32(h ^ (i - j >= 0 ? bytes[i - j] : 256) + j * 0x10001);
    rows[k] = h % H;
  }
  return rows;
}

export function initByteLM(H = 4096) { return { E: new Float64Array(H * V), b: new Float64Array(V) }; }

function logitsAt(groups, rows, out, delta) {
  const { E, b } = groups;
  for (let c = 0; c < V; c++) out[c] = b[c] + (delta?.b ? delta.b[c] : 0);
  for (const r of rows) {
    const off = r * V;
    for (let c = 0; c < V; c++) out[c] += E[off + c];
    const d = delta?.E?.get(r);
    if (d) for (let c = 0; c < V; c++) out[c] += d[c];
  }
}

function softmaxInPlace(z) {
  let m = -Infinity; for (let c = 0; c < V; c++) if (z[c] > m) m = z[c];
  let s = 0; for (let c = 0; c < V; c++) { z[c] = Math.exp(z[c] - m); s += z[c]; }
  for (let c = 0; c < V; c++) z[c] /= s;
}

/** bits per byte（越低越好；均勻亂猜＝8）。delta 為疊加層（可選）。 */
export function bitsPerByte(groups, bytes, { H, orders, delta = null } = {}) {
  const z = new Float64Array(V); let nll = 0;
  for (let i = 0; i < bytes.length; i++) {
    logitsAt(groups, featureRows(bytes, i, H, orders), z, delta);
    softmaxInPlace(z);
    nll -= Math.log2(Math.max(1e-300, z[bytes[i]]));
  }
  return nll / bytes.length;
}

/** 輸出前 n 個位置的機率雜湊用向量（證明還原後推論逐位元一致）。 */
export function probeOutputs(groups, bytes, { H, orders, n = 64, delta = null } = {}) {
  const out = new Float64Array(n * V); const z = new Float64Array(V);
  for (let i = 0; i < n && i < bytes.length; i++) {
    logitsAt(groups, featureRows(bytes, i, H, orders), z, delta); softmaxInPlace(z);
    out.set(z, i * V);
  }
  return out;
}

/**
 * SGD 訓練。mode='full' 直接學 E、b（回傳新陣列）；mode='delta' 主權重不動，只學稀疏列 delta。
 */
export function trainByteLM(base, bytes, { H, orders, epochs = 1, lr = 0.5, l2 = 0, mode = 'full' } = {}) {
  const z = new Float64Array(V);
  const touched = new Uint8Array(H * V);
  let E, b, delta = null;
  if (mode === 'full') { E = Float64Array.from(base.E); b = Float64Array.from(base.b); }
  else { delta = { E: new Map(), b: new Float64Array(V) }; }
  const groups = mode === 'full' ? { E, b } : base;
  const curve = [];
  for (let ep = 0; ep < epochs; ep++) {
    let nll = 0;
    for (let i = 0; i < bytes.length; i++) {
      const rows = featureRows(bytes, i, H, orders);
      logitsAt(groups, rows, z, delta);
      softmaxInPlace(z);
      nll -= Math.log2(Math.max(1e-300, z[bytes[i]]));
      z[bytes[i]] -= 1; // dL/dlogit
      const step = lr / Math.sqrt(1 + ep);
      if (mode === 'full') {
        for (let c = 0; c < V; c++) b[c] -= step * 0.1 * z[c];
        for (const r of rows) { const off = r * V; for (let c = 0; c < V; c++) { E[off + c] -= step * (z[c] + l2 * E[off + c]); touched[off + c] = 1; } }
      } else {
        for (let c = 0; c < V; c++) delta.b[c] -= step * 0.1 * z[c];
        for (const r of rows) {
          let d = delta.E.get(r); if (!d) { d = new Float64Array(V); delta.E.set(r, d); }
          for (let c = 0; c < V; c++) d[c] -= step * (z[c] + l2 * d[c]);
        }
      }
    }
    curve.push(nll / bytes.length);
  }
  return mode === 'full' ? { params: { E, b }, touched: { E: touched, b: new Uint8Array(V).fill(1) }, train_bpb_curve: curve } : { delta, train_bpb_curve: curve };
}
