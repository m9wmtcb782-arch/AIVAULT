/** 天衡：公司層級稅務異常引擎（上市櫃公司公開財報，MOPS XBRL）。純規則、可重現，不用 LLM 猜測。
 * 金額單位：千元。結果僅為「待查核線索／非違法判定」。個別納稅人申報資料依稅捐稽徵法第33條保密，本引擎只用公司依法公開之財報。 */
export const LABEL = '待查核線索／非違法判定';
export const M = 50000; // 重大性門檻：5,000 萬元（千元）
export const RULES = {
  ETR_SELF: '有效稅率（所得稅費用÷稅前淨利，累計）與公司自身歷年同期（≥3 期、中位數為正）差 ≥ 15 個百分點',
  ETR_NEG_BASE: '歷史有效稅率中位數為負（≥3 期），本期有效稅率 ≥ 5%；基準無意義，另列不排名',
  ETR_INDUSTRY: '有效稅率與同產業同期中位數差 ≥ 20 個百分點（同業樣本 ≥ 8）',
  SIGN_FLIP: '單季所得稅費用正負號與上一季及去年同季都相反（稅前淨利為正）',
  CASH_DIVERGE: '全年「支付之所得稅」與前一年度所得稅費用差距 ≥ max(1 億元, 前一年度所得稅費用)',
  LARGE_REFUND: '現金流量表累計所得稅為淨退還（退稅 > 付稅）且 ≥ 5,000 萬元',
  PBT_TAX_DIVERGE: '單季稅前淨利年增 ≥ 30% 但所得稅費用年減 ≥ 30%（或相反）',
  YOY_MAD: '單季所得稅費用年增減額相對公司自身分布的穩健 z（MAD）≥ 4',
};
const med = (a) => { const s = [...a].sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
const num = (x) => (x === null || x === undefined || Number.isNaN(Number(x)) ? null : Number(x));
export const fmt = (v) => (v === null || v === undefined ? '－' : Math.round(v).toLocaleString('zh-TW'));
export function viewerUrl(r) { return 'https://mopsov.twse.com.tw/server-java/t164sb01?step=1&CO_ID=' + r.code + '&SYEAR=' + r.y + '&SSEASON=' + r.q + '&REPORT_ID=' + (r.report === 'ir' ? 'A' : 'C'); }
export function zipUrl(r) { return 'https://mopsov.twse.com.tw/server-java/FileDownLoad?step=9&fileName=tifrs-' + r.y + 'Q' + r.q + '.zip&filePath=/home/html/nas/ifrs/' + r.y + '/'; }
/** 依公司排序並推導單季值（Q4 = 全年 − Q3 累計；無單季 context 時以累計差推導）。 */
export function deriveQuarters(rows) {
  const by = new Map(); for (const r of rows) { const k = r.code; if (!by.has(k)) by.set(k, []); by.get(k).push({ ...r }); }
  for (const list of by.values()) {
    list.sort((a, b) => a.y - b.y || a.q - b.q);
    const idx = new Map(list.map((r) => [r.y * 10 + r.q, r]));
    for (const r of list) for (const f of ['tax', 'pbt', 'net', 'rev']) {
      let v = num(r[f + '_q']);
      if (v === null) { if (r.q === 1) v = num(r[f + '_ytd']); else { const p = idx.get(r.y * 10 + r.q - 1); v = p && num(r[f + '_ytd']) !== null && num(p[f + '_ytd']) !== null ? num(r[f + '_ytd']) - num(p[f + '_ytd']) : null; } }
      r[f + '_qd'] = v === null ? null : Math.round(v * 1000) / 1000;
    }
  }
  return by;
}
const etr = (r) => (num(r.pbt_ytd) !== null && num(r.tax_ytd) !== null && r.pbt_ytd >= M ? r.tax_ytd / r.pbt_ytd : null);
function mkFlag(r, rule, account, amount, baseline, extra = {}) {
  const diff = baseline === null ? null : amount - baseline;
  const pct = baseline === null || baseline === 0 ? null : (diff / Math.abs(baseline)) * 100;
  const a = Math.abs(diff ?? amount);
  return { id: r.code + '-' + r.y + 'Q' + r.q + '-' + rule, code: r.code, name: r.name, market: r.market, industry: r.industry, y: r.y, roc: r.y - 1911, q: r.q, rule, rule_text: RULES[rule], account, amount, baseline, difference: diff, pct, severity: a >= 1e6 ? 'high' : a >= 2e5 ? 'medium' : 'low', score: Math.round(a), label: LABEL,
    source: { zip: r.zip, file: r.file, element: (r.el || {})[extra.el] || null, context: extra.ctx || null, url: viewerUrl(r), zip_url: zipUrl(r) }, ...extra.more };
}
export function detectCompany(rows) {
  const by = deriveQuarters(rows); const flags = [];
  const all = [...by.values()].flat();
  const ind = new Map(); for (const r of all) { const e = etr(r); if (e === null) continue; const k = r.industry + '|' + r.y + '|' + r.q; if (!ind.has(k)) ind.set(k, []); ind.get(k).push(e); }
  const indMed = new Map([...ind].filter(([, v]) => v.length >= 8).map(([k, v]) => [k, med(v)]));
  const ytdCtx = (r) => 'From' + r.y + '0101To' + r.y + ['', '0331', '0630', '0930', '1231'][r.q];
  for (const list of by.values()) {
    const at = (y, q) => list.find((x) => x.y === y && x.q === q);
    const yoyDiffs = list.map((r) => { const p = at(r.y - 1, r.q); return p && r.tax_qd !== null && p.tax_qd !== null ? r.tax_qd - p.tax_qd : null; }).filter((x) => x !== null);
    const mY = med(yoyDiffs); const mad = yoyDiffs.length >= 6 ? med(yoyDiffs.map((x) => Math.abs(x - mY))) : null;
    for (const r of list) {
      const e = etr(r);
      if (e !== null) {
        const hist = list.filter((x) => x.q === r.q && x.y < r.y).map(etr).filter((x) => x !== null);
        if (hist.length >= 3) { const h = med(hist); if (h < 0) { if (e >= 0.05) flags.push(mkFlag(r, 'ETR_NEG_BASE', '所得稅費用（累計）', r.tax_ytd, h * r.pbt_ytd, { el: 'tax_ytd', ctx: ytdCtx(r), more: { etr: e, etr_baseline: h, pbt: r.pbt_ytd, note: '歷史有效稅率中位數為負，另列、不與 ETR_SELF 排名' } })); } else if (Math.abs(e - h) >= 0.15) flags.push(mkFlag(r, 'ETR_SELF', '所得稅費用（累計）', r.tax_ytd, h * r.pbt_ytd, { el: 'tax_ytd', ctx: ytdCtx(r), more: { etr: e, etr_baseline: h, pbt: r.pbt_ytd } })); }
        const im = indMed.get(r.industry + '|' + r.y + '|' + r.q);
        if (im !== undefined && Math.abs(e - im) >= 0.2) flags.push(mkFlag(r, 'ETR_INDUSTRY', '所得稅費用（累計）', r.tax_ytd, im * r.pbt_ytd, { el: 'tax_ytd', ctx: ytdCtx(r), more: { etr: e, etr_baseline: im, pbt: r.pbt_ytd } }));
      }
      const pq = r.q > 1 ? at(r.y, r.q - 1) : at(r.y - 1, 4); const ly = at(r.y - 1, r.q);
      if (r.tax_qd !== null && Math.abs(r.tax_qd) >= M / 2 && r.pbt_qd > 0 && pq && ly && pq.tax_qd && ly.tax_qd && Math.sign(r.tax_qd) !== Math.sign(pq.tax_qd) && Math.sign(r.tax_qd) !== Math.sign(ly.tax_qd))
        flags.push(mkFlag(r, 'SIGN_FLIP', '所得稅費用（單季）', r.tax_qd, ly.tax_qd, { el: 'tax_ytd', ctx: ytdCtx(r), more: { prev_q: pq.tax_qd } }));
      if (r.q === 4 && num(r.taxpaid_ytd) !== null) { const p = at(r.y - 1, 4); if (p && num(p.tax_ytd) !== null) { const paid = -r.taxpaid_ytd; if (Math.abs(paid - p.tax_ytd) >= Math.max(2 * M, Math.abs(p.tax_ytd))) flags.push(mkFlag(r, 'CASH_DIVERGE', '支付之所得稅（全年，付出為正）', paid, p.tax_ytd, { el: 'taxpaid_ytd', ctx: ytdCtx(r) })); } }
      if (num(r.taxpaid_ytd) !== null && r.taxpaid_ytd >= M) { const p = at(r.y - 1, r.q); flags.push(mkFlag(r, 'LARGE_REFUND', '退還之所得稅（累計，淨退還）', r.taxpaid_ytd, p && num(p.taxpaid_ytd) !== null ? p.taxpaid_ytd : 0, { el: 'taxpaid_ytd', ctx: ytdCtx(r) })); }
      if (ly && r.pbt_qd !== null && ly.pbt_qd >= M / 2 && r.tax_qd !== null && ly.tax_qd >= M / 4) {
        const gp = (r.pbt_qd - ly.pbt_qd) / ly.pbt_qd, gt = (r.tax_qd - ly.tax_qd) / ly.tax_qd;
        if ((gp >= 0.3 && gt <= -0.3) || (gp <= -0.3 && gt >= 0.3)) flags.push(mkFlag(r, 'PBT_TAX_DIVERGE', '所得稅費用（單季）', r.tax_qd, ly.tax_qd, { el: 'tax_ytd', ctx: ytdCtx(r), more: { pbt_growth_pct: gp * 100, pbt: r.pbt_qd, pbt_ly: ly.pbt_qd } }));
      }
      if (mad && ly && r.tax_qd !== null && ly.tax_qd !== null) { const d = r.tax_qd - ly.tax_qd; const z = (d - mY) / (1.4826 * mad); if (Math.abs(z) >= 4 && Math.abs(d) >= M) flags.push(mkFlag(r, 'YOY_MAD', '所得稅費用（單季）', r.tax_qd, ly.tax_qd, { el: 'tax_ytd', ctx: ytdCtx(r), more: { robust_z: z } })); }
    }
  }
  flags.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return flags;
}
const KW = { tax: ['以前年度', '未分配盈餘', '投資抵減', '遞延所得稅', '虧損扣抵', '免稅', '最低稅負', '核定', '稅率', '未認列', '境外', '補繳'], cash: ['退稅', '退還', '暫繳', '核定', '應付所得稅', '本期所得稅資產', '以前年度', '補繳'] };
/** 會計政策樣板句（不是原因說明），不當作佐證。 */
export const BOILER = /(係以|包含當期|最佳估計|之總和|估計之年度|年度平均有效稅率|會計政策|係依據|認列於損益)/;
/** 依附註原文解讀：沒有原文就是「仍待查」，絕不自己編原因。 */
export function interpret(flag, noteText) {
  const missing = '該公司該期財報 XBRL 的所得稅附註（tifrs-notes:IncomeTax）';
  if (!noteText || !String(noteText).trim()) return { verdict: '仍待查', quotes: [], missing: missing + '未提供；需調閱完整財報 PDF 或重大訊息', url: flag.source.url };
  const kws = ['CASH_DIVERGE', 'LARGE_REFUND'].includes(flag.rule) ? KW.cash : KW.tax;
  const parts = String(noteText).split(/(?<=[。；])/).map((s) => s.trim()).filter(Boolean);
  const hits = [];
  for (const s of parts) { if (BOILER.test(s)) continue; const k = kws.find((w) => s.includes(w)); if (!k) continue; let q = s; if (q.length > 220) { const i = q.indexOf(k); q = q.slice(Math.max(0, i - 80), i + 140); } hits.push({ keyword: k, text: q, quantified: /\d{1,3}(,\d{3})+|千元/.test(q) }); if (hits.length >= 6) break; }
  const best = [...hits.filter((h) => h.quantified), ...hits.filter((h) => !h.quantified)].slice(0, 3);
  // XBRL tifrs-notes:IncomeTax 多為會計政策文字；沒有金額的句子只當背景，不算解讀。
  const verdict = best.some((h) => h.quantified) ? '已解讀' : '仍待查';
  return { verdict, quotes: best, missing: verdict === '已解讀' ? null : best.length ? '附註只有會計政策文字、沒有金額（引用僅供背景）；需完整財報 PDF 的所得稅費用調節表或重大訊息' : missing + '中找不到與此規則相關的文字；需調閱重大訊息或財報 PDF', url: flag.source.url };
}
export function summarize(flags) { const o = {}; for (const f of flags) { o[f.rule] = (o[f.rule] || 0) + 1; } return o; }

/** 證據判定：evidence = { pdf:{url,sha256,file}, rows:[{label, amount_thousand, text, page}], searched:[說明] }。只有「逐字引用且有金額」的列才能升級。 */
const EXPLAIN = /(支柱二|以前年度|未分配盈餘|投資抵減|遞延所得稅|免稅|免徵|海外|國外|境外|虧損|暫時性差異|未認列|最低稅負|稅率變動|稅法修正|所得稅（利益）調整|調整)/;
const BASE_ONLY = /(免稅所得|虧損扣抵|暫時性差異|課稅所得|不可減除|剔除)/;
const NOISE = /沖銷|每股|營運機構|基本|稀釋|附註|可轉換|公司債|債券|法定稅率|稅前淨利|資產|負債|應付|預付|^\d+[.)、]|^\(\d+\)/;
const GROUPED = /^\(?-?\d{1,3}(,\d{3})+\)?$/;
/** 只收「有千分位金額」的列；句子型列（例：…為$10,441,526）取 $ 後金額，單位換算沿用同一份 PDF 抓列時的倍率。 */
function usable(r) {
  if (!r || !r.text || !Number.isFinite(r.amount_thousand)) return null;
  if (GROUPED.test(String(r.raw_first_number ?? '').trim())) return r;
  const n = Number(String(r.raw_first_number ?? '').replace(/[^\d.]/g, '')); if (!n) return null;
  const mult = Math.abs(r.amount_thousand) / n; const m = /\$\s?(\d{1,3}(?:,\d{3})+)/.exec(r.text); if (!m) return null;
  return { ...r, amount_thousand: Number(m[1].replace(/,/g, '')) * mult, label: r.label.length > 40 ? r.text.slice(0, 60) : r.label };
}
export function judge(flag, evidence, noteText) {
  const base = interpret(flag, noteText);
  if (!evidence || !Array.isArray(evidence.rows)) return { ...base, evidence_status: evidence ? '已檢索、無可用表格' : '尚未檢索財報 PDF' };
  const gap = Math.abs(flag.difference ?? flag.amount);
  const rows = evidence.rows.map(usable).filter(Boolean).filter((r) => EXPLAIN.test(r.label) && !NOISE.test(r.label) && !(BASE_ONLY.test(r.label) && !/所得稅|稅額|影響/.test(r.label)) && (String(r.text).match(/\(?\d{1,3}(?:,\d{3})+\)?/g) || []).length <= 4).map((r) => ({ ...r, coverage: gap ? Math.abs(r.amount_thousand) / gap : 0 })).filter((r) => r.coverage <= 1.5).sort((a, b) => b.coverage - a.coverage);
  const best = rows[0];
  const pdf = evidence.pdf || null;
  if (!best || best.coverage < 0.05) return { verdict: '仍待查', quotes: [], missing: evidence.searched ? '已檢索 ' + evidence.searched + '；沒有任何調節項目金額達差額的 5%，缺：重大訊息或更細的稅務說明' : '缺：財報 PDF 所得稅調節表', url: flag.source.url, pdf };
  let verdict = best.coverage >= 0.3 ? '已解讀' : '部分解讀';
  const cashRule = flag.rule === 'CASH_DIVERGE' || flag.rule === 'LARGE_REFUND'; if (cashRule && verdict === '已解讀') verdict = '部分解讀'; // 現金流量規則：附註稅額項目與現金差距的因果未證實，最高只給部分解讀
  return { verdict, coverage_pct: Math.round(best.coverage * 1000) / 10, quotes: rows.slice(0, 3).map((r) => ({ keyword: r.label, text: r.text, amount_thousand: r.amount_thousand, coverage_pct: Math.round(r.coverage * 1000) / 10, page: r.page, quantified: true })), missing: verdict === '已解讀' ? null : cashRule && best.coverage >= 0.3 ? '附註項目金額與差額相當，但現金流量規則的因果（付稅時點、退稅）未在附註證實；需稅款繳納明細' : '該項目只涵蓋差額的 ' + Math.round(best.coverage * 100) + '%，其餘部分仍待查', url: flag.source.url, pdf };
}

