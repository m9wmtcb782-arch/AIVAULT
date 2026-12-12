/**
 * 天衡｜全國稅收逐月逐筆異常偵測引擎（確定性、零成本、不呼叫任何模型或付費 API）
 * 資料：財政部 i2401《整體實徵淨額－按稅目別分（會計年度別，按月）》110/01 起，單位千元。
 * 輸出全部是「待查核線索」，不是違法、舞弊或稅務違規的判定。
 */
import { verificationLines, stripGuesses } from './tax-lead-verify.mjs';
export const DATASET_ID = 'MOF-I2401-ACCT-MONTHLY-110-115';
/** 開發者指定的 11 個重點稅目（預設焦點；其他稅目仍可查） */
export const FOCUS_ITEMS = ['綜合所得稅', '營利事業所得稅', '營業稅', '遺產稅', '贈與稅', '貨物稅', '菸酒稅', '證券交易稅', '期貨交易稅', '關稅', '特種貨物及勞務稅'];
export function focusOnly(anoms, items = FOCUS_ITEMS) { const set = new Set(items); return anoms.filter((a) => set.has(a.tax_item)); }
export const LABEL = '待查核線索（統計異常，非違法或舞弊判定）';

/** 後端列（tax_audit_datasets）或 repo 解析檔列 → 統一格式 */
export function normalizeRow(r) {
  const m = r.metadata || r;
  const v = r.collected_amount !== undefined ? r.collected_amount : (m.amount_thousand !== undefined ? m.amount_thousand : r.v);
  return {
    id: r.id, y: Number(m.roc_year ?? r.y), m: Number(m.month ?? r.m), item: r.tax_type || m.tax_item || r.item,
    v: v === null || v === undefined || v === '' ? null : Number(v),
    parent: m.parent ?? r.parent ?? null, level: Number(m.level ?? r.level ?? 0), memo: Boolean(m.is_memo_item ?? r.memo),
    line: Number(m.csv_line ?? r.ln ?? r.csv_line), col: Number(m.csv_column ?? r.col ?? r.csv_column),
    quality: m.quality_status || r.qs || r.quality_status || null, original: m.original_value ?? r.original_value ?? null,
    sha: m.source_sha256 || r.source_hash || null, file: m.source_file || null, url: r.source_url || null, recon_note: m.recon_note || r.recon_note || null
  };
}

