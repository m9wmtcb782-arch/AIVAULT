/** Parsers for sealed official snapshots. */
const MISSING = new Set(['', '－', '-', '—', 'N/A', 'n/a']);

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i++; }
        else inQuotes = false;
      } else cell += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); if (row.some((c) => c.trim() !== '')) rows.push(row); }
  return rows;
}

export function toNumber(raw) {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (MISSING.has(s)) return null;
  const n = Number(s.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

/** 財政部 16910：全國賦稅收入實徵淨額與預算數之比較 */
export function parseMofTaxBudgetCsv(text, meta = {}) {
  const rows = parseCsv(text);
  if (!rows.length) {
    const err = new Error('空資料：16910 CSV 沒有列');
    err.code = 'EMPTY_DATA';
    throw err;
  }
  const header = rows[0].map((h) => h.trim());
  const expected = ['項目別', '實徵淨額(千元)', '預算數(千元)', '較預算數增減數(千元)', '達成率(%)'];
  if (header[0] !== expected[0] || header.length < 5) {
    const err = new Error('格式錯誤：不是預期的 16910 欄位');
    err.code = 'FORMAT_ERROR';
    err.header = header;
    throw err;
  }
  const records = [];
  for (const r of rows.slice(1)) {
    const label = (r[0] || '').trim();
    const m = label.match(/^(\d+)年\/\s*(.*)$/);
    if (!m) continue;
    const item = m[2].trim();
    if (!item) continue;
    records.push({
      fiscal_year: m[1],
      item,
      actual_thousand: toNumber(r[1]),
      budget_thousand: toNumber(r[2]),
      diff_thousand: toNumber(r[3]),
      achievement_pct: toNumber(r[4]),
      completeness: yearCompleteness(m[1], meta.retrieved_at)
    });
  }
  if (!records.length) {
    const err = new Error('格式錯誤：16910 沒有可解析的年度列');
    err.code = 'FORMAT_ERROR';
    throw err;
  }
  return { kind: 'mof-tax-budget-actual-16910', unit: '新臺幣千元', records };
}

/** 主計總處 177589：114年度中央政府總決算歲入歲出簡明比較分析表 */
export function parseDgbasFinalBriefXml(text, meta = {}) {
  const body = String(text || '').trim();
  if (!body) {
    const err = new Error('空資料：決算簡明 XML 沒有內容');
    err.code = 'EMPTY_DATA';
    throw err;
  }
  if (!body.includes('歲入歲出簡明')) {
    const err = new Error('格式錯誤：不是預期的歲入歲出簡明比較分析表');
    err.code = 'FORMAT_ERROR';
    throw err;
  }
  const chunks = body.split(/<CGBA0000T_總決算書表_歲入歲出簡明比較分析_row>/).slice(1);
  const records = [];
  for (const chunk of chunks) {
    const year = tag(chunk, '會計年度');
    const item = (tag(chunk, '項目') || '').trim();
    if (!item) continue;
    records.push({
      fiscal_year: year,
      item,
      budget: toNumber(tag(chunk, '預算數')),
      final_account: toNumber(tag(chunk, '決算數')),
      diff: toNumber(tag(chunk, '比較增減數')),
      diff_pct: toNumber(tag(chunk, '增減百分比')),
      share_pct: toNumber(tag(chunk, '占決算總額百分比')),
      completeness: yearCompleteness(year, meta.retrieved_at)
    });
  }
  if (!records.length) {
    const err = new Error('格式錯誤：XML 沒有可解析的列');
    err.code = 'FORMAT_ERROR';
    throw err;
  }
  return { kind: 'dgbas-central-final-brief-177589', unit: '新臺幣元', records };
}

function tag(xml, name) {
  const m = xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  return m ? m[1] : null;
}

/** 以下載日所在民國年判斷該年是否可能尚未全年完整。不可臆測已公布但仍在進行中的年度。 */
export function yearCompleteness(rocYear, retrievedAt) {
  const dt = retrievedAt ? new Date(retrievedAt) : new Date();
  // 以台北時間（UTC+8）判斷年度：先把時間點平移 8 小時再取 UTC 年份，
  // 否則台北 1 月 1 日 00:00–07:59 會被算成前一年。
  const currentRoc = new Date(dt.getTime() + 8 * 3600 * 1000).getUTCFullYear() - 1911;
  const y = Number(rocYear);
  if (!Number.isFinite(y)) return 'unknown';
  if (y < currentRoc) return 'complete_year_expected';
  if (y === currentRoc) return 'possibly_incomplete_current_year';
  return 'future_or_unknown';
}