/* ───────── 數字分解（由財報數字計算）：把稅額變動拆成「稅前淨利變動（以去年同期有效稅率）」與「稅率變動」兩部分。純算術，與附註引文判定分開。 ───────── */
export const NORMAL_ETR = [0.10, 0.30];
const AMOUNT_RULES = new Set(['YOY_MAD', 'PBT_TAX_DIVERGE', 'SIGN_FLIP']);
const YTD_RULES = new Set(['ETR_SELF', 'ETR_INDUSTRY', 'ETR_NEG_BASE']);
export const DECOMP_LABEL = '由財報數字計算';
export function decompose(flag, byCode) {
  const out = { label: DECOMP_LABEL, applicable: false };
  if (!AMOUNT_RULES.has(flag.rule) && !YTD_RULES.has(flag.rule)) return { ...out, reason: '現金流量規則（付出／退還之所得稅 vs 稅額費用）不是稅前淨利與稅率的問題，不適用此分解' };
  const list = byCode.get(flag.code) || []; const at = (y, q) => list.find((x) => x.y === y && x.q === q);
  const cur = at(flag.y, flag.q), pri = at(flag.y - 1, flag.q);
  if (!cur || !pri) return { ...out, reason: '缺去年同期財報，無法分解' };
  const ytd = YTD_RULES.has(flag.rule); const k = ytd ? '_ytd' : '_qd';
  const t1 = num(cur['tax' + k]), p1 = num(cur['pbt' + k]), t0 = num(pri['tax' + k]), p0 = num(pri['pbt' + k]);
  if ([t1, p1, t0, p0].some((v) => v === null)) return { ...out, reason: '缺稅額或稅前淨利，無法分解' };
  const basis = ytd ? '累計（當年 1 月起）' : '單季';
  const d = t1 - t0; const base = { ...out, applicable: true, basis, tax_now: t1, pbt_now: p1, tax_prior: t0, pbt_prior: p0, delta_tax: d, formula: '稅額變動 = (本期稅前淨利 − 去年同期稅前淨利) × 去年同期有效稅率 + (本期有效稅率 − 去年同期有效稅率) × 本期稅前淨利' };
  if (p1 <= 0) return { ...base, mode: 'n/a', reason: '本期稅前淨利 ≤ 0，不分解', explains_flag: false };
  const r1 = t1 / p1; base.etr_now = r1;
  if (p0 >= M / 2 && t0 / p0 >= 0.05 && t0 / p0 <= 0.35) {
    const r0 = t0 / p0; const pe = (p1 - p0) * r0, re = (r1 - r0) * p1;
    const share = d ? pe / d : null;
    Object.assign(base, { mode: 'rate_split', etr_prior: r0, pbt_effect: pe, rate_effect: re, pbt_share_pct: share === null ? null : share * 100 });
    base.dominant = share !== null && share >= 0.7 ? 'pbt' : share !== null && re / d >= 0.7 ? 'rate' : 'mixed';
  } else {
    Object.assign(base, { mode: 'swing', note: p0 < M / 2 ? '去年同期稅前淨利 ≤ ' + fmt(M / 2) + '（虧損或微利，去年有效稅率不可比）' : '去年同期有效稅率 ' + (t0 / p0 * 100).toFixed(1) + '% 不在 5–35% 可比區間', pbt_effect: null, rate_effect: null });
    base.dominant = p0 < M / 2 && r1 >= NORMAL_ETR[0] && r1 <= NORMAL_ETR[1] ? 'pbt_swing' : 'rate';
  }
  base.explains_flag = AMOUNT_RULES.has(flag.rule) && (base.dominant === 'pbt' || base.dominant === 'pbt_swing');
  base.statement = base.explains_flag
    ? (base.mode === 'swing' ? '去年同期稅前淨利 ' + fmt(p0) + '、稅 ' + fmt(t0) + '；本期稅前淨利 ' + fmt(p1) + '、稅 ' + fmt(t1) + '，有效稅率 ' + (r1 * 100).toFixed(1) + '% 落在正常區間 ' + NORMAL_ETR.map((x) => x * 100).join('–') + '%：' + (p0 < M / 2 ? '稅額增減來自獲利由虧損／微利轉強，不是稅率異常。' : '去年有效稅率不可比，本期稅額＝稅前淨利×正常稅率，稅額變動來自稅前淨利。')
      : '稅前淨利 ' + fmt(p0) + ' → ' + fmt(p1) + '，以去年同期有效稅率 ' + (base.etr_prior * 100).toFixed(1) + '% 計，稅前淨利變動貢獻 ' + fmt(base.pbt_effect) + '（占稅額變動 ' + fmt(d) + ' 的 ' + base.pbt_share_pct.toFixed(0) + '%），稅率變動僅 ' + fmt(base.rate_effect) + '。')
    : (ytd ? '此規則本身就是看有效稅率偏離基準，去年同期分解僅供參考，不用來升級判定。' : (base.pbt_share_pct == null ? '去年有效稅率不可比，且本期有效稅率 ' + (r1 * 100).toFixed(1) + '% 不在正常區間 ' + NORMAL_ETR.map((x) => x * 100).join('–') + '%，不能只歸因於稅前淨利' : '稅前淨利變動不是主因（占 ' + base.pbt_share_pct.toFixed(0) + '%）') + '，仍需附註或公告佐證。');
  return base;
}
/** 合併判定：附註引文判定（quote_verdict）與數字分解分開保存；引文仍待查而數字能解釋時，升為「已由數字解釋」。 */
export function finalize(flag, quoteInterp, decomp) {
  const out = { ...quoteInterp, quote_verdict: quoteInterp.verdict, decomposition: decomp };
  if (quoteInterp.verdict === '仍待查' && decomp && decomp.explains_flag) { out.verdict = '已由數字解釋'; out.missing = null; }
  return out;
}

