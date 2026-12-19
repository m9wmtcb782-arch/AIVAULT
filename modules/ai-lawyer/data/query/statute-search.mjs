/**
 * AIVAULT AI LAWYER — Bot 02（Wave 3）
 * 繁中法規搜尋、版本差異、引用驗證
 *
 * - 純 Node 內建模組；不連網、不寫資料庫。
 * - 條號雙向正規化：第一百八十四條 ↔ 第 184 條；第六條之一 / 第 6 條之 1 ↔ 第 6-1 條；
 *   支援千位以內中文數字，以及 項 / 款 / 目 / 前段 / 後段 / 但書 等後綴。
 * - 驗證狀態只用 5 種含空格字串；生效區間採半開 [effective_from, effective_to)。
 * - 日期、條文或雜湊缺漏時不猜測，回 NOT VERIFIED 與原因代碼。
 */

import {
  STANDARD_COLUMNS,
  canonicalizeContent,
  contentSha256,
  isDate,
} from "../core/versioning-core.mjs";

const DIGITS = { 零: 0, "〇": 0, "○": 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const UNITS = { 十: 10, 百: 100, 千: 1000 };
const CN_CHARS = "零〇○一二三四五六七八九十百千";

/** 中文或阿拉伯數字 → 整數（支援到千位，例如 一千零五十二 = 1052、十五 = 15、二十 = 20） */
export function numeralToInt(s) {
  if (s === null || s === undefined) return null;
  const t = String(s).replace(/\s+/g, "");
  if (!t) return null;
  if (/^[0-9]+$/.test(t)) return Number(t);
  let total = 0;
  let cur = null;
  let lastUnit = Infinity;
  for (const ch of t) {
    if (ch in DIGITS) {
      if (cur !== null && cur !== 0) return null; // 連續兩個數字（如「一二」）不視為合法條號
      cur = DIGITS[ch];
    } else if (ch in UNITS) {
      const u = UNITS[ch];
      if (u >= lastUnit) return null;
      total += (cur === null || cur === 0 ? 1 : cur) * u;
      cur = null;
      lastUnit = u;
    } else {
      return null;
    }
  }
  return total + (cur ?? 0);
}

const CN_DIGIT_CHARS = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];

/** 整數 → 法規條號慣用中文數字（1052 → 一千零五十二；115 → 一百十五；15 → 十五；20 → 二十） */
export function intToCnNumeral(n) {
  n = Number(n);
  if (!Number.isInteger(n) || n < 0 || n > 9999) return null;
  if (n < 10) return CN_DIGIT_CHARS[n];
  const units = [[1000, "千"], [100, "百"], [10, "十"]];
  let out = "";
  let rest = n;
  let zeroPending = false;
  let started = false;
  for (const [u, name] of units) {
    const d = Math.floor(rest / u);
    rest %= u;
    if (d > 0) {
      if (zeroPending) out += "零";
      if (!(u === 10 && d === 1 && !started)) out += CN_DIGIT_CHARS[d];
      out += name;
      started = true;
      zeroPending = false;
    } else if (started && rest > 0) {
      zeroPending = true;
    }
  }
  if (rest > 0) {
    if (zeroPending) out += "零";
    out += CN_DIGIT_CHARS[rest];
  }
  return out;
}

const NUM = "([0-9]+|[" + CN_CHARS + "]+)";
const ARTICLE_REF_RE = new RegExp(
  "第\\s*" + NUM + "\\s*(?:[-－–]\\s*" + NUM + "|條\\s*之\\s*" + NUM + ")?\\s*條?" +
  "(?:\\s*第\\s*" + NUM + "\\s*項)?" +
  "(?:\\s*第\\s*" + NUM + "\\s*款)?" +
  "(?:\\s*第\\s*" + NUM + "\\s*目)?" +
  "\\s*(前段|後段|中段|但書)?"
);

function keyOf(main, sub) {
  return sub === null || sub === undefined ? String(main) : main + "-" + sub;
}

/**
 * 解析條號引用。
 * 回傳 { article_key, article_no, sub_no, paragraph_no, subparagraph_no, item_no, segment, raw } 或 null。
 * 若沒有「第」「條」等標記且只是純文字，回傳 null。
 */
