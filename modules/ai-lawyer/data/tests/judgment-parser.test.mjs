import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  parseJudicialOpenData, parseUploadedTxt, parseUploadedPdf, parseJudgmentText, extractPdfText,
  rocDateToIso, normalizeCaseNo, JUDICIAL_SCRAPING_STATUS,
} from "../parsers/judgment-parser.mjs";
import { STANDARD_COLUMNS } from "../core/versioning-core.mjs";

/**
 * 測試資料來源：司法院裁判書開放 API 規格文件（114.08.22）第 4–5 頁 JDoc 輸出範例。
 * 範例 1 原文以「...」截斷；範例 2 節錄官方範例文字。皆非本專案自行撰寫的裁判內容。
 */
const OFFICIAL_EXAMPLE_1 = {
  ATTACHMENTS: [],
  JFULLX: {
    JFULLTYPE: "text",
    JFULLCONTENT: "臺灣彰化地方法院刑事判決                            100 年度訴字第\r\n            1552 號\r\n 公    訴    人     臺灣彰化地方法院檢察署檢察官\r\n 被                 告   林\r\n            麗勤\r\n                 林美慧\r\n 共          同\r\n 選任辯護人   陳鎮律師\r\n            許富雄律師\r\n 被                告   林子庭\r\n            江怡芳\r\n            賴玉釵\r\n                    曹仲凱\r\n           楊洪桂蘭\r\n               林\r\n            鄭喜美\r\n                    蔣文魁\r\n 上列被告等因偽造文書等案件...",
    JFULLPDF: "",
  },
  JID: "CHDM,100,訴,1552,20130517,2",
  JYEAR: "100",
  JCASE: "訴",
  JNO: "1552",
  JDATE: "20130517",
  JTITLE: "偽造文書等",
};

const OFFICIAL_EXAMPLE_2_TEXT = [
  " 臺灣高等法院刑事裁定",
  "110 年度毒抗字第 1212 號",
  "",
  " 抗   告    人",
  "",
  " 即     被   告    游嘉宏",
  " 上列抗告人因毒品危害防制條例案件，不服臺灣基隆地方法院中華民國 110 年 6 月 15 日裁定（110 年度毒聲",
  " 字第 233 號），提起抗告，本院裁定如下：",
  "                       主   文",
  " 抗告駁回。",
  "    理 由",
  " 一、原裁定意旨如附件。",
  " 二、抗告意旨略以：抗告人即被",
  " 告游嘉宏（下稱抗告人）已另完成戒癮治療課程，又係因配合警方偵辦販毒案",
  " 件，為取信同夥而吸食毒品，且被告為專職之抓漏師，有正當職業，並須扶養",
  " 兩名小孩，以及有 200 多位客戶需抗告人提供保固服務，為此，請求撤銷原裁",
  " 定，准予易科罰金或勞動服務等語。",
  "",
  " 三、按施用第一、二級毒品為犯罪",
  " 行為，毒品危害防制條例第 10 條設有處罰規定。惟基於刑事政策，對合於一定",
  " 條件之施用者，依同條例第 20 條之規定，施以觀察、勒戒及強制戒治之保安處",
  " 分。於民國 109 年 1 月 15 日修正公布、同年 7 月 15 日施行之毒品危害防制條",
  " 例第 20 條第 3 項及第 23 條第 2 項，將原條文之再犯期間由「5 年」改為「3",
  " 年」…",
].join("\n");

const OFFICIAL_EXAMPLE_2 = {
  ATTACHMENTS: [],
  JFULLX: { JFULLTYPE: "file", JFULLCONTENT: OFFICIAL_EXAMPLE_2_TEXT, JFULLPDF: "https://data.judicial.gov.tw/jdg/api/JDocFile/..." },
  JID: "TPHM,110,毒抗,1212,20210831,1",
  JYEAR: "110",
  JCASE: "毒抗",
  JNO: "1212",
  JDATE: "20210831",
  JTITLE: "毒品危害防制條例",
};

test("民國日期轉 ISO", () => {
  assert.equal(rocDateToIso("20210831"), "2021-08-31");
  assert.equal(rocDateToIso("1120101"), "2023-01-01");
  assert.equal(rocDateToIso("中華民國 110 年 6 月 15 日"), "2021-06-15");
  assert.equal(rocDateToIso("中華民國一一二年一月一日"), "2023-01-01");
  assert.equal(rocDateToIso("中華民國一百年八月三十一日"), "2011-08-31");
  assert.equal(rocDateToIso(""), null);
  assert.equal(rocDateToIso("20211340"), null);
});

test("字號正規化", () => {
  assert.equal(normalizeCaseNo("112年度台上字第1234號"), "112年度台上字第1234號");
  assert.equal(normalizeCaseNo("110 年度毒抗字第 1212 號"), "110年度毒抗字第1212號");
  assert.equal(normalizeCaseNo("沒有字號"), null);
});

