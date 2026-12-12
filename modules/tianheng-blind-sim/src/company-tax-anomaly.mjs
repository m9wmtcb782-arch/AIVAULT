/** 天衡：公司層級稅務異常引擎（上市櫃公司公開財報，MOPS XBRL）。純規則、可重現，不用 LLM 猜測。
 * 金額單位：千元。結果僅為「待查核線索／非違法判定」。個別納稅人申報資料依稅捐稽徵法第33條保密，本引擎只用公司依法公開之財報。 */
export const LABEL = '待查核線索／非違法判定';
export const M = 50000; // 重大性門檻：5,000 萬元（千元）
export const RULES = {
  ETR_SELF: '有效稅率（所得稅費用÷稅前淨利，累計）與公司自身歷年同期中位數差 ≥ 15 個百分點',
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
        if (hist.length >= 2) { const h = med(hist); if (Math.abs(e - h) >= 0.15) flags.push(mkFlag(r, 'ETR_SELF', '所得稅費用（累計）', r.tax_ytd, h * r.pbt_ytd, { el: 'tax_ytd', ctx: ytdCtx(r), more: { etr: e, etr_baseline: h, pbt: r.pbt_ytd } })); }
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
