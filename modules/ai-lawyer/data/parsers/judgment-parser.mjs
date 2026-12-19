/**
 * AIVAULT AI LAWYER — Bot 02
 * 離線裁判解析器：司法院開放資料 JSON、使用者上傳 TXT / PDF
 *
 * - 純 Node 內建模組；PDF 以系統 poppler-utils 的 pdftotext 轉文字（execFile，不經 shell）。
 * - 自動化公開擷取 judgment.judicial.gov.tw：BLOCKED。
 *   從本機（box）連線該站回 HTTP 503 bot-defense「Request Rejected」；
 *   司法院裁判書開放 API（Auth / JList / JDoc）需申請帳號，且僅每日 00:00–06:00 提供服務。
 *   本模組不連網，也不嘗試繞過任何防機器人機制。
 * - 使用者上傳的裁判 verification_status 一律為 'PENDING' 或 'REQUIRES REVIEW'，不會自動標為 CONFIRMED。
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { canonicalizeContent, contentSha256 } from "../core/versioning-core.mjs";

export const JUDICIAL_SCRAPING_STATUS = Object.freeze({
  source: "https://judgment.judicial.gov.tw/",
  status: "BLOCKED",
  reason: "bot-defense HTTP 503 Request Rejected；司法院裁判書開放 API 需申請帳號且僅 00:00–06:00 服務",
});

/** 司法院裁判書開放 API JDoc 欄位（依已下載之司法院 API 規格文件 114.08.22 觀察） */
export const JUDICIAL_OPEN_DATA_FIELDS = Object.freeze(["JID", "JYEAR", "JCASE", "JNO", "JDATE", "JTITLE", "JFULL", "JFULLX", "ATTACHMENTS"]);