test("司法院開放資料 JSON 範例 1（JFULLX 物件）", () => {
  const r = parseJudicialOpenData(OFFICIAL_EXAMPLE_1, { retrieved_at: "2026-12-19T00:00:00Z" });
  assert.equal(r.full_text_field, "JFULLX.JFULLCONTENT");
  assert.equal(r.parsed.court_name, "臺灣彰化地方法院");
  assert.equal(r.parsed.case_no, "100年度訴字第1552號");
  assert.equal(r.parsed.judgment_date, "2013-05-17");
  assert.equal(r.parsed.cause_of_action, "偽造文書等");
  assert.equal(r.record.verification_status, "PENDING");
  assert.equal(r.record.license_status, "OPEN_LICENSE");
  for (const c of STANDARD_COLUMNS) assert.ok(c in r.record, c);
  assert.match(r.record.content_sha256, /^[0-9a-f]{64}$/);
});

test("司法院開放資料 JSON 範例 2：主文、理由、案由、引用法條", () => {
  const r = parseJudicialOpenData(OFFICIAL_EXAMPLE_2, { retrieved_at: "2026-12-19T00:00:00Z" });
  assert.equal(r.parsed.court_name, "臺灣高等法院");
  assert.equal(r.parsed.case_no, "110年度毒抗字第1212號");
  assert.equal(r.parsed.judgment_date, "2021-08-31");
  assert.equal(r.parsed.cause_of_action, "毒品危害防制條例");
  assert.equal(r.parsed.holding, "抗告駁回。");
  assert.ok(r.parsed.reasoning.startsWith("一、原裁定意旨如附件。"));
  assert.ok(r.parsed.cited_statutes.some((s) => s.includes("第 10 條")));
  assert.ok(r.parsed.cited_statutes.some((s) => s.includes("第 20 條")));
});

test("JFULL 字串欄位也可解析；JID 可補字號", () => {
  const doc = { ...OFFICIAL_EXAMPLE_2, JFULL: OFFICIAL_EXAMPLE_2_TEXT, JFULLX: undefined };
  const r = parseJudicialOpenData(doc, { retrieved_at: "2026-12-19T00:00:00Z" });
  assert.equal(r.full_text_field, "JFULL");
  const noText = parseJudicialOpenData({ ...OFFICIAL_EXAMPLE_2, JFULLX: { JFULLTYPE: "file", JFULLCONTENT: "", JFULLPDF: "x" } });
  assert.equal(noText.parsed.case_no, "110年度毒抗字第1212號");
  assert.equal(noText.record, null);
});

test("使用者上傳 TXT：完整可辨識 → PENDING", () => {
  const r = parseUploadedTxt(OFFICIAL_EXAMPLE_2_TEXT, { file_name: "upload.txt", retrieved_at: "2026-12-19T00:00:00Z" });
  assert.equal(r.source_format, "user_upload_txt");
  assert.equal(r.parsed.case_no, "110年度毒抗字第1212號");
  assert.equal(r.record.document_type, "judgment");
  assert.ok(["PENDING", "REQUIRES REVIEW"].includes(r.record.verification_status));
  assert.notEqual(r.record.verification_status, "CONFIRMED");
});

test("使用者上傳 TXT：缺少必要欄位 → REQUIRES REVIEW", () => {
  const r = parseUploadedTxt("這是一段沒有法院、字號與日期的文字。", { file_name: "x.txt", retrieved_at: "2026-12-19T00:00:00Z" });
  assert.equal(r.record.verification_status, "REQUIRES REVIEW");
  assert.ok(r.missing_fields.includes("case_no"));
});

test("使用者上傳 PDF：pdftotext 擷取後解析", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bot02-pdf-"));
  const txt = path.join(dir, "sample.txt");
  fs.writeFileSync(txt, OFFICIAL_EXAMPLE_2_TEXT);
  let pdfOk = true;
  try {
    execFileSync("libreoffice", ["--headless", "--convert-to", "pdf", "--outdir", dir, txt], { stdio: "ignore", timeout: 120000 });
  } catch { pdfOk = false; }
  const pdf = path.join(dir, "sample.pdf");
  if (!pdfOk || !fs.existsSync(pdf)) {
    // 無法產生測試 PDF 時，改以已擷取文字路徑測試
    const r = parseUploadedPdf(null, { extracted_text: OFFICIAL_EXAMPLE_2_TEXT, file_name: "sample.pdf", retrieved_at: "2026-12-19T00:00:00Z" });
    assert.equal(r.source_format, "user_upload_pdf");
    return;
  }
  const text = extractPdfText(pdf);
  assert.ok(text.includes("毒抗"));
  const r = parseUploadedPdf(pdf, { file_name: "sample.pdf", retrieved_at: "2026-12-19T00:00:00Z" });
  assert.equal(r.source_format, "user_upload_pdf");
  assert.equal(r.parsed.court_name, "臺灣高等法院");
  assert.equal(r.parsed.case_no, "110年度毒抗字第1212號");
  assert.equal(r.parsed.holding, "抗告駁回。");
  assert.ok(["PENDING", "REQUIRES REVIEW"].includes(r.record.verification_status));
  fs.writeFileSync(path.join(dir, "bad.pdf"), "not pdf");
  assert.throws(() => extractPdfText(path.join(dir, "bad.pdf")), /NOT_A_PDF/);
});

test("自動擷取 judgment.judicial.gov.tw 標示 BLOCKED", () => {
  assert.equal(JUDICIAL_SCRAPING_STATUS.status, "BLOCKED");
  const src = fs.readFileSync(new URL("../parsers/judgment-parser.mjs", import.meta.url), "utf8");
  assert.ok(!/\bfetch\s*\(/.test(src), "解析器不得連網");
});
