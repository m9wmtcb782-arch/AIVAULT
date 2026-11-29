/**
 * 純 JS SHA-256（同步、瀏覽器與 Node 皆可用），用來對權重位元組做指紋，證明還原是逐位元一致。
 */
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

export class Sha256 {
  constructor() {
    this.h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    this.buf = new Uint8Array(64);
    this.n = 0;
    this.len = 0;
    this.w = new Uint32Array(64);
  }
  update(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i < u8.length; i++) {
      this.buf[this.n++] = u8[i];
      if (this.n === 64) { this.block(); this.n = 0; }
    }
    this.len += u8.length;
    return this;
  }
  block() {
    const w = this.w, b = this.buf, h = this.h;
    for (let i = 0; i < 16; i++) w[i] = (b[i * 4] << 24) | (b[i * 4 + 1] << 16) | (b[i * 4 + 2] << 8) | b[i * 4 + 3];
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15], y = w[i - 2];
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, bb, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + K[i] + w[i]) | 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const mj = (a & bb) ^ (a & c) ^ (bb & c);
      const t2 = (S0 + mj) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = bb; bb = a; a = (t1 + t2) | 0;
    }
    h[0] += a; h[1] += bb; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  digestHex() {
    const bitLen = this.len * 8;
    this.update(new Uint8Array([0x80]));
    while (this.n !== 56) this.update(new Uint8Array([0]));
    const tail = new Uint8Array(8);
    const hi = Math.floor(bitLen / 2 ** 32), lo = bitLen >>> 0;
    tail[0] = hi >>> 24; tail[1] = hi >>> 16; tail[2] = hi >>> 8; tail[3] = hi;
    tail[4] = lo >>> 24; tail[5] = lo >>> 16; tail[6] = lo >>> 8; tail[7] = lo;
    this.update(tail);
    return Array.from(this.h, (x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
  }
}

export function sha256Hex(data) {
  const s = new Sha256();
  if (typeof data === 'string') s.update(new TextEncoder().encode(data));
  else s.update(data);
  return s.digestHex();
}

/** 對多個具名 Float64Array 依名稱排序後雜湊（名稱＋長度＋原始位元組）。 */
export function fingerprintGroups(groups) {
  const s = new Sha256();
  const enc = new TextEncoder();
  for (const name of Object.keys(groups).sort()) {
    const a = groups[name];
    s.update(enc.encode(`${name}:${a.length};`));
    s.update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
  }
  return s.digestHex();
}