/** 寫進後端的三段文字（原因／佐證資料／結果分析）。全部由已取得的引文、數字組成；沒有佐證就明說「尚未查明」，不編原因。 */
export function explainFlag(f, it) {
  const q = (it.quotes || [])[0]; const d = it.decomposition; const pdf = it.pdf;
  const head = f.roc + ' 年 Q' + f.q + ' ' + f.name + '（' + f.code + '）' + f.account + ' ' + fmt(f.amount) + ' 千元，基準 ' + fmt(f.baseline) + '，差 ' + fmt(f.difference) + (f.pct == null ? '' : '（' + (f.pct >= 0 ? '+' : '') + f.pct.toFixed(1) + '%）') + '；規則 ' + f.rule + '。';
  let cause;
  if (it.quote_verdict === '已解讀' || it.quote_verdict === '部分解讀') cause = '財報所得稅附註列出「' + q.text + '」（第 ' + q.page + ' 頁，' + fmt(q.amount_thousand) + ' 千元），涵蓋此筆差額 ' + q.coverage_pct + '%' + (it.quote_verdict === '部分解讀' ? '，其餘仍待查' : '') + '。';
  else if (it.verdict === '已由數字解釋') cause = '由財報數字計算：' + d.statement;
  else cause = '尚未查明。' + (it.missing || '') + (d && d.applicable ? '（數字分解：' + d.statement + '）' : d ? '（數字分解不適用：' + d.reason + '）' : '');
  const evidence = { pdf_url: pdf ? pdf.url : null, pdf_sha256: pdf ? pdf.sha256 : null, pdf_page: q ? q.page : null, quote: q ? q.text : null, quote_amount_thousand: q ? q.amount_thousand : null, quote_coverage_pct: q ? q.coverage_pct : null, financial_report_url: f.source.url, source_file: f.source.zip + '!' + f.source.file, source_element: f.source.element, source_context: f.source.context,
    amounts_thousand: { amount: f.amount, baseline: f.baseline, difference: f.difference, ...(d && d.applicable ? { tax_now: d.tax_now, tax_prior: d.tax_prior, pbt_now: d.pbt_now, pbt_prior: d.pbt_prior, pbt_effect: d.pbt_effect, rate_effect: d.rate_effect } : {}) } };
  const tier = { '已解讀': '附註原文已說明主要原因', '部分解讀': '附註原文只說明一部分', '已由數字解釋': '稅前淨利變動（財報數字）可解釋稅額變動', '仍待查': '尚無足夠佐證' }[it.verdict];
  const analysis = head + '結論：' + it.verdict + '（' + tier + '）。' + (d && d.applicable ? '分解（由財報數字計算，' + d.basis + '）：稅額 ' + fmt(d.tax_prior) + ' → ' + fmt(d.tax_now) + '，稅前淨利 ' + fmt(d.pbt_prior) + ' → ' + fmt(d.pbt_now) + (d.pbt_effect == null ? '' : '，稅前淨利效應 ' + fmt(d.pbt_effect) + '、稅率效應 ' + fmt(d.rate_effect)) + '。' : '') + (it.verdict === '仍待查' ? '已列入重試佇列，下一步：調閱更細的稅務說明。' : '') + LABEL;
  return { cause, analysis, evidence };
}
