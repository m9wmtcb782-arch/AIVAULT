/**
 * 天衡｜待查核線索自動查核引擎（確定性規則；不呼叫任何模型或付費 API；不自行編造原因）
 * 佐證：財政部每月「全國賦稅收入初步統計」新聞稿逐句（後端 dataset MOF-NEWS-TAX-MONTHLY-110-115，已與原始 PDF 雜湊核對）、
 *       臺灣證券交易所每月上市股票成交金額（TWSE-FMTQIK-MONTHLY-TURNOVER）。
 * 判定：已查明（有官方原文或數字直接支持，附出處）／部分查明（只有部分支持）／仍待查（列出缺少的官方文件與持有機關）。
 * 規則只能下佐證在文字或數字上支持的結論；沒有佐證的線索一律維持「仍待查」。
 */
export const VERDICT = { DONE: '已查明', PART: '部分查明', OPEN: '仍待查' };
const ALIAS = { '遺產稅': ['遺產稅', '遺產及贈與稅'], '贈與稅': ['贈與稅', '遺產及贈與稅'], '營業稅(未指定用途)': ['營業稅'] };
const yi = (k) => (k == null ? null : k / 100000);
const f1 = (n) => (n == null ? '—' : (Math.round(n * 10) / 10).toLocaleString('en-US'));
const prevYm = (y, m, d) => { const t = y * 12 + (m - 1) + d; return [Math.floor(t / 12), (t % 12) + 1]; };
const HOLDER = (lead) => {
  const u = lead.unit_name || '';
  if (/國稅局/.test(u)) return u + '（當月退稅、補稅及大額個案明細）';
  if (/關務署|關稅總局|海關/.test(u)) return '財政部關務署（當月進口稅額明細）';
  if (u && u !== '總計') return u + '所屬稽徵機關（當月徵收與退稅明細）';
  return '財政部賦稅署／統計處（當月退稅與徵收分項統計，未在公開統計資料庫提供）';
};
export function indexEvidence(ev = {}) {
  const news = new Map(); for (const c of ev.news || []) { if (c.verified === false) continue; const k = c.roc_year + '|' + c.month + '|' + c.tax_item; if (!news.has(k)) news.set(k, []); news.get(k).push(c); }
  const twse = new Map(); for (const t of ev.twse || []) if (t.verified !== false) twse.set(t.roc_year + '|' + t.month, t);
  const nta = (ev.nta || []).filter((c) => c.verified !== false && c.illustrative_example !== true);
  return { news, twse, nta, raw: ev };
}
function clausesFor(ix, y, m, item) { return (ALIAS[item] || [item]).flatMap((it) => ix.news.get(y + '|' + m + '|' + it) || []); }
const cite = (c) => ({ quote: c.sentence, url: c.url, location: c.traceable_location || (c.file + ' 第' + c.page + '頁「' + c.heading + '」第' + c.clause_no + '句'), sha256: c.sha256, evidence_id: c.id });


