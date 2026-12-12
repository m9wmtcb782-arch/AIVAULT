#!/usr/bin/env node
/**
 * 天衡第二階段：從全國法規資料庫（法務部官方網站 law.moj.gov.tw）抓取法規全文、沿革與歷史版本，
 * 產生 data/legal/<id>.json。只做「抓取＋解析」，不補寫任何條文；解析不到的欄位一律標示 NOT VERIFIED。
 * 用法：node tools/fetch-legal-sources.mjs           （更新全部）
 *       node tools/fetch-legal-sources.mjs --offline （只用 data/legal/raw 內已存原始頁重新解析）
 * 不使用任何付費 API，不需要金鑰。
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '..', 'data', 'legal');
const RAW = join(OUT, 'raw');
const BASE = 'https://law.moj.gov.tw/LawClass/';
const OFFLINE = process.argv.includes('--offline');

/** 要抓的法規。old_versions 的 lnndate 取自沿革頁所列各次修正公布日期；抓不到者會記錄為 NOT VERIFIED。 */
export const LAWS = [
  { id: 'audit-act', pcode: 'U0010001', name: '審計法', old_versions: ['20150617', '19981111'] },
  { id: 'audit-act-enforcement-rules', pcode: 'U0010002', name: '審計法施行細則', old_versions: [] },
  { id: 'central-regulation-standard-act', pcode: 'A0030133', name: '中央法規標準法', old_versions: [], only_articles: ['13', '14', '18', '21', '22'] }
];

const sha256 = (s) => createHash('sha256').update(s, 'utf8').digest('hex');

async function getPage(url, rawName) {
  const rawPath = join(RAW, rawName);
  if (OFFLINE) {
    const body = await readFile(rawPath, 'utf8');
    const meta = JSON.parse(await readFile(rawPath + '.meta.json', 'utf8'));
    return { body, fetched_at: meta.fetched_at, status: meta.status };
  }
  const res = await fetch(url, { headers: { 'User-Agent': 'AIVAULT-Tianheng-LegalSource/1.0 (+https://m9wmtcb782-arch.github.io/AIVAULT/)' } });
  const body = await res.text();
  const fetched_at = new Date().toISOString();
  await writeFile(rawPath, body);
  await writeFile(rawPath + '.meta.json', JSON.stringify({ url, status: res.status, fetched_at, sha256: sha256(body) }, null, 2));
  return { body, fetched_at, status: res.status };
}

const decode = (s) => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const strip = (s) => decode(s.replace(/<[^>]+>/g, '')).trim();