const CN = "○〇零一二三四五六七八九";
const CN_MAP = { "○": 0, "〇": 0, 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

function rocTokenToInt(tok) {
  if (/^[0-9]+$/.test(tok)) return Number(tok);
  if (tok.includes("百")) {
    const [a, rest] = tok.split("百");
    const hundreds = a === "" ? 1 : CN_MAP[a];
    if (hundreds === undefined) return null;
    if (!rest) return hundreds * 100;
    const tail = rest.startsWith("零") || rest.startsWith("○") ? rocTokenToInt(rest.slice(1)) : (rest.length === 1 && rest in CN_MAP ? CN_MAP[rest] * 10 : rocTokenToInt(rest));
    return tail === null || tail === undefined ? null : hundreds * 100 + tail;
  }
  if (tok.includes("十")) {
    const [a, b] = tok.split("十");
    const tens = a === "" ? 1 : CN_MAP[a];
    const ones = b === "" || b === undefined ? 0 : CN_MAP[b];
    if (tens === undefined || ones === undefined) return null;
    return tens * 10 + ones;
  }
  let s = "";
  for (const ch of tok) {
    if (!(ch in CN_MAP)) return null;
    s += CN_MAP[ch];
  }
  return s ? Number(s) : null;
}

function iso(y, m, d) {
  const s = String(y).padStart(4, "0") + "-" + String(m).padStart(2, "0") + "-" + String(d).padStart(2, "0");
  const dt = new Date(s + "T00:00:00Z");
  return !Number.isNaN(dt.valueOf()) && dt.toISOString().slice(0, 10) === s ? s : null;
}

/** 民國日期 → ISO。接受 20230101（西元 8 碼）、1120101（民國 7 碼）、112年1月1日、中華民國一一二年一月一日 */
export function rocDateToIso(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (!s) return null;
  if (/^\d{8}$/.test(s) && Number(s.slice(0, 4)) > 1911) return iso(s.slice(0, 4), s.slice(4, 6), s.slice(6, 8));
  if (/^\d{7}$/.test(s)) return iso(Number(s.slice(0, 3)) + 1911, s.slice(3, 5), s.slice(5, 7));
  if (/^\d{6}$/.test(s)) return iso(Number(s.slice(0, 2)) + 1911, s.slice(2, 4), s.slice(4, 6));
  const m = s.match(/(?:中\s*華\s*民\s*國\s*)?([0-9○〇零一二三四五六七八九十百]{1,3})\s*年\s*([0-9○〇零一二三四五六七八九十百]{1,3})\s*月\s*([0-9○〇零一二三四五六七八九十百]{1,3})\s*日/);
  if (!m) return null;
  const y = rocTokenToInt(m[1].replace(/\s/g, ""));
  const mo = rocTokenToInt(m[2]);
  const d = rocTokenToInt(m[3]);
  if (y === null || mo === null || d === null) return null;
  return iso(y + 1911, mo, d);
}

const CASE_NO_RE = /([0-9]{2,3})\s*年度?\s*([\u4e00-\u9fff]{1,8}?)\s*字\s*第\s*([0-9]+(?:-[0-9]+)?)\s*號/;

export function normalizeCaseNo(s) {
  if (!s) return null;
  const m = String(s).match(CASE_NO_RE);
  if (!m) return null;
  return m[1] + "年度" + m[2] + "字第" + m[3] + "號";
}

function lines(text) {
  return canonicalizeContent(text).split("\n").map((l) => l.replace(/^[\s\u3000]+|[\s\u3000]+$/g, ""));
}

function findCourt(ls) {
  for (const l of ls.slice(0, 8)) {
    const m = l.replace(/\s+/g, "").match(/^([\u4e00-\u9fff]{2,20}?(?:法院|法庭))(?:(?:民事|刑事|行政|懲戒)?(?:判決|裁定)|.*)?$/);
    if (m) return m[1].replace(/\s+/g, "");
  }
  return null;
}

function sectionBetween(ls, startRe, endRes) {
  const start = ls.findIndex((l) => startRe.test(l.replace(/\s+/g, "")));
  if (start < 0) return null;
  let end = ls.length;
  for (let i = start + 1; i < ls.length; i++) {
    const c = ls[i].replace(/\s+/g, "");
    if (endRes.some((re) => re.test(c))) { end = i; break; }
  }
  const first = ls[start].replace(/^\s*(主\s*文|事\s*實\s*及\s*理\s*由|事\s*實|理\s*由|理\s*由\s*要\s*領)\s*/, "");
  return [first, ...ls.slice(start + 1, end)].join("\n").trim() || null;
}

export function extractCitedStatutes(text) {
  const out = [];
  const re = /((?:[\u4e00-\u9fff]{1,20}?(?:法|條例|規則|辦法|細則|準則|標準))\s*)?第\s*([0-9]+(?:\s*之\s*[0-9]+)?)\s*條(?:\s*之\s*([0-9]+))?/g;
  let m;
  while ((m = re.exec(text))) {
    const key = m[2].replace(/\s+/g, "").replace("之", "-") + (m[3] ? "-" + m[3] : "");
    const name = m[1] ? m[1].trim() : null;
    const label = (name ? name + " " : "") + "第 " + key + " 條";
    if (!out.includes(label)) out.push(label);
  }
  return out;
}

/** 解析裁判全文文字（司法院 JFULL 或使用者上傳 TXT/PDF 轉出的文字） */
export function parseJudgmentText(text, options = {}) {
  const ls = lines(text);
  const full = ls.join("\n");
  const court = findCourt(ls);
  const caseNo = normalizeCaseNo(ls.slice(0, 12).join("\n")) ?? normalizeCaseNo(full.slice(0, 400));
  let cause = null;
  for (const l of ls.slice(0, 15)) {
    const m = l.match(/^上列\s*(?:當事人間|聲請人|抗告人|被告|原告)?.*?(?:因|間)\s*(.+?)\s*案件/);
    if (m) { cause = m[1].trim(); break; }
  }
  if (!cause && options.title) cause = String(options.title).trim() || null;
  // 裁判日期：優先取文末「中華民國 X 年 X 月 X 日」
  let dateIso = null;
  for (let i = ls.length - 1; i >= Math.max(0, ls.length - 40); i--) {
    if (/中\s*華\s*民\s*國/.test(ls[i]) && /日/.test(ls[i])) { dateIso = rocDateToIso(ls[i]); if (dateIso) break; }
  }
  if (!dateIso && options.date) dateIso = rocDateToIso(options.date);
  const main = sectionBetween(ls, /^主文/, [/^事實及理由/, /^事實/, /^理由/, /^中華民國/]);
  let reasoning = sectionBetween(ls, /^事實及理由/, [/^中華民國\d/, /^中華民國[○〇零一二三四五六七八九十百]/]);
  if (!reasoning) reasoning = sectionBetween(ls, /^理由/, [/^中華民國\d/, /^中華民國[○〇零一二三四五六七八九十百]/, /^據上論/]);
  if (!reasoning) reasoning = sectionBetween(ls, /^事實$/, [/^中華民國\d/, /^中華民國[○〇零一二三四五六七八九十百]/]);
  return {
    court_name: court,
    case_no: caseNo,
    judgment_date: dateIso,
    cause_of_action: cause,
    holding: main,
    reasoning,
    cited_statutes: extractCitedStatutes(full),
    full_text: full,
    content_sha256: contentSha256(full),
  };
}

function deterministicUuid(name) {
  const h = contentSha256("aivault-ai-lawyer-judgment:" + name).split("");
  h[12] = "5";
  h[16] = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  const s = h.join("").slice(0, 32);
  return [s.slice(0, 8), s.slice(8, 12), s.slice(12, 16), s.slice(16, 20), s.slice(20, 32)].join("-");
}

function buildRecord({ parsed, source_id, source_url, retrieved_at, verification_status, version_label, license_status, citationFallback }) {
  const citation = parsed.case_no ?? citationFallback ?? null;
  return {
    record_id: deterministicUuid([source_id, citation ?? "", version_label, parsed.content_sha256].join("|")),
    source_id,
    jurisdiction: "TW",
    document_type: "judgment",
    title: [parsed.court_name, parsed.case_no, parsed.cause_of_action].filter(Boolean).join(" ") || citation || "未命名裁判",
    citation,
    source_url,
    published_at: parsed.judgment_date,
    retrieved_at,
    effective_from: null,
    effective_to: null,
    version_label,
    license_status,
    verification_status,
    content_sha256: parsed.content_sha256,
    ingestion_status: "PENDING",
    verified_at: null,
    verified_by: null,
    created_at: retrieved_at,
    updated_at: retrieved_at,
  };
}

function jfullText(doc) {
  if (typeof doc.JFULL === "string" && doc.JFULL.trim()) return { text: doc.JFULL, field: "JFULL" };
  const x = doc.JFULLX;
  if (typeof x === "string" && x.trim()) return { text: x, field: "JFULLX" };
  if (x && typeof x === "object") {
    if (typeof x.JFULLCONTENT === "string" && x.JFULLCONTENT.trim()) return { text: x.JFULLCONTENT, field: "JFULLX.JFULLCONTENT" };
    if (Array.isArray(x)) {
      const t = x.map((e) => (typeof e === "string" ? e : e?.JFULLCONTENT ?? "")).filter(Boolean).join("\n");
      if (t.trim()) return { text: t, field: "JFULLX[]" };
    }
  }
  return { text: null, field: null };
}

/** 司法院裁判書開放 API（JDoc）JSON */
export function parseJudicialOpenData(doc, { retrieved_at } = {}) {
  if (!doc || typeof doc !== "object") throw new Error("JUDICIAL_DOC_REQUIRED");
  const { text, field } = jfullText(doc);
  const jid = doc.JID ?? null;
  const parsed = text ? parseJudgmentText(text, { title: doc.JTITLE, date: doc.JDATE }) : {
    court_name: null, case_no: null, judgment_date: rocDateToIso(doc.JDATE), cause_of_action: doc.JTITLE ?? null,
    holding: null, reasoning: null, cited_statutes: [], full_text: null, content_sha256: null,
  };
  // 開放資料的 JDATE 是官方欄位，優先於從全文推測的日期（全文內可能引用原審裁判日期）
  if (doc.JDATE && rocDateToIso(doc.JDATE)) parsed.judgment_date = rocDateToIso(doc.JDATE);
  const jidCase = jid ? normalizeCaseNo(String(jid).split(",")[2] ? String(jid).split(",")[1] + "年度" + String(jid).split(",")[2] + "字第" + String(jid).split(",")[3] + "號" : "") : null;
  if (!parsed.case_no && jidCase) parsed.case_no = jidCase;
  if (!parsed.court_name && jid) {
    const code = String(jid).split(",")[0];
    parsed.court_code = code || null;
  }
  const missing = JUDICIAL_OPEN_DATA_FIELDS.filter((f) => !(f in doc) && f !== "JFULL" && f !== "ATTACHMENTS");
  return {
    source_format: "judicial_yuan_open_data_json",
    jid,
    jyear: doc.JYEAR ?? null,
    jcase: doc.JCASE ?? null,
    jno: doc.JNO ?? null,
    jdate_raw: doc.JDATE ?? null,
    jtitle: doc.JTITLE ?? null,
    full_text_field: field,
    attachments: doc.ATTACHMENTS ?? null,
    missing_fields: missing,
    parsed,
    record: parsed.content_sha256 ? buildRecord({
      parsed,
      source_id: "TW_JUDICIAL_JUDGMENT_API:" + (jid ?? "unknown"),
      source_url: "https://opendata.judicial.gov.tw/",
      retrieved_at: retrieved_at ?? null,
      verification_status: "PENDING",
      version_label: jid ?? (parsed.case_no ?? "unknown"),
      license_status: "OPEN_LICENSE",
    }) : null,
    notes: ["source_url 使用司法院資料開放平臺首頁；個別裁判永久連結格式 NOT VERIFIED。", "JFULL 與 JFULLX 兩者何者出現依規格文件觀察，實際回應格式 REQUIRES TEST（需 API 帳號）。"],
  };
}

/** 使用者上傳 TXT */
export function parseUploadedTxt(text, { file_name = null, retrieved_at, source_url = null } = {}) {
  const parsed = parseJudgmentText(text);
  const missing = ["court_name", "case_no", "judgment_date", "holding"].filter((k) => !parsed[k]);
  const verification_status = missing.length ? "REQUIRES REVIEW" : "PENDING";
  return {
    source_format: "user_upload_txt",
    file_name,
    parsed,
    missing_fields: missing,
    record: buildRecord({
      parsed,
      source_id: "USER_UPLOAD_JUDGMENT:" + (file_name ?? parsed.content_sha256.slice(0, 16)),
      source_url: source_url ?? "https://aivault.invalid/user-upload",
      retrieved_at: retrieved_at ?? null,
      verification_status,
      version_label: "使用者上傳 " + parsed.content_sha256.slice(0, 12),
      license_status: "LICENSE_REVIEW_REQUIRED",
      citationFallback: file_name,
    }),
    notes: source_url ? [] : ["使用者上傳檔案沒有官方來源網址；source_url 以佔位值表示，入庫前須人工確認來源與權利。"],
  };
}

/** 使用者上傳 PDF：以 pdftotext 轉文字後解析 */
export function extractPdfText(pdfPath, { pdftotextBin = "pdftotext" } = {}) {
  if (!fs.existsSync(pdfPath)) throw new Error("PDF_NOT_FOUND");
  const head = fs.readFileSync(pdfPath).subarray(0, 5).toString("latin1");
  if (head !== "%PDF-") throw new Error("NOT_A_PDF");
  return execFileSync(pdftotextBin, ["-layout", "-enc", "UTF-8", pdfPath, "-"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

export function parseUploadedPdf(input, options = {}) {
  const text = typeof input === "string" && !input.startsWith("%PDF-") && fs.existsSync(input) ? extractPdfText(input, options) : options.extracted_text;
  if (typeof text !== "string") throw new Error("PDF_TEXT_REQUIRED");
  const r = parseUploadedTxt(text, options);
  return { ...r, source_format: "user_upload_pdf" };
}
