/**
 * 三態權重倉庫：
 *  - 固定（fixed）：只推論，任何寫入都會丟出 WEIGHTS_FROZEN。
 *  - 變動（mutable）：訓練步驟真的改寫主權重，但必須通過交易閘門（驗證集變好、舊任務錨點不退步），否則整筆回滾。
 *  - 應需求變動（on_demand）：主權重不動，只在上面疊一層任務專用 delta（adapter）。拿掉後逐位元回到原狀。
 *
 * 主權重永遠以 Float64Array 保存；疊加層是「有效權重＝主權重＋delta」，每次重新計算，不在主權重上加減，
 * 所以移除疊加層不會有浮點來回誤差。
 */
import { fingerprintGroups } from './sha256.mjs';

export const MODES = Object.freeze({ FIXED: 'fixed', MUTABLE: 'mutable', ON_DEMAND: 'on_demand' });

function err(code, msg) { const e = new Error(msg); e.code = code; return e; }

export class WeightStore {
  /**
   * @param {Record<string, Float64Array>} groups 參數群組
   * @param {{seed?: number, init?: string}} meta 初始化資訊（種子產生的值另行統計）
   */
  constructor(groups, meta = {}) {
    this.base = {};
    this.touched = {};
    for (const [k, v] of Object.entries(groups)) {
      this.base[k] = Float64Array.from(v);
      this.touched[k] = new Uint8Array(v.length);
    }
    this.meta = { ...meta };
    this.mode = MODES.FIXED;
    this.overlays = new Map();
    this.activeOverlay = null;
    this._effCache = null;
    this.versions = [{ version: 0, sha256: this.fingerprint(), reason: 'init', at: new Date().toISOString() }];
    this.log = [];
    this.snapshots = new Map([[0, cloneGroups(this.base)]]);
  }

  fingerprint() { return fingerprintGroups(this.base); }

  paramCount() { return Object.values(this.base).reduce((s, a) => s + a.length, 0); }

  /** 種子產生（從未被任何梯度更新碰過）與真正學過的參數分開計。 */
  paramAudit() {
    let learned = 0, total = 0;
    for (const t of Object.values(this.touched)) { total += t.length; for (let i = 0; i < t.length; i++) learned += t[i]; }
    return { total, learned_by_gradient: learned, seed_or_init_only: total - learned, init: this.meta.init || null, seed: this.meta.seed ?? null };
  }

  setMode(mode, reason) {
    if (!Object.values(MODES).includes(mode)) throw err('BAD_MODE', `未知模式 ${mode}`);
    this.mode = mode;
    this.log.push({ at: new Date().toISOString(), event: 'set_mode', mode, reason });
  }

  /** 有效權重（唯讀用途）：沒有疊加層時直接回傳主權重的複本。 */
  effective() {
    if (!this.activeOverlay) return this.base;
    if (this._effCache) return this._effCache;
    const ov = this.overlays.get(this.activeOverlay);
    const out = {};
    for (const [k, b] of Object.entries(this.base)) {
      const d = ov.deltas[k];
      if (!d) { out[k] = b; continue; }
      const e = Float64Array.from(b);
      if (d instanceof Map) {
        for (const [idx, val] of d) {
          if (typeof val === 'number') e[idx] = b[idx] + val;
          else { const off = idx * val.length; for (let c = 0; c < val.length; c++) e[off + c] = b[off + c] + val[c]; }
        }
      } else {
        for (let i = 0; i < e.length; i++) e[i] = b[i] + d[i];
      }
      out[k] = e;
    }
    this._effCache = out;
    return out;
  }

  /** 交易式更新主權重：只有變動模式可用；candidate 由呼叫端用訓練步驟產生。 */
  commit(candidate, { reason, gate, touchedMask } = {}) {
    if (this.mode !== MODES.MUTABLE) throw err('WEIGHTS_FROZEN', `目前是「${this.mode}」模式，不能改寫主權重`);
    if (this.activeOverlay) throw err('OVERLAY_ACTIVE', '有疊加層時不能改寫主權重，請先移除');
    if (gate && !gate.pass) {
      this.log.push({ at: new Date().toISOString(), event: 'rollback', reason: gate.reason, gate });
      return { committed: false, sha256: this.fingerprint(), gate };
    }
    const before = this.fingerprint();
    for (const [k, v] of Object.entries(candidate)) {
      if (!this.base[k]) throw err('UNKNOWN_GROUP', k);
      if (v.length !== this.base[k].length) throw err('SHAPE', k);
      this.base[k] = Float64Array.from(v);
      const m = touchedMask?.[k];
      if (m) for (let i = 0; i < m.length; i++) if (m[i]) this.touched[k][i] = 1;
    }
    const after = this.fingerprint();
    const v = { version: this.versions.length, sha256: after, parent_sha256: before, reason, gate: gate || null, at: new Date().toISOString() };
    this.versions.push(v);
    this.snapshots.set(v.version, cloneGroups(this.base));
    this.log.push({ at: v.at, event: 'commit', version: v.version, before, after, reason });
    return { committed: true, sha256: after, version: v.version, gate };
  }

