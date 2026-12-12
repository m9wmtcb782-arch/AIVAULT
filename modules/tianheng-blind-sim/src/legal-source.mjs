/**
 * 天衡第二階段｜法律資料來源管理模組（legal-source）
 * 資料只來自 data/legal/*.json（由 tools/fetch-legal-sources.mjs 從全國法規資料庫官方頁面抓取）。
 * 本模組不補寫任何條文；無法確認者一律回傳 NOT VERIFIED。瀏覽器與 Node 皆可使用。
 */
export const NOT_VERIFIED = 'NOT VERIFIED';
export const LAW_IDS = ['audit-act', 'audit-act-enforcement-rules', 'central-regulation-standard-act'];

async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(String(text));
  if (globalThis.crypto && globalThis.crypto.subtle) {
    const buf = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  const { createHash } = await import('node:crypto');
  return createHash('sha256').update(bytes).digest('hex');
}
export { sha256Hex };

/** 讀取資料集：瀏覽器用 fetch（相對本模組位置），Node 用 fs。 */
export async function loadLaw(id) {
  const url = new URL('../data/legal/' + id + '.json', import.meta.url);
  if (url.protocol === 'file:') {
    const { readFile } = await import('node:fs/promises');
    return JSON.parse(await readFile(url, 'utf8'));
  }
  const res = await fetch(url.href, { cache: 'no-cache' });
  if (!res.ok) throw new Error('法規資料集讀取失敗 HTTP ' + res.status + '：' + id);
  return res.json();
}

/** 回傳 { lawsById, primary }；primary 預設為審計法。 */
export async function loadLawSet(ids = LAW_IDS) {
  const laws = await Promise.all(ids.map(loadLaw));
  const lawsById = {};
  for (const l of laws) lawsById[l.id] = l;
  return { lawsById, primary: lawsById['audit-act'] || laws[0] };
}

export function findArticle(law, no) {
  return (law && law.articles || []).find((a) => a.no === String(no)) || null;
}

/** 可追溯來源編號：<pcode>#<條號>@<sha256 前 12 碼> */
export function sourceRef(law, no) {
  const a = findArticle(law, no);
  if (!a) return { ref: law.pcode + '#' + no + '@' + NOT_VERIFIED, status: NOT_VERIFIED };
  return {
    ref: law.pcode + '#' + a.no + '@' + a.sha256.slice(0, 12),
    law_name: law.name, article: a.label, url: a.source_url, fetched_at: a.fetched_at, sha256: a.sha256,
    status: 'VERIFIED_FETCHED'
  };
}

/** 依來源編號回溯，並重新計算 SHA-256 確認條文未被改寫。 */
export async function traceSource(lawSet, ref) {
  const m = /^([A-Z0-9]+)#([\d\-]+)@([0-9a-f]{12})$/.exec(String(ref || ''));
  if (!m) return { ok: false, reason: '來源編號格式不符或為 NOT VERIFIED', ref };
  const law = Object.values(lawSet.lawsById).find((l) => l.pcode === m[1]);
  if (!law) return { ok: false, reason: '資料集內無此法規', ref };
  const a = findArticle(law, m[2]);
  if (!a) return { ok: false, reason: '資料集內無此條文', ref };
  const actual = await sha256Hex(a.text);
  const ok = actual === a.sha256 && actual.startsWith(m[3]);
  return { ok, ref, law_name: law.name, article: a.label, url: a.source_url, fetched_at: a.fetched_at, text: a.text, recomputed_sha256: actual, reason: ok ? '條文雜湊相符' : '雜湊不符：條文可能被改寫' };
}

/** 字元層級 LCS 差異（條文長度有限，O(n·m) 可接受）。輸入應先正規化。 */
export function diffText(a, b) {
  const A = [...String(a || '')], B = [...String(b || '')];
  const n = A.length, m = B.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = [];
  const push = (type, ch) => { const last = out[out.length - 1]; if (last && last.type === type) last.text += ch; else out.push({ type, text: ch }); };
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) { push('same', A[i]); i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) { push('removed', A[i]); i++; } else { push('added', B[j]); j++; }
  }
  while (i < n) push('removed', A[i++]);
  while (j < m) push('added', B[j++]);
  return out;
}
export const normalizeForCompare = (t) => String(t || '').replace(/\s+/g, '');

/** 依沿革與已抓取版本，列出本條之沿革與版本比較。 */
export function articleHistory(law, no) {
  const cur = findArticle(law, no);
  const mentioned = (law.history || []).filter((h) => (h.articles_mentioned || []).includes(String(no)));
  const wholeText = (law.history || []).filter((h) => h.whole_text);
  const fetched = (law.versions || []).filter((v) => v.status === 'VERIFIED_FETCHED').sort((x, y) => x.lnndate.localeCompare(y.lnndate));
  const chain = fetched.map((v) => {
    const a = (v.articles || []).find((x) => x.no === String(no));
    return { version_date: v.version_date_iso, url: v.url, text: a ? a.text : null };
  });
  if (cur) chain.push({ version_date: law.latest_amendment_date.iso, url: law.source.law_all_url, text: cur.text, current: true });
  const comparisons = [];
  for (let k = 1; k < chain.length; k++) {
    const before = normalizeForCompare(chain[k - 1].text), after = normalizeForCompare(chain[k].text);
    comparisons.push({ from: chain[k - 1].version_date, to: chain[k].version_date, changed: before !== after, diff: before !== after ? diffText(before, after) : [] });
  }
  return {
    article: cur ? cur.label : '第 ' + no + ' 條',
    history_entries_mentioning: mentioned.map((h) => ({ seq: h.seq, date: h.date_iso, raw: h.raw })),
    whole_text_revisions: wholeText.map((h) => ({ seq: h.seq, date: h.date_iso, raw: h.raw })),
    fetched_versions: chain.map((c) => ({ version_date: c.version_date, url: c.url, has_text: !!c.text, current: !!c.current })),
    comparisons,
    older_text_status: NOT_VERIFIED + '：早於 ' + (chain[0] ? chain[0].version_date : '—') + ' 之條文內容未抓取，不得自行補寫。',
    legislative_reasons_status: NOT_VERIFIED + '：立法理由／立法院議事紀錄未自官方來源取得。'
  };
}