export function parseArticleReference(input) {
  if (typeof input !== "string") return null;
  const s = input.normalize("NFKC").replace(/[０-９]/g, (c) => c);
  const m = s.match(ARTICLE_REF_RE);
  if (!m) return null;
  const hasMarker = /第/.test(m[0]) || /條/.test(m[0]);
  if (!hasMarker) return null;
  // 「第 6-1 條」形式必須有「條」或連字號；避免把「第 3 項」誤判為條
  if (!/條/.test(m[0]) && !/[-－–]/.test(m[0])) return null;
  const main = numeralToInt(m[1]);
  if (main === null) return null;
  const subRaw = m[2] ?? m[3] ?? null;
  const sub = subRaw === null ? null : numeralToInt(subRaw);
  if (subRaw !== null && sub === null) return null;
  const conv = (x) => (x === undefined || x === null ? null : numeralToInt(x));
  return {
    article_key: keyOf(main, sub),
    article_no: main,
    sub_no: sub,
    paragraph_no: conv(m[4]),
    subparagraph_no: conv(m[5]),
    item_no: conv(m[6]),
    segment: m[7] ?? null,
    raw: m[0].trim(),
    index: m.index,
  };
}

function suffixCn(ref) {
  let s = "";
  if (ref.paragraph_no) s += "第" + intToCnNumeral(ref.paragraph_no) + "項";
  if (ref.subparagraph_no) s += "第" + intToCnNumeral(ref.subparagraph_no) + "款";
  if (ref.item_no) s += "第" + intToCnNumeral(ref.item_no) + "目";
  if (ref.segment) s += ref.segment;
  return s;
}

function suffixArabic(ref) {
  let s = "";
  if (ref.paragraph_no) s += "第 " + ref.paragraph_no + " 項";
  if (ref.subparagraph_no) s += "第 " + ref.subparagraph_no + " 款";
  if (ref.item_no) s += "第 " + ref.item_no + " 目";
  if (ref.segment) s += ref.segment;
  return s;
}

/**
 * 條號雙向正規化。style:
 *   "key"    → "184" / "6-1"
 *   "arabic" → "第 184 條" / "第 6-1 條"（MOJ OpenAPI 形式）
 *   "zh"     → "第一百八十四條" / "第六條之一"
 * 後綴（項、款、目、前段…）會保留。
 */
export function normalizeArticleReference(input, style = "key") {
  const ref = typeof input === "object" && input !== null ? input : parseArticleReference(typeof input === "string" && !/^第/.test(input.trim()) && /^[0-9]+(-[0-9]+)?$/.test(input.trim()) ? "第 " + input.trim() + " 條" : input);
  if (!ref) return null;
  if (style === "key") return ref.article_key;
  if (style === "arabic") {
    return "第 " + ref.article_key + " 條" + (suffixArabic(ref) ? " " + suffixArabic(ref) : "");
  }
  if (style === "zh") {
    return "第" + intToCnNumeral(ref.article_no) + "條" + (ref.sub_no ? "之" + intToCnNumeral(ref.sub_no) : "") + suffixCn(ref);
  }
  throw new Error("UNKNOWN_STYLE: " + style);
}

/** 從查詢文字中分離法規名稱與條號 */
export function splitStatuteQuery(query) {
  if (typeof query !== "string") return { statute_title: "", reference: null };
  const ref = parseArticleReference(query);
  let title = query;
  if (ref) title = query.slice(0, ref.index) + query.slice(ref.index + ref.raw.length);
  return { statute_title: title.replace(/[\s　]+/g, "").trim(), reference: ref };
}

const EXCLUDED_STATUS = new Set(["RETRACTED", "QUARANTINED"]);

function visible(r) {
  return r && !EXCLUDED_STATUS.has(r.record_status ?? "ACTIVE") && r.ingestion_status !== "HALTED_VERSION_CONFLICT";
}

function normText(s) {
  return String(s ?? "").normalize("NFKC").replace(/[\s　]+/g, "").toLowerCase();
}