const CN_DIGIT = { 零: 0, 〇: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
/** 中文數字（至千）轉整數；無法解析回傳 null。 */
export function cnNum(s) {
  if (!s) return null;
  let total = 0, cur = 0;
  for (const ch of s) {
    if (ch in CN_DIGIT) cur = CN_DIGIT[ch];
    else if (ch === '十') { total += (cur || 1) * 10; cur = 0; }
    else if (ch === '百') { total += (cur || 1) * 100; cur = 0; }
    else if (ch === '千') { total += (cur || 1) * 1000; cur = 0; }
    else return null;
  }
  return total + cur;
}
/** 「中華民國一百零四年十二月九日」→ 2015-12-09；解析失敗回傳 null。 */
export function rocCnDateToIso(s) {
  const m = /中華民國([零〇一二三四五六七八九十百]+)年([零〇一二三四五六七八九十]+)月([零〇一二三四五六七八九十]+)日/.exec(s || '');
  if (!m) return null;
  const y = cnNum(m[1]), mo = cnNum(m[2]), d = cnNum(m[3]);
  if (y == null || mo == null || d == null) return null;
  return String(y + 1911) + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
}
/** 「民國 104 年 12 月 09 日」→ 2015-12-09 */
export function rocNumDateToIso(s) {
  const m = /民國\s*(\d+)\s*年\s*(\d+)\s*月\s*(\d+)\s*日/.exec(s || '');
  if (!m) return null;
  return String(Number(m[1]) + 1911) + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');
}

export function parseHeader(html) {
  const pick = (id) => { const m = new RegExp('id="' + id + '"[\\s\\S]*?<td>([\\s\\S]*?)</td>').exec(html); return m ? strip(m[1]) : null; };
  const name = (/id="hlLawName"[^>]*>([^<]+)</.exec(html) || [])[1] || null;
  const cat = (/法規類別：<\/th>\s*<td>([\s\S]*?)<\/td>/.exec(html) || [])[1];
  return {
    name: name ? decode(name).trim() : null,
    promulgation_date_roc: pick('trLNODate'),
    amendment_date_roc: pick('trLNNDate'),
    category: cat ? strip(cat) : null
  };
}

/** 解析「所有條文」頁（現行版 law-article/line-* 格式，或歷史版 col-data text-pre 格式）。 */
export function parseArticles(html) {
  const start = html.indexOf('law-reg-content');
  const body = start >= 0 ? html.slice(start) : html;
  const out = [];
  const marks = [...body.matchAll(/<div class="h3 char-\d+">([\s\S]*?)<\/div>|<div class="row">\s*<div class="col-no">/g)];
  let chapter = null;
  for (let i = 0; i < marks.length; i++) {
    const m = marks[i];
    if (m[1] != null) { chapter = strip(m[1]).replace(/\s+/g, ' '); continue; }
    const seg = body.slice(m.index, i + 1 < marks.length ? marks[i + 1].index : m.index + 20000);
    const lm = /第\s*([\d\-]+)\s*條/.exec(seg);
    if (!lm) continue;
    const no = lm[1];
    let lines;
    if (seg.includes('law-article')) {
      lines = [...seg.matchAll(/<div class="line-\d+[^"]*">([\s\S]*?)<\/div>/g)].map((x) => strip(x[1]));
    } else {
      const t = /<div class="col-data[^"]*">([\s\S]*?)<\/div>/.exec(seg);
      lines = t ? [strip(t[1])] : [];
    }
    const text = lines.join('\n').trim();
    if (!text) continue;
    out.push({ no, label: '第 ' + no + ' 條', chapter, lines, text, deleted: /^（刪除）$/.test(text) });
  }
  return out;
}

/** 比對用正規化：歷史版頁面以固定寬度斷行，故比對前移除所有空白與換行（原文另存，不改寫）。 */
export const normalizeForCompare = (t) => String(t || '').replace(/\s+/g, '');

export function parseHistory(html) {
  const out = [];
  for (const m of html.matchAll(/<div class="col-data text-pre">([\s\S]*?)<\/div>/g)) {
    const raw = strip(m[1]).replace(/\s+/g, ' ');
    const seq = Number((/^(\d+)\./.exec(raw) || [])[1]);
    const date = rocCnDateToIso(raw.replace(/\s+/g, ''));
    const arts = [];
    const am = /(?:修正公布|增訂|刪除)(?:第\s*)?([\d、\s\-]+)\s*條/g;
    let x;
    while ((x = am.exec(raw))) for (const n of x[1].split('、')) { const t = n.trim(); if (t) arts.push(t); }
    out.push({ seq, raw, date_iso: date, whole_text: /全文/.test(raw), articles_mentioned: [...new Set(arts)] });
  }
  return out.sort((a, b) => b.seq - a.seq);
}

async function buildLaw(spec) {
  const allUrl = BASE + 'LawAll.aspx?pcode=' + spec.pcode;
  const histUrl = BASE + 'LawHistory.aspx?pcode=' + spec.pcode;
  const all = await getPage(allUrl, spec.pcode + '-LawAll.html');
  const hist = await getPage(histUrl, spec.pcode + '-LawHistory.html');
  const head = parseHeader(hist.body);
  const headAll = parseHeader(all.body);
  let articles = parseArticles(all.body);
  if (spec.only_articles) articles = articles.filter((a) => spec.only_articles.includes(a.no));
  articles = articles.map((a) => ({
    ...a,
    sha256: sha256(a.text),
    normalized_sha256: sha256(normalizeForCompare(a.text)),
    source_url: BASE + 'LawSingle.aspx?pcode=' + spec.pcode + '&flno=' + a.no,
    source_page: allUrl,
    fetched_at: all.fetched_at
  }));
  const history = parseHistory(hist.body);
  const versions = [];
  for (const d of spec.old_versions) {
    const u = BASE + 'LawOldVer.aspx?pcode=' + spec.pcode + '&lnndate=' + d + '&lser=001';
    try {
      const pg = await getPage(u, spec.pcode + '-OldVer-' + d + '.html');
      const arts = parseArticles(pg.body);
      versions.push({ lnndate: d, version_date_iso: d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6), url: u, http_status: pg.status, fetched_at: pg.fetched_at, page_sha256: sha256(pg.body), status: arts.length ? 'VERIFIED_FETCHED' : 'NOT VERIFIED', articles: arts.map((a) => ({ no: a.no, text: a.text, sha256: sha256(a.text), normalized_sha256: sha256(normalizeForCompare(a.text)), deleted: a.deleted })) });
    } catch (err) {
      versions.push({ lnndate: d, url: u, status: 'NOT VERIFIED', error: String(err && err.message || err) });
    }
  }
  const promIso = rocNumDateToIso(head.promulgation_date_roc);
  const amendIso = rocNumDateToIso(head.amendment_date_roc || headAll.amendment_date_roc);
  return {
    schema: 'aivault.tianheng.legal-source.v1',
    id: spec.id,
    pcode: spec.pcode,
    name: head.name || headAll.name || spec.name,
    category: head.category || headAll.category,
    authority_site: '全國法規資料庫（法務部）',
    source: {
      law_all_url: allUrl,
      history_url: histUrl,
      law_all_fetched_at: all.fetched_at,
      law_all_http_status: all.status,
      law_all_page_sha256: sha256(all.body),
      history_fetched_at: hist.fetched_at,
      history_page_sha256: sha256(hist.body)
    },
    promulgation_date: { roc: head.promulgation_date_roc, iso: promIso, status: promIso ? 'VERIFIED_FETCHED' : 'NOT VERIFIED' },
    latest_amendment_date: { roc: head.amendment_date_roc || headAll.amendment_date_roc, iso: amendIso, status: amendIso ? 'VERIFIED_FETCHED' : 'NOT VERIFIED' },
    effective_date: { value: null, status: 'NOT VERIFIED', note: '官方「所有條文」及「沿革」頁未直接載明全法施行（生效）日期；本模組不自行補寫。可依中央法規標準法第13、14條另行推定，但推定結果仍標示 NOT VERIFIED。' },
    current_version: { label: amendIso ? '現行版（' + amendIso + ' 修正）' : 'NOT VERIFIED', is_latest: 'VERIFIED_AT_FETCH_TIME', note: '「最新版」僅代表抓取當時官方頁面所示版本；抓取後如有修正須重新執行本腳本。' },
    history,
    versions,
    articles
  };
}

async function main() {
  await mkdir(RAW, { recursive: true });
  const index = [];
  for (const spec of LAWS) {
    const data = await buildLaw(spec);
    await writeFile(join(OUT, spec.id + '.json'), JSON.stringify(data, null, 2) + '\n');
    index.push({ id: spec.id, name: data.name, pcode: spec.pcode, articles: data.articles.length, versions: data.versions.map((v) => v.lnndate + ':' + v.status), fetched_at: data.source.law_all_fetched_at });
    console.log(spec.id, data.name, 'articles=' + data.articles.length, 'history=' + data.history.length, 'versions=' + data.versions.map((v) => v.lnndate + ':' + v.status + ':' + (v.articles || []).length).join(','));
  }
  await writeFile(join(OUT, 'index.json'), JSON.stringify({ generated_at: new Date().toISOString(), laws: index }, null, 2) + '\n');
}

if (import.meta.url === 'file://' + process.argv[1]) main().catch((e) => { console.error(e); process.exit(1); });