/** 適用期間：以「現行文字最早出現於哪個已抓取版本」推定起點。 */
export function applicablePeriod(law, no) {
  const h = articleHistory(law, no);
  const cur = findArticle(law, no);
  if (!cur) return { from: null, to: null, status: NOT_VERIFIED, basis: '資料集內無此條' };
  let from = null, status = NOT_VERIFIED, basis = '';
  const changes = h.comparisons.filter((c) => c.changed);
  if (changes.length) {
    const last = changes[changes.length - 1];
    from = last.to; status = 'VERIFIED_FETCHED';
    basis = '比較官方歷史版本：' + last.from + ' 版與 ' + last.to + ' 版文字不同，現行文字自 ' + last.to + ' 修正公布版起適用（生效日另見生效日期欄）。';
  } else {
    from = h.fetched_versions[0] ? h.fetched_versions[0].version_date : null;
    basis = '已抓取之各版本（' + h.fetched_versions.map((v) => v.version_date).join('、') + '）文字相同；至遲自 ' + from + ' 版起適用，更早起點 NOT VERIFIED。';
  }
  return { from, to: cur.deleted ? from : '迄今（抓取時 ' + cur.fetched_at + ' 仍為現行）', status, basis };
}

/** 生效日期：只在官方條文明定「自公布日施行」時，依中央法規標準法第13條推定；仍標示為推定。 */
export function effectiveDate(lawSet, law) {
  const lastArt = (law.articles || []).find((a) => /本法自公布日施行/.test(a.text));
  const crsa = lawSet.lawsById['central-regulation-standard-act'];
  const art13 = crsa && findArticle(crsa, '13');
  const iso = law.latest_amendment_date && law.latest_amendment_date.iso;
  if (!lastArt || !art13 || !iso || !/起算至第三日起發生效力/.test(art13.text)) return { value: null, status: NOT_VERIFIED, basis: '缺少施行條款或中央法規標準法第13條資料' };
  const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 2);
  return {
    value: d.toISOString().slice(0, 10),
    status: 'DERIVED（依官方條文推定，非官方頁面直接載明）',
    basis: law.name + lastArt.label + '「' + lastArt.text.split('\n')[0] + '」＋中央法規標準法第13條「' + art13.text + '」；以最近修正公布日 ' + iso + ' 起算至第三日。個別條文另有施行日期者（例如第59條由審計部定之）不適用此推定。',
    refs: [sourceRef(law, lastArt.no).ref, sourceRef(crsa, '13').ref]
  };
}

/** 失效或修正提示。 */
export function amendmentWarnings(law, no, now = new Date()) {
  const a = findArticle(law, no);
  const out = [];
  if (!a) { out.push({ level: 'error', text: '資料集內查無' + law.name + '第' + no + '條，NOT VERIFIED。' }); return out; }
  if (a.deleted) out.push({ level: 'warn', text: a.label + '已刪除（官方條文顯示「（刪除）」），不得作為現行依據。' });
  const latest = (law.history || [])[0];
  if (latest && (latest.articles_mentioned || []).includes(String(no))) out.push({ level: 'info', text: a.label + '於最近一次修正（' + latest.date_iso + '）被修正：' + latest.raw });
  const h = articleHistory(law, no);
  for (const c of h.comparisons) if (c.changed) out.push({ level: 'info', text: a.label + '於 ' + c.from + '→' + c.to + ' 版本間文字有變動（見版本比較）。' });
  const ageDays = (now - new Date(a.fetched_at)) / 86400000;
  if (ageDays > 30) out.push({ level: 'warn', text: '條文抓取已逾 ' + Math.floor(ageDays) + ' 天，最新版本 NOT VERIFIED，請重新執行抓取腳本。' });
  return out;
}

/** 單一條文完整來源資訊（施工一所要求的十項欄位）。 */
export function articleRecord(lawSet, lawId, no, now = new Date()) {
  const law = lawSet.lawsById[lawId];
  const a = findArticle(law, no);
  return {
    law_name: law.name,
    article_no: a ? a.label : '第 ' + no + ' 條（' + NOT_VERIFIED + '）',
    text: a ? a.text : null,
    text_status: a ? 'VERIFIED_FETCHED（官方原文，未改寫）' : NOT_VERIFIED,
    promulgation_date: law.promulgation_date,
    latest_amendment_date: law.latest_amendment_date,
    effective_date: effectiveDate(lawSet, law),
    version: law.current_version,
    official_url: a ? a.source_url : law.source.law_all_url,
    fetched_at: a ? a.fetched_at : null,
    sha256: a ? a.sha256 : null,
    source_ref: sourceRef(law, no).ref,
    applicable_period: applicablePeriod(law, no),
    history: articleHistory(law, no),
    warnings: amendmentWarnings(law, no, now)
  };
}