/**
 * 關鍵字／條號搜尋。
 * data = { statutes: [...], versions: [...], articles: [...], records: [...] }
 *   statutes: { id, statute_code, title, jurisdiction_code, status }
 *   versions: { id, statute_id, version_label, effective_from, effective_to, is_current, content_sha256 }
 *   articles: { id, statute_id, version_id, entry_type, article_key, article_no_raw, content, content_sha256 }
 *   records（選填）: 標準 20 欄位紀錄，含 record_status；用來排除 RETRACTED / QUARANTINED 版本
 * options = { jurisdiction, statute_title, statute_code, version_id, current_only, limit }
 */
export function searchStatutes(query, data = {}, options = {}) {
  const limit = Math.min(Math.max(Number(options.limit) || 20, 1), 200);
  // Wave 7：法域隔離。非 TW 法域若資料集中沒有該法域已驗證法規，不回退 TW。
  if (options.jurisdiction && String(options.jurisdiction).toUpperCase() !== "TW") {
    const jur = String(options.jurisdiction).toUpperCase();
    const jurOf = (x) => String(x.jurisdiction_code ?? x.jurisdiction ?? "TW").toUpperCase();
    const indexed = (data.statutes ?? []).some((x) => jurOf(x) === jur) ||
      (data.records ?? []).some((x) => jurOf(x) === jur && x.verification_status === "CONFIRMED");
    if (!indexed) {
      return { query, jurisdiction: jur, parsed: { statute_title: null, article_key: null, paragraph_no: null, subparagraph_no: null, segment: null }, total: 0, results: [], items: [], verification_status: "NOT VERIFIED", reason: "JURISDICTION_NOT_INDEXED", reason_note: "該法域尚未建庫" };
    }
  }
  const { statute_title, reference } = splitStatuteQuery(typeof query === "string" ? query : "");
  const titleFilter = options.statute_title ?? (reference ? statute_title : "");
  const keyword = reference ? "" : normText(query);

  const excludedVersionIds = new Set();
  const excludedStatuteCodes = new Set();
  for (const rec of data.records ?? []) {
    if (!visible(rec)) {
      if (rec.version_id) excludedVersionIds.add(rec.version_id);
      if (rec.statute_version_id) excludedVersionIds.add(rec.statute_version_id);
      if (rec.metadata?.statute_version_id) excludedVersionIds.add(rec.metadata.statute_version_id);
    }
  }

  let statutes = (data.statutes ?? []).filter((s) =>
    (!options.jurisdiction || (s.jurisdiction_code ?? s.jurisdiction) === options.jurisdiction) &&
    (!options.statute_code || s.statute_code === options.statute_code) &&
    !excludedStatuteCodes.has(s.statute_code)
  );
  if (titleFilter) {
    const t = normText(titleFilter);
    statutes = statutes.filter((s) => normText(s.title).includes(t) || normText(s.short_title ?? "").includes(t));
  }
  const statuteById = new Map(statutes.map((s) => [s.id, s]));
  const versionById = new Map((data.versions ?? []).map((v) => [v.id, v]));

  const results = [];
  const titleOnly = !reference && !keyword;
  if (titleOnly) {
    for (const s of statutes) results.push({ match_type: "statute_title", statute_id: s.id, statute_code: s.statute_code, statute_title: s.title });
  } else {
    for (const a of data.articles ?? []) {
      if (a.entry_type && a.entry_type !== "article") continue;
      const s = statuteById.get(a.statute_id);
      if (!s) continue;
      if (excludedVersionIds.has(a.version_id)) continue;
      if (options.version_id && a.version_id !== options.version_id) continue;
      const v = versionById.get(a.version_id);
      if (options.current_only && v && v.is_current === false) continue;
      let match = false;
      let match_type = null;
      if (reference) {
        if (a.article_key === reference.article_key) { match = true; match_type = "article_no"; }
      } else if (keyword) {
        if (normText(a.content).includes(keyword)) { match = true; match_type = "keyword"; }
        else if (normText(s.title).includes(keyword)) { match = true; match_type = "statute_title"; }
      }
      if (!match) continue;
      results.push({
        match_type,
        statute_id: s.id,
        statute_code: s.statute_code,
        statute_title: s.title,
        version_id: a.version_id,
        version_label: v?.version_label ?? null,
        effective_from: v?.effective_from ?? null,
        effective_to: v?.effective_to ?? null,
        article_id: a.id,
        article_key: a.article_key,
        article_no_raw: a.article_no_raw ?? null,
        article_no_zh: a.article_key ? normalizeArticleReference(a.article_key, "zh") : null,
        paragraph_no: reference?.paragraph_no ?? null,
        content: a.content,
        content_sha256: a.content_sha256 ?? null,
      });
    }
  }
  return {
    query,
    parsed: { statute_title: titleFilter || null, article_key: reference?.article_key ?? null, paragraph_no: reference?.paragraph_no ?? null, subparagraph_no: reference?.subparagraph_no ?? null, segment: reference?.segment ?? null },
    total: results.length,
    results: results.slice(0, limit),
    excluded_rule: "排除 record_status 為 RETRACTED / QUARANTINED 或 ingestion_status 為 HALTED_VERSION_CONFLICT 的版本",
  };
}