/* ---- 國稅局新聞稿規則：只有「同一句」明確寫出機關／縣市、稅目、月份，且金額或增減方向吻合，才算查明 ---- */
const ITEM_NAMES = { '綜合所得稅': ['綜合所得稅', '綜所稅'], '營利事業所得稅': ['營利事業所得稅', '營所稅'], '營業稅': ['營業稅'], '遺產稅': ['遺產稅'], '贈與稅': ['贈與稅'], '證券交易稅': ['證券交易稅', '證交稅'], '貨物稅': ['貨物稅'], '菸酒稅': ['菸酒稅'], '關稅': ['關稅'], '期貨交易稅': ['期貨交易稅', '期交稅'], '特種貨物及勞務稅': ['特種貨物及勞務稅', '特銷稅'] };
export const baseUnit = (u) => String(u || '').replace(/[（(].*$/, '').trim();
export function amountsTwd(text) {
  const out = []; const re = /(?:(\d[\d,]*(?:\.\d+)?)億)?(?:(\d[\d,]*(?:\.\d+)?)萬)?(?:餘)?(\d[\d,]*)?\s*元/g; let m;
  const re2 = /(\d[\d,]*(?:\.\d+)?)\s*(億|萬)?(?:餘)?元/g;
  while ((m = re2.exec(text))) { const n = Number(m[1].replace(/,/g, '')); out.push(n * (m[2] === '億' ? 1e8 : m[2] === '萬' ? 1e4 : 1)); }
  const re3 = /(\d[\d,]*(?:\.\d+)?)億(?:(\d[\d,]*(?:\.\d+)?)萬)?/g; while ((m = re3.exec(text))) out.push(Number(m[1].replace(/,/g, '')) * 1e8 + (m[2] ? Number(m[2].replace(/,/g, '')) * 1e4 : 0));
  return out;
}
export function ntaMatch(lead, c) {
  const unit = baseUnit(lead.unit_name); const s = c.sentence || ''; const y = lead.year_roc, m = lead.month;
  if (!unit || !(ITEM_NAMES[lead.tax_item] || [lead.tax_item]).some((n) => s.includes(n))) return null;
  const rel = c.roc_year;
  const named = s.includes(unit) || (/國稅局$/.test(unit) && (c.agency || '').includes(unit.replace(/^財政部/, '')) && /(該局|本局|轄區)/.test(s));
  const mon = new RegExp('(?:' + y + '\\s*年(?:度)?\\s*)?' + m + '\\s*月').test(s) && (rel === y || rel === y + 1) && (s.includes(y + '年') || /(本月|上月|當月|\d+\s*月份?)/.test(s));
  if (!named || !mon) return null;
  const v = Math.abs(lead.value_thousand) * 1000; const amt = amountsTwd(s).some((a) => v > 0 && Math.abs(a - v) / v <= 0.03);
  const neg = lead.value_thousand < 0 ? /退稅|負數|為負/.test(s) : null;
  const d = lead.yoy && lead.yoy.diff != null ? Math.sign(lead.yoy.diff) : 0;
  const dir = neg === true || (d > 0 && /增加|增|多/.test(s) && !/減/.test(s)) || (d < 0 && /減少|減|下降/.test(s));
  return { amount: amt, direction: dir };
}

/** 查核一筆線索。lead 欄位：year_roc, month, tax_item, value_thousand, yoy{base,diff}, unit_name(細表才有), timing_shift */
export function verifyLead(lead, ixOrEv) {
  const ix = ixOrEv && ixOrEv.news instanceof Map ? ixOrEv : indexEvidence(ixOrEv);
  const y = lead.year_roc, m = lead.month, item = lead.tax_item, national = !lead.unit_name || lead.unit_name === '總計';
  const findings = []; const related = [];
  const cl = clausesFor(ix, y, m, item);
  const month = cl.filter((c) => c.scope === 'month');
  for (const c of cl) related.push(Object.assign({ scope: c.scope }, cite(c)));
  for (const d of [-1, 1]) { const [y2, m2] = prevYm(y, m, d); for (const c of clausesFor(ix, y2, m2, item).filter((c) => c.scope === 'month')) related.push(Object.assign({ scope: '相鄰月 ' + y2 + '/' + m2 }, cite(c))); }
  const dir = lead.yoy && lead.yoy.diff != null ? Math.sign(lead.yoy.diff) : null;
  const fig = month.find((c) => c.value_yi != null);
  const figOK = fig ? (national && lead.value_thousand != null ? Math.abs(yi(lead.value_thousand) - fig.value_yi) <= 1 : fig.second_copy_check === 'MATCH_I2401') : false;
  const chg = month.find((c) => c.change_yi != null);
  const dirOK = chg && dir != null ? Math.sign(chg.change_yi) === dir : null;
  const reasons = month.filter((c) => c.reason && /主因|主要係|係因/.test(c.reason));
  if (fig) findings.push({ rule: 'press_figure', level: figOK ? 'support' : 'conflict', text: '財政部新聞稿當月' + item + '實徵淨額 ' + fig.value_yi + ' 億元' + (national ? '；本線索 ' + f1(yi(lead.value_thousand)) + ' 億元，' + (figOK ? '一致（±1 億元）' : '不一致，可能為初步數後續修正或會計年度整理期調整') : '（全國數）'), ...cite(fig) });
  for (const c of reasons) {
    const sameDir = c.change_yi == null || dir == null ? null : Math.sign(c.change_yi) === dir;
    if (national && sameDir !== false && (figOK || !fig)) findings.push({ rule: 'press_reason', level: 'explained', text: '財政部新聞稿說明當月' + item + '變動原因：' + c.reason, ...cite(c) });
    else findings.push({ rule: 'press_reason_national', level: 'partial', text: (national ? '新聞稿有說明原因，但數字或方向未完全吻合：' : '新聞稿只說明全國' + item + '的原因（未分機關／縣市）：') + c.reason, ...cite(c) });
  }
  if (lead.value_thousand != null && lead.value_thousand < 0) {
    const ref = month.filter((c) => (c.tags || []).includes('refund'));
    for (const c of ref) findings.push({ rule: 'negative_refund', level: national && figOK ? 'explained' : 'partial', text: '負數：新聞稿明載當月' + item + '與退稅有關' + (national ? '' : '（全國層級；此機關／縣市的退稅金額未公開）'), ...cite(c) });
    if (!ref.length) findings.push({ rule: 'negative_refund', level: 'none', text: '負數代表當月退稅大於徵收（實徵淨額定義），但未取得當月該稅目退稅金額，無法確認' });
  }
  if (item === '證券交易稅' && national && lead.yoy && lead.yoy.base) {
    const t = ix.twse.get(y + '|' + m), tp = ix.twse.get((y - 1) + '|' + m);
    if (t && tp && tp.turnover_twd > 0) {
      const gt = lead.value_thousand / lead.yoy.base, gv = t.turnover_twd / tp.turnover_twd, ratio = gt / gv;
      const ok = Math.abs(ratio - 1) <= 0.25 && Math.sign(gt - 1) === Math.sign(gv - 1);
      findings.push({ rule: 'turnover', level: ok ? 'explained' : 'partial', text: '證交所上市股票成交金額 ' + f1(t.turnover_twd / 1e8) + ' 億元，去年同月 ' + f1(tp.turnover_twd / 1e8) + ' 億元（' + gv.toFixed(2) + ' 倍）；證交稅為去年同月 ' + gt.toFixed(2) + ' 倍，比值 ' + ratio.toFixed(2) + (ok ? '，變動與成交金額同步（差距 ≤25%），由成交量變動解釋' : '，與成交金額不同步，僅部分解釋（未含上櫃成交值）'), quote: null, url: t.url, location: t.traceable_location || t.file, sha256: t.sha256, evidence_id: t.id });
    }
  }
  if (item === '證券交易稅' && national && lead.yoy && lead.yoy.base) {
    for (const c of month.filter((c) => (c.tags || []).includes('turnover'))) {
      const mm = /較上年同期[^增減]*?(增|減)([\d.]+)(倍|%)/.exec(c.sentence); if (!mm) continue;
      const k = Number(mm[2]); const gv = mm[3] === '倍' ? (mm[1] === '增' ? 1 + k : 1 - k) : (mm[1] === '增' ? 1 + k / 100 : 1 - k / 100);
      const gt = lead.value_thousand / lead.yoy.base, ratio = gt / gv; const ok = Math.abs(ratio - 1) <= 0.25 && Math.sign(gt - 1) === Math.sign(gv - 1);
      findings.push({ rule: 'turnover_press', level: ok ? 'explained' : 'partial', text: '財政部新聞稿：當月上市上櫃股票平均每日成交值為去年同期 ' + gv.toFixed(2) + ' 倍；證交稅為去年同月 ' + gt.toFixed(2) + ' 倍，比值 ' + ratio.toFixed(2) + (ok ? '，兩者同步（差距 ≤25%），證交稅增減由股市成交值解釋' : '，兩者不同步（差距 >25%，可能含交易日數差異），僅部分解釋'), ...cite(c) });
    }
  }
  if (!national) for (const c of ix.nta || []) {
    const mt = ntaMatch(lead, c); if (!mt) continue;
    const ok = mt.amount || mt.direction;
    findings.push({ rule: 'nta_release', level: ok ? 'explained' : 'partial', text: c.agency + '新聞稿明確寫出「' + baseUnit(lead.unit_name) + '」「' + lead.tax_item + '」' + lead.month + ' 月' + (mt.amount ? '，且金額與本線索相符（±3%）' : mt.direction ? '，且增減方向與本線索一致' : '，但金額與方向未吻合，僅部分查明'), quote: c.sentence, url: c.url, location: c.traceable_location || c.title, sha256: c.sha256, evidence_id: c.id });
  }
  if (lead.timing_shift) {
    const tim = [m - 1, m, m + 1].flatMap((mm) => { const [y2, m2] = prevYm(y, mm, 0); return clausesFor(ix, y2, m2, item); }).filter((c) => (c.tags || []).includes('filing_timing') && c.scope === 'month');
    findings.push({ rule: 'timing_shift', level: tim.length && national ? 'explained' : 'partial', text: '相鄰兩月合計與去年幾乎相同（' + lead.timing_shift + '）' + (tim.length ? '；新聞稿亦提及申報／繳納時程' : '；新聞稿未說明申報期移動'), ...(tim[0] ? cite(tim[0]) : { quote: null, url: null, location: '天衡由同一官方表相鄰月份計算' }) });
  }
  const verdict = findings.some((f) => f.level === 'explained') ? VERDICT.DONE : findings.some((f) => f.level === 'partial' || f.level === 'support') ? VERDICT.PART : VERDICT.OPEN;
  const missing = verdict === VERDICT.DONE ? [] : [national ? '財政部當月「' + item + '」退稅及徵收分項（毛額／退稅）統計：' + HOLDER(lead) : '「' + lead.unit_name + '」當月「' + item + '」徵收、退稅與大額案件說明：' + HOLDER(lead)];
  if (verdict !== VERDICT.DONE && /遺產|贈與/.test(item)) missing.push('大額遺產／贈與個案核課資料（國稅局持有，受稅捐稽徵法第 33 條保密，僅審計機關可依法調閱）');
  return { verdict, findings: findings.filter((f) => f.level !== 'none' || verdict === VERDICT.OPEN), related, missing };
}
export function verifyAll(leads, ev) { const ix = indexEvidence(ev); return leads.map((a) => Object.assign({}, a, { verification: verifyLead(a, ix) })); }
export function verdictCounts(vs) { const c = { '已查明': 0, '部分查明': 0, '仍待查': 0 }; for (const v of vs) c[(v.verification || v).verdict]++; return c; }
export function verificationLines(v) {
  const L = ['查核結論：' + v.verdict];
  for (const f of v.findings) L.push('・' + f.text + (f.quote ? '｜原文：「' + f.quote + '」' : '') + (f.url ? '｜出處：' + f.url + (f.location ? '（' + f.location + '）' : '') : ''));
  for (const s of v.missing) L.push('・仍缺官方文件：' + s);
  if (v.related.length) L.push('・相關佐證共 ' + v.related.length + ' 句（含相鄰月）');
  return L;
}
export function stripGuesses(hyps, v) { if (!v) return hyps; return v.verdict !== VERDICT.OPEN ? hyps.filter((h) => !/^可能原因（待查證）/.test(h)) : hyps.map((h) => h.replace(/^可能原因（待查證）：/, '一般背景（非本案查核結論，官方佐證不足）：')); }
export function verificationHtml(v, esc) { if (!v) return ''; const col = v.verdict === VERDICT.DONE ? '#0a7d32' : v.verdict === VERDICT.PART ? '#b26a00' : '#b00020'; return '<div class="th-verify" data-verdict="' + esc(v.verdict) + '"><b style="color:' + col + '">天衡查核：' + esc(v.verdict) + '</b>' + v.findings.map((f) => '<br>・' + esc(f.text) + (f.quote ? '<br>　原文：「' + esc(f.quote) + '」' : '') + (f.url ? '<br>　<a href="' + esc(f.url) + '" target="_blank" rel="noopener">官方出處</a>' + (f.location ? '（' + esc(f.location) + '）' : '') : '')).join('') + v.missing.map((m) => '<br>・仍缺官方文件：' + esc(m)).join('') + (v.related.length ? '<br><small>相關佐證 ' + v.related.length + ' 句（含相鄰月）</small>' : '') + '</div>'; }
