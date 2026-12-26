/**
 * AIVAULT AI LAWYER — Bot 02
 * 全國法規資料庫 OpenAPI（ChLaw.json，政府資料開放授權條款第 1 版）繁體中文法規解析器
 *
 * - 純 Node 內建模組；不連網、不寫資料庫。
 * - 條：第 X 條、第 X-Y 條（OpenAPI 以連字號表示「之」，例如「第 6-1 條」）、第 X 條之 Y。
 * - 項：以換行分段，1 起算。
 * - 款：行首「一、」「二、」…；目：行首「（一）」「(一)」…。
 * - 解析只做結構化，不刪改文字；重組後必須與原文（正規化換行後）一致，否則標記 lossless=false。
 * - 未知日期一律保持 null，不推測。
 */

import { canonicalizeContent, contentSha256 } from "../core/versioning-core.mjs";

const CN = "一二三四五六七八九十百千零〇";
const ARTICLE_NO_RE = new RegExp(
  "^第\\s*([0-9]+(?:\\s*[-之]\\s*[0-9]+)?|[" + CN + "]+(?:\\s*之\\s*[" + CN + "]+)?)\\s*條(?:\\s*之\\s*([0-9]+|[" + CN + "]+))?$"
);
const KUAN_RE = new RegExp("^\\s*([" + CN + "]+)、\\s*");
const MU_RE = new RegExp("^\\s*[（(]([" + CN + "]+)[）)]\\s*");