function articleMap(version) {
  const list = Array.isArray(version?.articles) ? version.articles : [];
  const map = new Map();
  for (const a of list) {
    if (a.entry_type && a.entry_type !== "article") continue;
    const key = a.article_key ?? null;
    if (!key) continue;
    map.set(key, a);
  }
  return map;
}

function intervalOf(v) {
  return {
    version_label: v?.version_label ?? null,
    effective_from: isDate(v?.effective_from) ? v.effective_from : null,
    effective_to: isDate(v?.effective_to) ? v.effective_to : null,
    interval: "[" + (isDate(v?.effective_from) ? v.effective_from : "未知") + ", " + (isDate(v?.effective_to) ? v.effective_to : "開放") + ")",
    content_sha256: typeof v?.content_sha256 === "string" && /^[0-9a-f]{64}$/.test(v.content_sha256) ? v.content_sha256 : null,
    verification_status: v?.verification_status ?? "PENDING",
  };
}

/**
 * 版本差異（條層級，另附項層級差異）。
 * 每段標記 added / removed / modified / unchanged，附兩版本的半開區間與 content_sha256。
 * 日期或雜湊缺漏、或版本未確認 → verification_status = 'NOT VERIFIED'。
 */
export function diffStatuteVersions(oldVersion, newVersion, options = {}) {
  const oldMap = articleMap(oldVersion);
  const newMap = articleMap(newVersion);
  const segments = [];
  const counts = { added: 0, removed: 0, modified: 0, unchanged: 0 };
  const keys = [...new Set([...oldMap.keys(), ...newMap.keys()])];
  const order = (k) => {
    const [a, b] = String(k).split("-").map(Number);
    return a * 1000 + (b ?? 0) / 1000;
  };
  keys.sort((x, y) => order(x) - order(y));
  for (const k of keys) {
    const o = oldMap.get(k);
    const n = newMap.get(k);
    let status;
    if (o && !n) status = "removed";
    else if (!o && n) status = "added";
    else status = canonicalizeContent(o.content ?? o.text ?? "") === canonicalizeContent(n.content ?? n.text ?? "") ? "unchanged" : "modified";
    counts[status] += 1;
    if (status === "unchanged" && options.include_unchanged === false) continue;
    const seg = {
      article_key: k,
      status,
      old_text: o ? (o.content ?? o.text ?? null) : null,
      new_text: n ? (n.content ?? n.text ?? null) : null,
      old_sha256: o ? (o.content_sha256 ?? contentSha256(canonicalizeContent(o.content ?? o.text ?? ""))) : null,
      new_sha256: n ? (n.content_sha256 ?? contentSha256(canonicalizeContent(n.content ?? n.text ?? ""))) : null,
    };
    if (status === "modified" && options.paragraph_level !== false) {
      const op = canonicalizeContent(seg.old_text ?? "").split("\n");
      const np = canonicalizeContent(seg.new_text ?? "").split("\n");
      const len = Math.max(op.length, np.length);
      seg.paragraphs = [];
      for (let i = 0; i < len; i++) {
        const a = op[i];
        const b = np[i];
        const st = a === undefined ? "added" : b === undefined ? "removed" : a === b ? "unchanged" : "modified";
        seg.paragraphs.push({ line_no: i + 1, status: st, old_text: a ?? null, new_text: b ?? null });
      }
    }
    segments.push(seg);
  }
  const from = intervalOf(oldVersion);
  const to = intervalOf(newVersion);
  const reasons = [];
  if (!from.effective_from || !to.effective_from) reasons.push("EFFECTIVE_DATE_UNKNOWN");
  if (!from.content_sha256 || !to.content_sha256) reasons.push("CONTENT_HASH_MISSING");
  if (from.verification_status !== "CONFIRMED" || to.verification_status !== "CONFIRMED") reasons.push("SOURCE_NOT_VERIFIED");
  if ([...oldMap.keys(), ...newMap.keys()].length === 0) reasons.push("ARTICLES_MISSING");
  return {
    from_version: from,
    to_version: to,
    interval_rule: "[effective_from, effective_to)",
    segments,
    counts,
    verification_status: reasons.length ? "NOT VERIFIED" : "CONFIRMED",
    reasons,
  };
}