const ym = (y, m) => y * 12 + (m - 1);
const median = (a) => { const s = [...a].sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
const mad = (a) => { const md = median(a); return median(a.map((x) => Math.abs(x - md))); };
const pct = (a, b) => (b === 0 || b === null || b === undefined ? null : (a - b) / Math.abs(b));
const fmt = (n) => (n === null || n === undefined ? '—' : Math.round(n).toLocaleString('en-US'));
const fp = (p) => (p === null || p === undefined || !isFinite(p) ? '—' : (p * 100).toFixed(1) + '%');

export function buildIndex(rows) {
  const by = new Map(); const items = new Map();
  for (const r of rows) { by.set(r.y + '|' + r.m + '|' + r.item, r); if (!items.has(r.item)) items.set(r.item, []); items.get(r.item).push(r); }
  for (const a of items.values()) a.sort((p, q) => ym(p.y, p.m) - ym(q.y, q.m));
  const periods = [...new Set(rows.map((r) => ym(r.y, r.m)))].sort((a, b) => a - b);
  return { by, items, periods, get: (y, m, item) => by.get(y + '|' + m + '|' + item) };
}

/* ---------- 查詢 ---------- */
export function query(rows, { year, month, item } = {}) {
  return rows.filter((r) => (year == null || r.y === Number(year)) && (month == null || r.m === Number(month)) && (item == null || r.item === item));
}
export function sameMonthAcrossYears(rows, month, item) { return query(rows, { month, item }).sort((a, b) => a.y - b.y); }
export function sameYearAcrossMonths(rows, year, item) { return query(rows, { year, item }).sort((a, b) => a.m - b.m); }
export function trend(rows, item) {
  const s = query(rows, { item }).filter((r) => r.v !== null).sort((a, b) => ym(a.y, a.m) - ym(b.y, b.m));
  const out = [];
  for (let i = 11; i < s.length; i++) {
    const w = s.slice(i - 11, i + 1); if (ym(w[11].y, w[11].m) - ym(w[0].y, w[0].m) !== 11) continue;
    out.push({ y: s[i].y, m: s[i].m, ttm_thousand: w.reduce((t, r) => t + r.v, 0) });
  }
  return out;
}
/** 總計 = 各第一層稅目合計；小計 = 子項合計。差額照官方原表列出，不調整。 */
export function reconcile(rows) {
  const idx = buildIndex(rows); const out = [];
  const kids = new Map();
  for (const r of rows) { if (!r.parent || r.parent === '房地合一稅') continue; /* 「房地合一稅」欄在官方表為群組標題（值為 0 或－），不是子項合計 */ const k = r.y + '|' + r.m + '|' + r.parent; if (!kids.has(k)) kids.set(k, []); kids.get(k).push(r); }
  for (const [k, ch] of kids) {
    const [y, m, p] = k.split('|'); const pr = idx.get(Number(y), Number(m), p);
    if (!pr || pr.v === null || ch.every((c) => c.v === null)) continue;
    const sum = ch.reduce((t, c) => t + (c.v || 0), 0);
    out.push({ y: Number(y), m: Number(m), parent: p, parent_value: pr.v, children_sum: sum, difference: pr.v - sum, children: ch.length, ok: pr.v === sum, row: pr });
  }
  return out.sort((a, b) => ym(a.y, a.m) - ym(b.y, b.m));
}

/* ---------- 偵測器 ---------- */
export const CAL = {
  '綜合所得稅': { 7: '若當年申報或繳納期延後，稅款入帳可能落在 7 月（待查證當年公告）', 5: '5 月為綜合所得稅結算申報繳納期（一般稅務行事曆；當年是否延長申報期待查證）', 6: '若當年申報期延長至 6 月，稅款會由 5 月移到 6 月（待查證當年公告）' },
  '營利事業所得稅': { 7: '若當年結算申報或繳納期延後，稅款入帳可能落在 7 月（待查證當年公告）', 5: '5 月為營利事業所得稅結算申報期（一般稅務行事曆，待查證）', 9: '9 月為營利事業所得稅暫繳申報期（一般稅務行事曆，待查證）', 6: '結算申報期若延長，部分稅款可能落在 6 月（待查證）' },
  '所得稅小計': { 5: '5 月所得稅結算申報季（待查證）', 9: '9 月營所稅暫繳（待查證）', 7: '若當年結算申報或繳納期延後，稅款入帳可能落在 7 月（待查證當年公告）' },
  '房屋稅': { 5: '房屋稅通常於 5 月開徵（一般稅務行事曆，待查證）' },
  '地價稅': { 11: '地價稅通常於 11 月開徵（一般稅務行事曆，待查證）' },
  '土地稅小計': { 11: '11 月地價稅開徵（待查證）' },
  '使用牌照稅': { 4: '使用牌照稅通常於 4 月開徵（一般稅務行事曆，待查證）' },
  '營業稅': { 0: '營業稅為兩個月一期、於單月申報繳納，雙月常因退稅呈負數或偏低（待查證）' },
  '營業稅(未指定用途)': { 0: '營業稅單月申報、雙月退稅的節奏（待查證）' }
};
export const GENERIC = {
  '證券交易稅': '證券交易稅隨股市成交值變動（需以證交所成交值查證）', '期貨交易稅': '期貨交易稅隨期貨成交量變動（待查證）',
  '遺產稅': '遺產稅易受少數大額案件影響（待查證個案）', '贈與稅': '贈與稅易受少數大額案件影響（待查證）', '遺產及贈與稅': '遺贈稅易受大額個案影響（待查證）',
  '土地增值稅': '土地增值稅隨不動產移轉量與公告現值變動（待查證）', '契稅': '契稅隨不動產移轉量變動（待查證）',
  '關稅': '關稅隨進口值與匯率變動（待查證）', '貨物稅': '貨物稅隨車輛等應稅貨物出廠量變動（待查證）',
  '菸稅': '菸品出廠量可能在稅率或健康福利捐調整前後提前或延後（待查證）', '健康福利捐': '與菸品出廠量連動（待查證）'
};
function hypotheses(r, fired, ctx) {
  const h = [];
  const c = CAL[r.item] || (r.parent && CAL[r.parent]);
  if (c && (c[r.m] || c[0])) h.push('申報／開徵期效應：' + (c[r.m] || c[0]));
  if (GENERIC[r.item]) h.push('可能原因（待查證）：' + GENERIC[r.item]);
  if (ctx.shift) h.push('申報／繳納期跨月移動：' + ctx.shift);
  if (ctx.baseAnomalous) h.push('基期效應：去年同月本身偏離常態（去年同月穩健 z=' + ctx.baseZ.toFixed(1) + '），今年比較出的變動可能主要來自基期');
  if (fired.some((f) => f.id === 'recon')) h.push('資料問題：官方原表該月總計與子項合計不一致（' + (r.recon_note || '') + '），可能為四捨五入或後續調整，需向財政部查證');
  if (fired.some((f) => f.id === 'scale')) h.push('資料問題：數值約為常態的 1000 倍或千分之一，需檢查單位或抄錄');
  if (fired.some((f) => f.id === 'sign') && r.v < 0) h.push('負數通常代表當月退稅大於徵收（待查證退稅明細）');
  if (fired.some((f) => f.id === 'level')) h.push('結構性變化：可能有稅制、稅率、分類或徵收方式改變；未取得官方公告前不認定原因');
  if (!h.length) h.push('可能原因（待查證）：尚無已知申報期解釋，需調閱當月徵收明細');
  return h;
}

export function detectAnomalies(rawRows, opt = {}) {
  const rows = rawRows.filter((r) => r && r.item);
  const idx = buildIndex(rows); const out = [];
  const totals = new Map(); for (const r of rows) if (r.item === '總計' && r.v !== null) totals.set(r.y + '|' + r.m, r.v);
  const recon = reconcile(rows).filter((x) => !x.ok);
  const reconKey = new Set(recon.map((x) => x.y + '|' + x.m + '|' + x.parent));
  const years = [...new Set(rows.map((r) => r.y))];
  const sameMonthZ = (item, y, m, val) => {
    const peers = years.filter((yy) => yy !== y).map((yy) => idx.get(yy, m, item)).filter((p) => p && p.v !== null).map((p) => p.v);
    if (peers.length < 3) return null;
    const md = median(peers); const s = 1.4826 * mad(peers); const scale = Math.max(s, Math.abs(md) * 0.05, 1);
    return { z: (val - md) / scale, median: md, n: peers.length };
  };
  for (const [item, series] of idx.items) {
    const vals = series.filter((r) => r.v !== null);
    const posShare = vals.length ? vals.filter((r) => r.v > 0).length / vals.length : 0;
    // 結構斷點（每個稅目最多一個）
    let level = null;
    for (let i = 12; i + 6 <= series.length; i++) {
      const before = series.slice(i - 12, i).filter((r) => r.v !== null).map((r) => r.v);
      const after = series.slice(i, i + 6).filter((r) => r.v !== null).map((r) => r.v);
      if (before.length < 10 || after.length < 5) continue;
      const mb = median(before), ma = median(after); const s = Math.max(1.4826 * mad(before), Math.abs(mb) * 0.05, 1);
      const z = (ma - mb) / s; const p = pct(ma, mb);
      if (Math.abs(z) >= 4 && p !== null && Math.abs(p) >= 0.5 && (!level || Math.abs(z) > Math.abs(level.z))) level = { row: series[i], z, mb, ma, p };
    }
    for (let i = 0; i < series.length; i++) {
      const r = series[i]; const fired = [];
      const prev = i > 0 ? series[i - 1] : null;
      if (r.v === null) {
        if (prev && prev.v !== null && Math.abs(prev.v) > 0 && vals.length > 12) fired.push({ id: 'sudden_dash', name: '突然無數值', detail: '上月 ' + fmt(prev.v) + ' 千元，本月官方表為「－」', weight: 1 });
        if (fired.length) out.push(pack(r, fired, {}, null)); continue;
      }
      const tot = totals.get(r.y + '|' + r.m) || null;
      const material = tot ? Math.abs(r.v) / tot >= (opt.materialShare ?? 0.0005) : true;
      // (1) 同月年增
      const py = idx.get(r.y - 1, r.m, item); let yoy = null;
      if (py && py.v !== null) { yoy = { base: py.v, diff: r.v - py.v, p: pct(r.v, py.v) }; if (yoy.p !== null && Math.abs(yoy.p) >= 0.5 && Math.abs(yoy.diff) >= (tot ? tot * 0.002 : 0)) fired.push({ id: 'yoy', name: '同月年增異常', detail: '去年同月 ' + fmt(py.v) + ' 千元，差 ' + fmt(yoy.diff) + ' 千元（' + fp(yoy.p) + '）', weight: Math.min(3, Math.abs(yoy.p)) }); }
      // (2) 季節基準穩健 z（同月其他年度中位數 + MAD）
      const sz = sameMonthZ(item, r.y, r.m, r.v);
      if (sz && Math.abs(sz.z) >= 3.5) fired.push({ id: 'seasonal', name: '季節基準偏離', detail: '同月其他 ' + sz.n + ' 年中位數 ' + fmt(sz.median) + ' 千元，穩健 z=' + sz.z.toFixed(1), weight: Math.min(4, Math.abs(sz.z) / 3.5) });
      // (3) 月增率 vs 常態季節月增率
      if (prev && prev.v > 0 && r.v > 0) {
        const lr = Math.log(r.v / prev.v);
        const peers = years.filter((yy) => yy !== r.y).map((yy) => { const a = idx.get(yy, r.m, item); const b = r.m === 1 ? idx.get(yy - 1, 12, item) : idx.get(yy, r.m - 1, item); return a && b && a.v > 0 && b.v > 0 ? Math.log(a.v / b.v) : null; }).filter((x) => x !== null);
        if (peers.length >= 3) { const md = median(peers); const s = Math.max(1.4826 * mad(peers), 0.1); const z = (lr - md) / s; if (Math.abs(z) >= 3.5 && Math.abs(lr - md) >= Math.log(1.5)) fired.push({ id: 'mom', name: '月增率異常', detail: '本月/上月 ' + Math.exp(lr).toFixed(2) + ' 倍，常態 ' + Math.exp(md).toFixed(2) + ' 倍，z=' + z.toFixed(1), weight: Math.min(3, Math.abs(z) / 3.5) }); }
      }
      // (4) 累計年增
      let ytd = 0, pytd = 0, okYtd = true;
      for (let mm = 1; mm <= r.m; mm++) { const a = idx.get(r.y, mm, item), b = idx.get(r.y - 1, mm, item); if (!a || !b) { okYtd = false; break; } ytd += a.v || 0; pytd += b.v || 0; }
      const yp = okYtd ? pct(ytd, pytd) : null;
      if (yp !== null && r.m >= 3 && Math.abs(yp) >= 0.3 && Math.abs(ytd - pytd) >= (tot ? tot * 0.005 : 0)) fired.push({ id: 'ytd', name: '累計年增異常', detail: '1–' + r.m + ' 月累計 ' + fmt(ytd) + ' 千元，去年同期 ' + fmt(pytd) + ' 千元（' + fp(yp) + '）', weight: Math.min(2, Math.abs(yp)) });
      // (5) 勾稽
      if (reconKey.has(r.y + '|' + r.m + '|' + item)) fired.push({ id: 'recon', name: '總計／小計與細項不符', detail: r.recon_note || '子項合計與本列不一致', weight: 1.5 });
      // (6) 正負號、零值、千倍單位跳動
      if (r.v < 0 && posShare >= 0.85) fired.push({ id: 'sign', name: '罕見負數', detail: '此稅目 ' + Math.round(posShare * 100) + '% 月份為正，本月為 ' + fmt(r.v) + ' 千元', weight: 2 });
      if (r.v === 0 && prev && prev.v && Math.abs(prev.v) > 1000) fired.push({ id: 'zero', name: '突然為零', detail: '上月 ' + fmt(prev.v) + ' 千元', weight: 1.5 });
      if (sz && sz.median && Math.abs(sz.median) > 0) { const ratio = Math.abs(r.v / sz.median); if ((ratio > 300 && ratio < 3000) || (ratio > 1 / 3000 && ratio < 1 / 300)) fired.push({ id: 'scale', name: '疑似千倍單位跳動', detail: '為同月中位數的 ' + ratio.toFixed(1) + ' 倍', weight: 3 }); }
      // (7) 結構斷點
      if (level && level.row === r) fired.push({ id: 'level', name: '結構性水準移動', detail: '前 12 月中位數 ' + fmt(level.mb) + ' 千元 → 之後 6 月中位數 ' + fmt(level.ma) + ' 千元（' + fp(level.p) + '）', weight: 2 });
      // (8) 占總計比重移動
      if (tot && item !== '總計' && !r.memo) {
        const share = r.v / tot;
        const peers = years.filter((yy) => yy !== r.y).map((yy) => { const a = idx.get(yy, r.m, item); const t = totals.get(yy + '|' + r.m); return a && a.v !== null && t ? a.v / t : null; }).filter((x) => x !== null);
        if (peers.length >= 3) { const md = median(peers); const s = Math.max(1.4826 * mad(peers), 0.002); const z = (share - md) / s; if (Math.abs(z) >= 3.5 && Math.abs(share - md) >= 0.01) fired.push({ id: 'share', name: '占總計比重移動', detail: '本月占 ' + (share * 100).toFixed(2) + '%，同月常態 ' + (md * 100).toFixed(2) + '%（z=' + z.toFixed(1) + '）', weight: Math.min(3, Math.abs(z) / 3.5) }); }
      }
      if (!fired.length) continue;
      const pz = py && py.v !== null ? sameMonthZ(item, py.y, py.m, py.v) : null;
      let shift = null;
      if (yoy && yoy.p !== null && Math.abs(yoy.p) >= 0.5) {
        for (const dm of [-1, 1]) {
          const mm = r.m + dm; if (mm < 1 || mm > 12) continue;
          const a = idx.get(r.y, mm, item), b = idx.get(r.y - 1, mm, item);
          if (!a || !b || a.v === null || b.v === null) continue;
          const s1 = r.v + a.v, s0 = py.v + b.v, sp = pct(s1, s0);
          if (sp !== null && Math.abs(sp) < 0.25 && Math.sign(a.v - b.v) !== Math.sign(r.v - py.v)) { shift = r.m + ' 月與 ' + mm + ' 月合計 ' + fmt(s1) + ' 千元，去年同兩月合計 ' + fmt(s0) + ' 千元，只差 ' + fp(sp) + '；單月大幅變動主要是稅款在兩個月之間移動（例如申報期或開徵期調整，待查證當年公告），不代表全年稅收異常'; break; }
        }
      }
      const shareTot = tot ? Math.max(Math.abs(r.v), Math.abs(py && py.v || 0)) / tot : 1;
      out.push(pack(r, fired, { baseAnomalous: pz && Math.abs(pz.z) >= 3.5, baseZ: pz ? pz.z : 0, material: shareTot >= 0.002, tot, shift }, { yoy, sz }));
    }
  }
  function pack(r, fired, ctx, b) {
    const raw = fired.reduce((t, f) => t + f.weight, 0) * (ctx.material === false ? 0.3 : 1) * (r.level <= 1 && !r.memo ? 1.2 : 1);
    const score = Math.round(Math.min(100, raw * 7 * (ctx.shift ? 0.6 : 1)));
    const basis = b && b.sz ? { kind: '同月其他年度中位數', value: b.sz.median } : b && b.yoy ? { kind: '去年同月', value: b.yoy.base } : null;
    const diff = basis && r.v !== null ? r.v - basis.value : null;
    return {
      label: LABEL, material: ctx.material !== false, timing_shift: ctx.shift || null, year_roc: r.y, year_ad: r.y + 1911, month: r.m, tax_item: r.item, parent: r.parent, level: r.level, value_thousand: r.v,
      detectors: fired, detector_count: fired.length, score, severity: score >= 60 ? '高' : score >= 30 ? '中' : '低',
      baseline: basis, difference_thousand: diff, change_pct: basis ? pct(r.v, basis.value) : null,
      yoy: b && b.yoy ? b.yoy : null,
      hypotheses: hypotheses(r, fired, ctx),
      trace: { row_id: r.id, file: r.file || 'i2401_11001_11512.csv', sha256: r.sha, csv_line: r.line, csv_column: r.col, original_value: r.original, source_url: r.url }
    };
  }
  return out.sort((a, b) => b.score - a.score || Math.abs(b.difference_thousand || 0) - Math.abs(a.difference_thousand || 0));
}

export function anomalyReport(anoms, top = 10) {
  const lines = ['# 天衡｜全國稅收逐月異常分析報告', '', '> 全部為' + LABEL + '。統計異常只代表需要查核，不代表違法、舞弊或稅務違規。', ''];
  anoms.slice(0, top).forEach((a, i) => {
    lines.push('## ' + (i + 1) + '. ' + a.year_roc + ' 年 ' + a.month + ' 月｜' + a.tax_item + '｜' + fmt(a.value_thousand) + ' 千元｜嚴重度 ' + a.severity + '（' + a.score + '）');
    lines.push('- 比較基準：' + (a.baseline ? a.baseline.kind + ' ' + fmt(a.baseline.value) + ' 千元' : '—') + '；差異 ' + fmt(a.difference_thousand) + ' 千元；變動 ' + fp(a.change_pct));
    for (const d of a.detectors) lines.push('- 偵測器【' + d.name + '】' + d.detail);
    if (a.verification) { for (const l of verificationLines(a.verification)) lines.push('- ' + l); }
    for (const h of stripGuesses(a.hypotheses, a.verification)) lines.push('- ' + h);
    lines.push('- 來源追溯：' + a.trace.file + ' 第 ' + a.trace.csv_line + ' 列第 ' + a.trace.csv_column + ' 欄，原始值「' + a.trace.original_value + '」，SHA-256 ' + a.trace.sha256 + (a.trace.row_id ? '，後端列 ' + a.trace.row_id : ''));
    lines.push('');
  });
  return lines.join('\n');
}