  /** 註冊任務專用疊加層。deltas: { group: Float64Array | Map<index, value> }。 */
  addOverlay(taskId, deltas, info = {}) {
    if (this.overlays.has(taskId)) throw err('OVERLAY_EXISTS', taskId);
    for (const [k, d] of Object.entries(deltas)) {
      if (!this.base[k]) throw err('UNKNOWN_GROUP', k);
      if (!(d instanceof Map) && d.length !== this.base[k].length) throw err('SHAPE', k);
    }
    this.overlays.set(taskId, { deltas, info, created_at: new Date().toISOString(), base_sha256: this.fingerprint() });
    this.log.push({ at: new Date().toISOString(), event: 'add_overlay', taskId, bytes: overlayBytes(deltas) });
  }

  applyOverlay(taskId) {
    if (this.mode !== MODES.ON_DEMAND) throw err('MODE', '必須先切到應需求變動模式');
    const ov = this.overlays.get(taskId);
    if (!ov) throw err('NO_OVERLAY', taskId);
    if (ov.base_sha256 !== this.fingerprint()) throw err('OVERLAY_STALE', '主權重已改變，疊加層對應的基底不同');
    const shaBefore = this.fingerprint();
    this.activeOverlay = taskId;
    this._effCache = null;
    this.log.push({ at: new Date().toISOString(), event: 'apply_overlay', taskId, base_sha256: shaBefore });
    return { taskId, base_sha256: shaBefore, effective_sha256: fingerprintGroups(this.effective()) };
  }

  /** 移除疊加層並驗證主權重逐位元未變。 */
  removeOverlay() {
    const taskId = this.activeOverlay;
    const shaWith = this.fingerprint();
    this.activeOverlay = null;
    this._effCache = null;
    const restored = fingerprintGroups(this.effective());
    const check = { taskId, base_sha256_during: shaWith, effective_sha256_after_restore: restored, bit_exact: restored === shaWith };
    this.log.push({ at: new Date().toISOString(), event: 'remove_overlay', ...check });
    if (!check.bit_exact) throw err('RESTORE_MISMATCH', '還原後權重與主權重不一致');
    return check;
  }

  overlayBytes(taskId) { const o = this.overlays.get(taskId); return o ? overlayBytes(o.deltas) : 0; }

  /** 回到先前版本（使用 commit 時保存的快照），並驗證指紋。 */
  rollbackTo(version) {
    if (this.mode !== MODES.MUTABLE) throw err('WEIGHTS_FROZEN', '只有變動模式可以回滾主權重');
    const snap = this.snapshots.get(version);
    if (!snap) throw err('NO_SNAPSHOT', `沒有版本 ${version} 的快照`);
    for (const [k, v] of Object.entries(snap)) this.base[k] = Float64Array.from(v);
    const sha = this.fingerprint();
    const expected = this.versions.find((x) => x.version === version)?.sha256;
    if (sha !== expected) throw err('RESTORE_MISMATCH', '回滾後指紋不符');
    this.log.push({ at: new Date().toISOString(), event: 'rollback_to', version, sha256: sha });
    return { version, sha256: sha, bit_exact: true };
  }

  toJSON() {
    return {
      format: 'adaptive-weights-v1',
      meta: this.meta,
      groups: Object.fromEntries(Object.entries(this.base).map(([k, v]) => [k, Array.from(v)])),
      sha256: this.fingerprint(),
      versions: this.versions
    };
  }

  static fromJSON(doc) {
    if (doc.format !== 'adaptive-weights-v1') throw err('FORMAT', '不是 adaptive-weights-v1');
    const s = new WeightStore(Object.fromEntries(Object.entries(doc.groups).map(([k, v]) => [k, Float64Array.from(v)])), doc.meta);
    if (s.fingerprint() !== doc.sha256) throw err('SHA_MISMATCH', '權重檔雜湊不符');
    s.versions = doc.versions;
    return s;
  }
}

function cloneGroups(g) { return Object.fromEntries(Object.entries(g).map(([k, v]) => [k, Float64Array.from(v)])); }

export function overlayBytes(deltas) {
  let n = 0;
  for (const d of Object.values(deltas)) {
    if (d instanceof Map) for (const v of d.values()) n += typeof v === 'number' ? 12 : 4 + v.byteLength;
    else n += d.byteLength;
  }
  return n;
}