function pick20(rec) {
  if (!rec) return null;
  const out = {};
  for (const c of STANDARD_COLUMNS) out[c] = rec[c] === undefined ? null : rec[c];
  return out;
}

/**
 * 引用驗證。
 * query：例如「民法第一百八十四條第一項前段」或 { statute_title, article }。
 * records：標準 20 欄位版本紀錄（可含 statute_title / statute_code / articles）。
 * options：{ as_of_date, jurisdiction, articlesByRecordId }
 *
 * 規則：
 * - 找不到法規或條文 → NOT VERIFIED（MISSING_LEGAL_SOURCE / ARTICLE_NOT_FOUND）
 * - 有 as_of_date：依半開區間選版本；日期缺漏、未知、重疊 → NOT VERIFIED
 * - 無 as_of_date：只有單一現行版本且該版本 CONFIRMED 才可能 CONFIRMED，否則回該紀錄狀態或 NOT VERIFIED
 * - REJECTED / REQUIRES REVIEW / PENDING 原樣回傳，不升級
 */
export function verifyStatuteCitation(query, records, options = {}) {
  const q = typeof query === "string" ? splitStatuteQuery(query) : { statute_title: query?.statute_title ?? "", reference: query?.article ? parseArticleReference(/^第/.test(String(query.article)) ? String(query.article) : "第 " + query.article + " 條") : null };
  const base = { query, parsed: { statute_title: q.statute_title || null, article_key: q.reference?.article_key ?? null, paragraph_no: q.reference?.paragraph_no ?? null }, record: null, article: null, as_of_date: options.as_of_date ?? null, interval_rule: "[effective_from, effective_to)" };
  const fail = (reason, status = "NOT VERIFIED", extra = {}) => ({ ...base, verification_status: status, reason, ...extra });

  const all = (Array.isArray(records) ? records : []).filter((r) => r && r.record_status !== "RETRACTED" && r.record_status !== "QUARANTINED");
  const jur = String(options.jurisdiction ?? "TW").toUpperCase();
  const title = normText(q.statute_title);
  if (jur !== "TW" && !all.some((r) => String(r.jurisdiction ?? "TW").toUpperCase() === jur && r.verification_status === "CONFIRMED")) {
    return fail("JURISDICTION_NOT_INDEXED", "NOT VERIFIED", { reason_note: "該法域尚未建庫", jurisdiction: jur });
  }
  let candidates = all.filter((r) => String(r.jurisdiction ?? "TW").toUpperCase() === jur);
  if (title) {
    candidates = candidates.filter((r) => normText(r.statute_title ?? r.title).includes(title) || normText(r.statute_code ?? "") === title);
  }
  if (!candidates.length) return fail("MISSING_LEGAL_SOURCE");
  const distinctLaws = new Set(candidates.map((r) => r.statute_code ?? r.source_id ?? r.title));
  if (distinctLaws.size > 1) return fail("AMBIGUOUS_STATUTE", "NOT VERIFIED", { candidate_titles: [...new Set(candidates.map((r) => r.statute_title ?? r.title))] });

  let chosen = null;
  if (options.as_of_date !== undefined && options.as_of_date !== null && options.as_of_date !== "") {
    if (!isDate(options.as_of_date)) return fail("AS_OF_DATE_INVALID");
    const unknown = candidates.filter((r) => !isDate(r.effective_from));
    const hits = candidates.filter((r) => isDate(r.effective_from) && r.effective_from <= options.as_of_date && (!r.effective_to || options.as_of_date < r.effective_to));
    if (!hits.length) return fail(unknown.length ? "EFFECTIVE_DATE_UNKNOWN" : "NO_EFFECTIVE_VERSION_FOUND");
    if (hits.length > 1) return fail("AMBIGUOUS_EFFECTIVE_VERSION", "NOT VERIFIED", { match_count: hits.length });
    if (unknown.length) return fail("OTHER_VERSION_EFFECTIVE_DATE_UNKNOWN", "NOT VERIFIED", { record: pick20(hits[0]) });
    chosen = hits[0];
  } else {
    const current = candidates.filter((r) => !r.effective_to && r.record_status !== "SUPERSEDED");
    if (current.length !== 1) return fail(current.length ? "AMBIGUOUS_CURRENT_VERSION" : "CURRENT_VERSION_NOT_FOUND");
    chosen = current[0];
  }

  if (q.reference) {
    const arts = options.articlesByRecordId?.[chosen.record_id] ?? chosen.articles ?? null;
    if (!Array.isArray(arts)) return fail("ARTICLE_DATA_MISSING", "NOT VERIFIED", { record: pick20(chosen) });
    const art = arts.find((a) => (a.article_key ?? null) === q.reference.article_key && (!a.entry_type || a.entry_type === "article"));
    if (!art) return fail("ARTICLE_NOT_FOUND", "NOT VERIFIED", { record: pick20(chosen) });
    base.article = { article_key: art.article_key, article_no_raw: art.article_no_raw ?? null, content: art.content ?? null, content_sha256: art.content_sha256 ?? null };
    if (q.reference.paragraph_no) {
      const paras = art.structure?.paragraphs ?? canonicalizeContent(art.content ?? "").split("\n").filter((l) => !/^\s*[一二三四五六七八九十]+、/.test(l) && !/^\s*[（(][一二三四五六七八九十]+[）)]/.test(l)).map((t, i) => ({ paragraph_no: i + 1, text: t }));
      const p = paras.find((x) => x.paragraph_no === q.reference.paragraph_no);
      if (!p) return fail("PARAGRAPH_NOT_FOUND", "NOT VERIFIED", { record: pick20(chosen) });
      base.article.paragraph_no = p.paragraph_no;
      base.article.paragraph_text = p.text;
    }
  }

  const rec = pick20(chosen);
  if (chosen.ingestion_status === "HALTED_VERSION_CONFLICT") return { ...base, record: rec, verification_status: "REQUIRES REVIEW", reason: "VERSION_CONFLICT_HALTED" };
  if (chosen.verification_status === "REJECTED") return { ...base, record: rec, verification_status: "REJECTED", reason: "SOURCE_REJECTED" };
  if (chosen.verification_status === "REQUIRES REVIEW") return { ...base, record: rec, verification_status: "REQUIRES REVIEW", reason: "SOURCE_REQUIRES_REVIEW" };
  if (!chosen.content_sha256 || !/^[0-9a-f]{64}$/.test(chosen.content_sha256)) return { ...base, record: rec, verification_status: "NOT VERIFIED", reason: "CONTENT_HASH_MISSING" };
  if (chosen.verification_status === "CONFIRMED" && chosen.verified_at && chosen.verified_by) return { ...base, record: rec, verification_status: "CONFIRMED", reason: null };
  if (chosen.verification_status === "PENDING") return { ...base, record: rec, verification_status: "PENDING", reason: "SOURCE_PENDING_REVIEW" };
  return { ...base, record: rec, verification_status: "NOT VERIFIED", reason: "SOURCE_NOT_VERIFIED" };
}