const CN_DIGIT = { 零: 0, "〇": 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

/** 中文數字（至千）轉整數；無法解析回傳 null */
export function cnToInt(s) {
  if (!s) return null;
  if (/^[0-9]+$/.test(s)) return Number(s);
  let total = 0, cur = 0;
  for (const ch of s) {
    if (ch in CN_DIGIT) cur = CN_DIGIT[ch];
    else if (ch === "十") { total += (cur || 1) * 10; cur = 0; }
    else if (ch === "百") { total += (cur || 1) * 100; cur = 0; }
    else if (ch === "千") { total += (cur || 1) * 1000; cur = 0; }
    else return null;
  }
  return total + cur;
}

/** 條號正規化：'第 6-1 條' → '6-1'；'第六條之一' → '6-1'；'第 6 條之1' → '6-1'；無法解析回傳 null */
export function normalizeArticleNo(raw) {
  if (typeof raw !== "string") return null;
  const m = raw.trim().match(ARTICLE_NO_RE);
  if (!m) {
    const bare = raw.trim().match(/^([0-9]+(?:-[0-9]+)?)$/);
    return bare ? bare[1] : null;
  }
  let main = m[1].replace(/\s+/g, "");
  let sub = m[2] ? m[2].replace(/\s+/g, "") : null;
  const parts = main.split(/[-之]/);
  const a = cnToInt(parts[0]);
  if (a === null) return null;
  if (parts.length > 1) sub = parts[1];
  if (sub !== null) {
    const b = cnToInt(sub);
    if (b === null) return null;
    return a + "-" + b;
  }
  return String(a);
}

function splitLines(text) {
  return canonicalizeContent(text ?? "").split("\n").map((l) => l.trim()).filter((l) => l.length > 0);
}

/**
 * 將單一條文內容拆成 項 → 款 → 目。
 * 回傳 { paragraphs: [{ paragraph_no, text, subparagraphs: [{ label, ordinal, text, items: [{label, ordinal, text}] }] }], lossless }
 */
export function parseArticleStructure(content) {
  const lines = splitLines(content);
  const paragraphs = [];
  let para = null;
  let kuan = null;
  const newPara = (text) => {
    para = { paragraph_no: paragraphs.length + 1, text, subparagraphs: [] };
    paragraphs.push(para);
    kuan = null;
  };
  for (const line of lines) {
    const km = line.match(KUAN_RE);
    const mm = line.match(MU_RE);
    if (km && para) {
      kuan = { label: km[1], ordinal: cnToInt(km[1]), text: line, items: [] };
      para.subparagraphs.push(kuan);
    } else if (mm && kuan) {
      kuan.items.push({ label: mm[1], ordinal: cnToInt(mm[1]), text: line });
    } else if (mm && para && para.subparagraphs.length === 0) {
      // 沒有款、直接以（一）列舉：視為該項之下的款層級列舉
      kuan = { label: mm[1], ordinal: cnToInt(mm[1]), text: line, items: [], marker_style: "parenthesized" };
      para.subparagraphs.push(kuan);
    } else {
      newPara(line);
    }
  }
  const rebuilt = [];
  for (const p of paragraphs) {
    rebuilt.push(p.text);
    for (const k of p.subparagraphs) {
      rebuilt.push(k.text);
      for (const i of k.items) rebuilt.push(i.text);
    }
  }
  const lossless = rebuilt.join("\n") === lines.join("\n");
  return { paragraphs, lossless };
}

/** YYYYMMDD → YYYY-MM-DD；空白、99991231 或格式錯誤 → null */
export function mojDateToIso(v) {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (!/^\d{8}$/.test(s) || s === "99991231") return null;
  const iso = s.slice(0, 4) + "-" + s.slice(4, 6) + "-" + s.slice(6, 8);
  const d = new Date(iso + "T00:00:00Z");
  return !Number.isNaN(d.valueOf()) && d.toISOString().slice(0, 10) === iso ? iso : null;
}

export function pcodeFromUrl(url) {
  try {
    const u = new URL(url);
    return u.searchParams.get("pcode");
  } catch {
    return null;
  }
}

function levelCode(level) {
  if (level === "憲法") return "constitution";
  if (level === "法律") return "law";
  if (level === "命令") return "order";
  return null;
}

/**
 * 解析一部 MOJ 法規。
 * 回傳 { statute, version, entries }；entries 依原始順序包含章節標題（entry_type='chapter'）與條文。
 */
export function parseMojLaw(law, options = {}) {
  if (!law || typeof law !== "object") throw new Error("MOJ_LAW_REQUIRED");
  const pcode = pcodeFromUrl(law.LawURL);
  if (!pcode) throw new Error("MOJ_PCODE_NOT_FOUND: " + (law.LawName ?? ""));
  const modified = mojDateToIso(law.LawModifiedDate);
  const version_label = options.version_label ?? (modified ? "現行版本（最新異動 " + modified + "）" : "現行版本（最新異動日期未知）");
  const entries = [];
  let chapter = [];
  let ordinal = 0;
  let losslessAll = true;
  for (const a of law.LawArticles ?? []) {
    ordinal += 1;
    const raw = canonicalizeContent(a.ArticleContent ?? "");
    if (a.ArticleType === "C") {
      chapter = [raw.replace(/\s+/g, " ").trim()];
      entries.push({ ordinal, entry_type: "chapter", article_no_raw: null, article_key: null, chapter_path: chapter.join(" / "), content: raw, structure: null, content_sha256: contentSha256(raw) });
      continue;
    }
    const structure = parseArticleStructure(raw);
    if (!structure.lossless) losslessAll = false;
    entries.push({
      ordinal,
      entry_type: "article",
      article_no_raw: (a.ArticleNo ?? "").trim() || null,
      article_key: normalizeArticleNo(a.ArticleNo ?? ""),
      chapter_path: chapter.join(" / ") || null,
      content: raw,
      structure,
      paragraph_count: structure.paragraphs.length,
      subparagraph_count: structure.paragraphs.reduce((n, p) => n + p.subparagraphs.length, 0),
      item_count: structure.paragraphs.reduce((n, p) => n + p.subparagraphs.reduce((m, k) => m + k.items.length, 0), 0),
      content_sha256: contentSha256(raw),
    });
  }
  const articles = entries.filter((e) => e.entry_type === "article");
  const fullText = entries.map((e) => (e.entry_type === "article" && e.article_no_raw ? e.article_no_raw + "\n" : "") + e.content).join("\n");
  const abolished = Boolean((law.LawAbandonNote ?? "").trim());
  return {
    statute: {
      jurisdiction_code: "TW",
      language_code: "zh-Hant",
      statute_code: pcode,
      title: law.LawName,
      title_en: law.EngLawName || null,
      law_level: levelCode(law.LawLevel),
      category_path: law.LawCategory || null,
      status: abolished ? "abolished" : "current",
      official_url: law.LawURL,
      latest_amended_date: modified,
    },
    version: {
      version_label,
      version_kind: abolished ? "abolished" : "current",
      amended_date: modified,
      // LawEffectiveDate 常只描述部分條文的施行日，且多數法規空白或為 99991231：
      // 不把它當成整部法規的 effective_from。未知保持 null。
      effective_from: null,
      effective_to: null,
      effective_basis: "unknown",
      moj_effective_date_raw: law.LawEffectiveDate || null,
      moj_effective_note: law.LawEffectiveNote || null,
      histories_text: law.LawHistories || null,
      foreword: law.LawForeword || null,
      content_sha256: contentSha256(fullText),
      full_text: fullText,
    },
    entries,
    stats: {
      articles: articles.length,
      chapters: entries.length - articles.length,
      paragraphs: articles.reduce((n, e) => n + e.paragraph_count, 0),
      subparagraphs: articles.reduce((n, e) => n + e.subparagraph_count, 0),
      items: articles.reduce((n, e) => n + e.item_count, 0),
      unparsed_article_no: articles.filter((e) => !e.article_key).length,
      lossless: losslessAll,
    },
  };
}

/** 從 ChLaw.json 內容找出指定法規名稱（完全比對） */
export function findMojLaws(chLawJson, names) {
  const laws = Array.isArray(chLawJson) ? chLawJson : chLawJson?.Laws ?? [];
  return names.map((n) => {
    const found = laws.filter((l) => l.LawName === n);
    if (found.length !== 1) throw new Error("MOJ_LAW_NOT_UNIQUE_OR_MISSING: " + n + " (" + found.length + ")");
    return found[0];
  });
}
