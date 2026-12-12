/**
 * 天衡｜i2403（按機關別）／i2404（按地區別）× 稅目 × 月份 細表異常偵測（確定性規則、零成本、無模型）。
 * 全部輸出為「待查核線索」，不是違法、舞弊或稅務違規判定。官方「－」無數值格不參與任何計算，也絕不當 0。
 */
import { verificationLines, stripGuesses } from './tax-lead-verify.mjs';
import { CAL, GENERIC, FOCUS_ITEMS, LABEL } from './tax-monthly-anomaly.mjs';
export { FOCUS_ITEMS, LABEL };
export const DATASETS = {
  i2403: { id: 'MOF-I2403-AGENCY-ITEM-MONTHLY-110-115', dim: '機關別', raw: './data/national-audit/tax-monthly-finer-110-115/raw/i2403_11001_11511.csv', sha: '0800a59c9daaccf6302496628d2c939921a51c95600af0cc376db8d4f95e922a', cells: 140438, numeric: 30859, dash: 109579 },
  i2404: { id: 'MOF-I2404-REGION-ITEM-MONTHLY-110-115', dim: '地區別', raw: './data/national-audit/tax-monthly-finer-110-115/raw/i2404_11001_11511.csv', sha: '2b7286aa6220c3e1c564da8278fcb1406528aeabc9526a3038d901b7d58c11b7', cells: 97980, numeric: 50115, dash: 47865 }
};
const TOP_AGENCY = ['財政部所屬機關', '省稅務局', '直轄市及縣(市)稽徵機關'];
const ym = (y, m) => y * 12 + (m - 1);
const median = (a) => { const s = [...a].sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
const mad = (a) => { const md = median(a); return median(a.map((x) => Math.abs(x - md))); };
const pct = (a, b) => (b === 0 || b == null ? null : (a - b) / Math.abs(b));
export const fmt = (n) => (n == null ? '－' : Math.round(n).toLocaleString('en-US'));
const fp = (p) => (p == null || !isFinite(p) ? '—' : (p * 100).toFixed(1) + '%');

/** 解析財政部 CSV（含 BOM、雙引號）。「－」→ v:null（無數值），其餘必須是整數，否則丟錯，不靜默略過。 */
export function parseFinerCsv(text, dataset) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const split = (l) => { const o = []; let c = '', q = false; for (let i = 0; i < l.length; i++) { const ch = l[i]; if (q) { if (ch === '"') { if (l[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch; } else if (ch === '"') q = true; else if (ch === ',') { o.push(c); c = ''; } else c += ch; } o.push(c); return o; };
  const head = split(lines[0]); const cols = head.slice(1); const rows = [];
  for (let ln = 2; ln <= lines.length; ln++) {
    const l = lines[ln - 1]; if (!l.trim()) continue;
    const f = split(l); const m = /^(\d{3})年\s*(\d{1,2})月\/\s*(.+)$/.exec(f[0].trim());
    if (!m) throw new Error('第' + ln + '列標籤無法解析：' + f[0]);
    if (f.length !== head.length) throw new Error('第' + ln + '列欄數不符');
    cols.forEach((c, i) => { const s = f[i + 1].trim(); let v; if (s === '－' || s === '-' || s === '') v = null; else if (/^-?\d+$/.test(s)) v = Number(s); else throw new Error('第' + ln + '列第' + (i + 2) + '欄無法解析：' + s); rows.push({ ds: dataset, y: +m[1], m: +m[2], item: m[3].trim(), col: c, v, line: ln, ci: i + 2, original: s }); });
  }
  return { columns: cols, rows };
}
const key = (r) => r.y + '|' + r.m + '|' + r.item + '|' + r.col;
export function buildIdx(rows) {
  const by = new Map(), series = new Map();
  for (const r of rows) { by.set(key(r), r); if (r.v !== null) { const k = r.item + '|' + r.col; if (!series.has(k)) series.set(k, []); series.get(k).push(r); } }
  for (const a of series.values()) a.sort((p, q) => ym(p.y, p.m) - ym(q.y, q.m));
  return { by, series, get: (y, m, item, col) => by.get(y + '|' + m + '|' + item + '|' + col) };
}
export function sumIgnoringNoValue(list) { return list.reduce((t, r) => t + (r.v === null || r.v === undefined ? 0 : r.v), 0); }

/* ---- 勾稽：總計欄 vs 加總（機關：三大類；地區：各縣市） ---- */
export function reconcileFiner(rows, dataset, tol = 3) {
  const idx = buildIdx(rows); const cols = [...new Set(rows.map((r) => r.col))]; const out = [];
  const parts = dataset === 'i2403' ? TOP_AGENCY : cols.filter((c) => c !== '總計');
  const keys = new Set(rows.map((r) => r.y + '|' + r.m + '|' + r.item));
  for (const k of keys) {
    const [y, m, item] = k.split('|'); const tot = idx.get(+y, +m, item, '總計'); if (!tot || tot.v === null) continue;
    const ch = parts.map((c) => idx.get(+y, +m, item, c)).filter((r) => r && r.v !== null);
    if (!ch.length) continue;
    const s = sumIgnoringNoValue(ch); const d = tot.v - s;
    out.push({ y: +y, m: +m, item, total: tot.v, sum: s, difference: d, abs: Math.abs(d), status: d === 0 ? 'EXACT' : Math.abs(d) <= tol ? 'ROUNDING' : 'BREAK', parts: ch.length, row: tot });
  }
  return out;
}
/* ---- 跨表：細表「總計」欄 vs i2401 同稅目 ---- */
const ALIAS = { '房地合一稅': '房地合一稅合計', '合計': '房地合一稅合計' };
export function crossCheckI2401(rows, i2401Rows, tol = 0) {
  const base = new Map(); for (const r of i2401Rows) if (r.v !== null) base.set(r.y + '|' + r.m + '|' + r.item, r);
  const out = [];
  for (const r of rows) {
    if (r.col !== '總計' || r.v === null) continue;
    const name = ALIAS[r.item] || r.item; const b = base.get(r.y + '|' + r.m + '|' + name);
    if (!b) { out.push({ y: r.y, m: r.m, item: r.item, status: 'NO_I2401_COUNTERPART', detail: 'i2401 沒有同名稅目（可能為細表獨有，例如附徵）', fine: r.v }); continue; }
    const d = r.v - b.v; if (Math.abs(d) > tol) out.push({ y: r.y, m: r.m, item: r.item, status: 'MISMATCH', fine: r.v, i2401: b.v, difference: d, trace_i2401: { line: b.line, col: b.col } });
  }
  return out;
}
export function crossCheckTables(r2403, r2404) {
  const b = new Map(); for (const r of r2404) if (r.col === '總計' && r.v !== null) b.set(r.y + '|' + r.m + '|' + r.item, r.v);
  const out = []; for (const r of r2403) { if (r.col !== '總計' || r.v === null) continue; const v = b.get(r.y + '|' + r.m + '|' + r.item); if (v !== undefined && v !== r.v) out.push({ y: r.y, m: r.m, item: r.item, i2403: r.v, i2404: v, difference: r.v - v }); }
  return out;
}

/* ---- 異常偵測：每個 (月, 稅目, 機關/縣市) ---- */
function why(r, fired, ctx) {
  const h = []; const c = CAL[r.item];
  if (c && (c[r.m] || c[0])) h.push('申報／開徵期效應：' + (c[r.m] || c[0]));
  if (GENERIC[r.item]) h.push('可能原因（待查證）：' + GENERIC[r.item]);
  if (ctx.shift) h.push('稅款跨月移動：' + ctx.shift);
  if (ctx.baseAnomalous) h.push('基期效應：去年同月本身已偏離常態（z=' + ctx.baseZ.toFixed(1) + '），變動可能主要來自基期');
  if (/改制/.test(r.col)) h.push('欄位名稱含「改制前／後」，可能是行政區域改制造成欄位之間轉換（待查證當年公告）');
  if (ctx.nationalMove) h.push('全國同稅目同月也有明顯變動（' + ctx.nationalMove + '），較可能是全國性因素而非單一機關／縣市');
  else if (fired.some((f) => f.id === 'share')) h.push('只有此機關／縣市偏離、全國同稅目並無同等變動：可能與個別大額案件、徵收分配或入帳時點有關（待查證，需調閱該機關當月明細）');
  if (fired.some((f) => f.id === 'sign') && r.v < 0) h.push('負數通常代表當月退稅大於徵收（待查證退稅明細）');
  if (fired.some((f) => f.id === 'appear')) h.push('此欄位前後月份多為無數值，突然出現數值，可能是分類或欄位新增（待查證）');
  if (!h.length) h.push('可能原因（待查證）：尚無已知申報期解釋，需調閱當月徵收明細');
  return h;
}
export function detectFiner(rows, dataset, opt = {}) {
  const idx = buildIdx(rows); const out = [];
  const years = [...new Set(rows.map((r) => r.y))];
  const grand = (y, m) => { const r = idx.get(y, m, '總計', '總計'); return r && r.v !== null ? r.v : null; };
  const same = (item, col, m, ex) => years.filter((y) => y !== ex).map((y) => idx.get(y, m, item, col)).filter((r) => r && r.v !== null).map((r) => r.v);
  const z = (peers, v) => { if (peers.length < 3) return null; const md = median(peers); const s = Math.max(1.4826 * mad(peers), Math.abs(md) * 0.05, 1); return { z: (v - md) / s, median: md, n: peers.length }; };
  for (const [k, series] of idx.series) {
    const [item, col] = k.split('|'); if (col === '總計') continue;
    for (let i = 0; i < series.length; i++) {
      const r = series[i]; const fired = [];
      const g = grand(r.y, r.m); const natRow = idx.get(r.y, r.m, item, '總計'); const nat = natRow && natRow.v !== null ? natRow.v : null;
      const material = (g ? Math.max(Math.abs(r.v), 0) / g : 1) >= (opt.materialShare ?? 0.0005);
      const py = idx.get(r.y - 1, r.m, item, col); let yoy = null;
      if (py && py.v !== null) { yoy = { base: py.v, diff: r.v - py.v, p: pct(r.v, py.v) }; if (yoy.p !== null && Math.abs(yoy.p) >= 0.5 && Math.abs(yoy.diff) >= (g ? g * 0.0005 : 0)) fired.push({ id: 'yoy', name: '同月年增異常', detail: '去年同月 ' + fmt(py.v) + ' 千元，差 ' + fmt(yoy.diff) + ' 千元（' + fp(yoy.p) + '）', weight: Math.min(3, Math.abs(yoy.p)) }); }
      const sz = z(same(item, col, r.m, r.y), r.v);
      if (sz && Math.abs(sz.z) >= 3.5 && Math.abs(r.v - sz.median) >= (g ? g * 0.0005 : 0)) fired.push({ id: 'seasonal', name: '季節基準偏離', detail: '同月其他 ' + sz.n + ' 年中位數 ' + fmt(sz.median) + ' 千元，穩健 z=' + sz.z.toFixed(1), weight: Math.min(4, Math.abs(sz.z) / 3.5) });
      const prev = idx.get(r.m === 1 ? r.y - 1 : r.y, r.m === 1 ? 12 : r.m - 1, item, col);
      if (prev && prev.v !== null && prev.v > 0 && r.v > 0) {
        const lr = Math.log(r.v / prev.v);
        const peers = years.filter((y) => y !== r.y).map((y) => { const a = idx.get(y, r.m, item, col), b = r.m === 1 ? idx.get(y - 1, 12, item, col) : idx.get(y, r.m - 1, item, col); return a && b && a.v > 0 && b.v > 0 ? Math.log(a.v / b.v) : null; }).filter((x) => x !== null);
        if (peers.length >= 3) { const md = median(peers); const s = Math.max(1.4826 * mad(peers), 0.1); const zz = (lr - md) / s; if (Math.abs(zz) >= 3.5 && Math.abs(lr - md) >= Math.log(2) && Math.abs(r.v - prev.v) >= (g ? g * 0.0005 : 0)) fired.push({ id: 'mom', name: '月增率異常', detail: '本月/上月 ' + Math.exp(lr).toFixed(2) + ' 倍，同月常態 ' + Math.exp(md).toFixed(2) + ' 倍，z=' + zz.toFixed(1), weight: Math.min(3, Math.abs(zz) / 3.5) }); }
      }
      if (nat && nat !== 0) {
        const share = r.v / nat; const peers = years.filter((y) => y !== r.y).map((y) => { const a = idx.get(y, r.m, item, col), t = idx.get(y, r.m, item, '總計'); return a && a.v !== null && t && t.v ? a.v / t.v : null; }).filter((x) => x !== null);
        if (peers.length >= 3) { const md = median(peers); const s = Math.max(1.4826 * mad(peers), 0.01); const zz = (share - md) / s; if (Math.abs(zz) >= 3.5 && Math.abs(share - md) >= 0.1) fired.push({ id: 'share', name: '占全國同稅目比重移動', detail: '本月占全國此稅目 ' + (share * 100).toFixed(1) + '%，同月常態 ' + (md * 100).toFixed(1) + '%（z=' + zz.toFixed(1) + '）', weight: Math.min(3, Math.abs(zz) / 3.5) }); }
      }
      if (r.v < 0) { const pos = series.filter((x) => x.v > 0).length / series.length; if (pos >= 0.85) fired.push({ id: 'sign', name: '罕見負數', detail: '此組合 ' + Math.round(pos * 100) + '% 月份為正，本月 ' + fmt(r.v) + ' 千元', weight: 2 }); }
      // 突然有數值：前 3 個月與後 3 個月皆無數值（在序列內為孤立點）
      const gaps = [-3, -2, -1, 1, 2, 3].map((d) => { const t = ym(r.y, r.m) + d; return idx.get(Math.floor(t / 12), (t % 12) + 1, item, col); }).filter((x) => x && x.v === null).length;
      if (gaps >= 5 && Math.abs(r.v) > 0) fired.push({ id: 'appear', name: '孤立出現的數值', detail: '前後 3 個月幾乎都是「－」，本月才有 ' + fmt(r.v) + ' 千元', weight: 1.5 });
      if (!fired.length) continue;
      const pz = py && py.v !== null ? z(same(item, col, py.m, py.y), py.v) : null;
      let nationalMove = null;
      if (nat !== null) { const pn = idx.get(r.y - 1, r.m, item, '總計'); if (pn && pn.v) { const np = pct(nat, pn.v); if (np !== null && Math.abs(np) >= 0.5) nationalMove = '全國同稅目年增 ' + fp(np); } }
      let shift = null;
      if (yoy && yoy.p !== null && Math.abs(yoy.p) >= 0.5) for (const dm of [-1, 1]) { const t = ym(r.y, r.m) + dm; const y2 = Math.floor(t / 12), m2 = (t % 12) + 1; const a = idx.get(y2, m2, item, col), b = idx.get(y2 - 1, m2, item, col); if (!a || !b || a.v === null || b.v === null) continue; const s1 = r.v + a.v, s0 = py.v + b.v, sp = pct(s1, s0); if (sp !== null && Math.abs(sp) < 0.25 && Math.sign(a.v - b.v) !== Math.sign(r.v - py.v)) { shift = r.m + ' 月與 ' + m2 + ' 月合計 ' + fmt(s1) + ' 千元，去年同兩月 ' + fmt(s0) + ' 千元，只差 ' + fp(sp) + '，主要是稅款在兩個月之間移動'; break; } }
      const ctx = { baseAnomalous: !!(pz && Math.abs(pz.z) >= 3.5), baseZ: pz ? pz.z : 0, shift, nationalMove };
      const raw = fired.reduce((t, f) => t + f.weight, 0) * (material ? 1 : 0.3);
      const score = Math.round(Math.min(100, raw * 7 * (shift ? 0.6 : 1) * (nationalMove ? 0.7 : 1)));
      const basis = sz ? { kind: '同月其他年度中位數', value: sz.median } : yoy ? { kind: '去年同月', value: yoy.base } : null;
      out.push({ label: LABEL, dataset, year_roc: r.y, year_ad: r.y + 1911, month: r.m, tax_item: item, unit_name: col, value_thousand: r.v, detectors: fired, detector_count: fired.length, score, severity: score >= 60 ? '高' : score >= 30 ? '中' : '低', material, baseline: basis, difference_thousand: basis ? r.v - basis.value : null, change_pct: basis ? pct(r.v, basis.value) : null, hypotheses: why(r, fired, ctx), timing_shift: shift, national_move: nationalMove, trace: { id: r.id || null, file: dataset + '_11001_11511.csv', csv_line: r.line, csv_column: r.ci, original_value: r.original, sha256: DATASETS[dataset].sha } });
    }
  }
  return out.sort((a, b) => b.score - a.score || Math.abs(b.difference_thousand || 0) - Math.abs(a.difference_thousand || 0));
}
export function focusFiner(an, items = FOCUS_ITEMS) { const s = new Set(items); return an.filter((a) => s.has(a.tax_item)); }
export function finerReport(an, recon, cross, top = 10) {
  const L = ['# 天衡｜機關別／縣市別 稅收逐月異常分析', '', '> 全部為' + LABEL + '。', ''];
  an.slice(0, top).forEach((a, i) => { L.push('## ' + (i + 1) + '. ' + a.year_roc + ' 年 ' + a.month + ' 月｜' + a.tax_item + '｜' + a.unit_name + '｜' + fmt(a.value_thousand) + ' 千元｜' + a.severity + '（' + a.score + '）'); L.push('- 比較基準：' + (a.baseline ? a.baseline.kind + ' ' + fmt(a.baseline.value) + ' 千元' : '—') + '；差異 ' + fmt(a.difference_thousand) + ' 千元；變動 ' + fp(a.change_pct)); a.detectors.forEach((d) => L.push('- 偵測器【' + d.name + '】' + d.detail)); if (a.verification) verificationLines(a.verification).forEach((l) => L.push('- ' + l)); stripGuesses(a.hypotheses, a.verification).forEach((h) => L.push('- ' + h)); L.push('- 來源追溯：' + a.trace.file + ' 第 ' + a.trace.csv_line + ' 列第 ' + a.trace.csv_column + ' 欄，原始值「' + a.trace.original_value + '」，SHA-256 ' + a.trace.sha256 + (a.trace.id ? '，後端列 ' + a.trace.id : '')); L.push(''); });
  if (recon) L.push('## 勾稽', '- 總計欄與加總：完全相等 ' + recon.filter((x) => x.status === 'EXACT').length + '，四捨五入內差 ' + recon.filter((x) => x.status === 'ROUNDING').length + '，不符 ' + recon.filter((x) => x.status === 'BREAK').length, '');
  if (cross) L.push('## 與 i2401 跨表', '- 不一致 ' + cross.filter((x) => x.status === 'MISMATCH').length + '；i2401 無對應 ' + cross.filter((x) => x.status === 'NO_I2401_COUNTERPART').length, '');
  return L.join('\n');
}
