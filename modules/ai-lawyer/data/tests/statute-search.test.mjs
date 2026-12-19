import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  numeralToInt, intToCnNumeral, parseArticleReference, normalizeArticleReference, splitStatuteQuery,
  searchStatutes, diffStatuteVersions, verifyStatuteCitation,
} from "../query/statute-search.mjs";
import { parseMojLaw, findMojLaws } from "../ingest/moj-statute-parser.mjs";
import { toStandardRecord } from "../ingest/standardize-moj.mjs";
import { loadChLaw } from "../ingest/dry-run-moj.mjs";

test("中文數字 ↔ 整數（至千位）", () => {
  const pairs = [[1, "一"], [10, "十"], [15, "十五"], [20, "二十"], [99, "九十九"], [100, "一百"], [101, "一百零一"], [115, "一百一十五"], [999, "九百九十九"], [1000, "一千"], [1001, "一千零一"], [1052, "一千零五十二"], [1110, "一千一百一十"]];
  for (const [n, cn] of pairs) {
    assert.equal(intToCnNumeral(n), cn, String(n));
    assert.equal(numeralToInt(cn), n, cn);
  }
  assert.equal(numeralToInt("一百十五"), 115);
  assert.equal(numeralToInt("184"), 184);
});

test("條號雙向正規化", () => {
  const cases = [
    ["第一百八十四條", "184", "第 184 條", "第一百八十四條"],
    ["第 184 條", "184", "第 184 條", "第一百八十四條"],
    ["第六條之一", "6-1", "第 6-1 條", "第六條之一"],
    ["第 6 條之 1", "6-1", "第 6-1 條", "第六條之一"],
    ["第 6-1 條", "6-1", "第 6-1 條", "第六條之一"],
  ];
  for (const [input, key, arabic, zh] of cases) {
    assert.equal(normalizeArticleReference(input, "key"), key, input);
    assert.equal(normalizeArticleReference(input, "arabic"), arabic, input);
    assert.equal(normalizeArticleReference(input, "zh"), zh, input);
  }
  assert.equal(normalizeArticleReference("第一百八十四條第一項前段", "zh"), "第一百八十四條第一項前段");
  assert.equal(normalizeArticleReference("第一千零五十二條第二項", "key"), "1052");
  assert.equal(parseArticleReference("第一千零五十二條第二項").paragraph_no, 2);
  assert.equal(parseArticleReference("第一百八十四條第一項前段").segment, "前段");
  assert.equal(parseArticleReference("第二項"), null);
  assert.deepEqual(splitStatuteQuery("民法第一百八十四條第一項").statute_title, "民法");
});

const CHLAW = process.env.MOJ_CHLAW_JSON ?? "/workspace/bot02-ai-lawyer/law/ChLaw.json";
const haveMoj = fs.existsSync(CHLAW);

function realData() {
  const { json } = loadChLaw(CHLAW);
  const laws = findMojLaws(json, ["民法", "中華民國刑法", "勞動基準法"]);
  const data = { statutes: [], versions: [], articles: [], records: [] };
  const parsedByTitle = {};
  for (const law of laws) {
    const p = parseMojLaw(law);
    parsedByTitle[p.statute.title] = p;
    const sid = p.statute.statute_code;
    data.statutes.push({ id: sid, statute_code: sid, title: p.statute.title, jurisdiction_code: "TW", status: p.statute.status });
    data.versions.push({ id: sid + "-v", statute_id: sid, version_label: p.version.version_label, effective_from: null, effective_to: null, is_current: true, content_sha256: p.version.content_sha256 });
    for (const e of p.entries) data.articles.push({ id: sid + "-" + e.ordinal, statute_id: sid, version_id: sid + "-v", entry_type: e.entry_type, article_key: e.article_key, article_no_raw: e.article_no_raw, content: e.content, content_sha256: e.content_sha256, structure: e.structure });
    const { record } = toStandardRecord(p, { retrieved_at: "2026-12-19T00:00:00Z" });
    data.records.push({ ...record, statute_title: p.statute.title, statute_code: sid, statute_version_id: sid + "-v", articles: p.entries });
  }
  return { data, parsedByTitle };
}

test("真實 MOJ：條號搜尋（中文、阿拉伯、之）與法規名稱過濾", { skip: !haveMoj && "ChLaw.json 不在本機" }, () => {
  const { data, parsedByTitle } = realData();
  const a = searchStatutes("民法第一百八十四條", data);
  const b = searchStatutes("民法第 184 條", data);
  assert.equal(a.total, 1);
  assert.equal(b.total, 1);
  assert.equal(a.results[0].content, b.results[0].content);
  assert.equal(a.results[0].statute_title, "民法");
  const sub = parsedByTitle["中華民國刑法"].entries.find((e) => e.article_key && e.article_key.includes("-"));
  const zh = normalizeArticleReference(sub.article_key, "zh");
  const r1 = searchStatutes("中華民國刑法" + zh, data);
  const r2 = searchStatutes("中華民國刑法" + sub.article_no_raw, data);
  assert.equal(r1.total, 1);
  assert.equal(r2.total, 1);
  assert.equal(r1.results[0].article_key, sub.article_key);
  const kw = searchStatutes("資遣", data, { statute_title: "勞動基準法" });
  assert.ok(kw.total > 0);
  assert.ok(kw.results.every((x) => x.statute_title === "勞動基準法"));
});

test("搜尋排除 RETRACTED / QUARANTINED 紀錄", { skip: !haveMoj && "ChLaw.json 不在本機" }, () => {
  const { data } = realData();
  const before = searchStatutes("民法第184條", data).total;
  assert.equal(before, 1);
  const q = data.records.find((r) => r.statute_title === "民法");
  q.record_status = "QUARANTINED";
  assert.equal(searchStatutes("民法第184條", data).total, 0);
  q.record_status = "RETRACTED";
  assert.equal(searchStatutes("民法第184條", data).total, 0);
});

// 版本差異測試資料：僅為結構測試用字串，非法規原文
function ver(label, from, to, arts, extra = {}) {
  return { version_label: label, effective_from: from, effective_to: to, content_sha256: "a".repeat(64), verification_status: "CONFIRMED", articles: arts.map(([k, c]) => ({ article_key: k, content: c })), ...extra };
}

test("diffStatuteVersions：added / removed / modified / unchanged 與半開區間", () => {
  const oldV = ver("V1", "2020-01-01", "2024-01-01", [["1", "甲"], ["2", "乙"], ["3", "丙"]]);
  const newV = ver("V2", "2024-01-01", null, [["1", "甲"], ["2", "乙改"], ["4", "丁"]]);
  const d = diffStatuteVersions(oldV, newV);
  assert.deepEqual(d.counts, { added: 1, removed: 1, modified: 1, unchanged: 1 });
  assert.equal(d.segments.find((s) => s.article_key === "2").status, "modified");
  assert.equal(d.from_version.interval, "[2020-01-01, 2024-01-01)");
  assert.equal(d.to_version.interval, "[2024-01-01, 開放)");
  assert.equal(d.verification_status, "CONFIRMED");
  const m = d.segments.find((s) => s.article_key === "2");
  assert.ok(Array.isArray(m.paragraphs));
});

test("diffStatuteVersions：日期或雜湊缺漏 → NOT VERIFIED", () => {
  const d = diffStatuteVersions(ver("V1", null, null, [["1", "甲"]]), ver("V2", "2024-01-01", null, [["1", "甲"]]));
  assert.equal(d.verification_status, "NOT VERIFIED");
  assert.ok(d.reasons.includes("EFFECTIVE_DATE_UNKNOWN"));
  const d2 = diffStatuteVersions(ver("V1", "2020-01-01", null, [["1", "甲"]], { content_sha256: null }), ver("V2", "2024-01-01", null, [["1", "甲"]]));
  assert.ok(d2.reasons.includes("CONTENT_HASH_MISSING"));
});

test("verifyStatuteCitation：真實 MOJ 紀錄生效日未知時不升級", { skip: !haveMoj && "ChLaw.json 不在本機" }, () => {
  const { data } = realData();
  const r = verifyStatuteCitation("民法第一百八十四條第一項前段", data.records, { as_of_date: "2026-12-19" });
  assert.equal(r.verification_status, "NOT VERIFIED");
  assert.equal(r.reason, "EFFECTIVE_DATE_UNKNOWN");
  const r2 = verifyStatuteCitation("民法第 184 條", data.records);
  assert.equal(r2.verification_status, "PENDING");
  assert.equal(r2.article.article_key, "184");
  assert.equal(Object.keys(r2.record).length, 20);
  const nf = verifyStatuteCitation("民法第 9999 條", data.records);
  assert.equal(nf.reason, "ARTICLE_NOT_FOUND");
  const miss = verifyStatuteCitation("不存在的法規第 1 條", data.records);
  assert.equal(miss.reason, "MISSING_LEGAL_SOURCE");
});

// 引用驗證測試紀錄：僅測試結構
function rec(over = {}) {
  return {
    record_id: "r1", source_id: "S", jurisdiction: "TW", document_type: "statute", title: "測試法規", statute_title: "測試法規", citation: "T",
    source_url: "https://example.org", published_at: null, retrieved_at: "2026-12-19T00:00:00Z", effective_from: "2020-01-01", effective_to: "2024-01-01",
    version_label: "V1", license_status: "OPEN_LICENSE", verification_status: "CONFIRMED", content_sha256: "b".repeat(64), ingestion_status: "INGESTED",
    verified_at: "2026-12-19T00:00:00Z", verified_by: "tester", created_at: "2026-12-19T00:00:00Z", updated_at: "2026-12-19T00:00:00Z",
    articles: [{ article_key: "5", content: "第一段\n第二段" }], ...over,
  };
}

test("verifyStatuteCitation：半開區間邊界與 5 種狀態", () => {
  const v1 = rec();
  const v2 = rec({ record_id: "r2", version_label: "V2", effective_from: "2024-01-01", effective_to: null });
  const a = verifyStatuteCitation("測試法規第5條", [v1, v2], { as_of_date: "2023-12-31" });
  assert.equal(a.record.record_id, "r1");
  assert.equal(a.verification_status, "CONFIRMED");
  const b = verifyStatuteCitation("測試法規第5條", [v1, v2], { as_of_date: "2024-01-01" });
  assert.equal(b.record.record_id, "r2");
  const c = verifyStatuteCitation("測試法規第5條", [v1, v2], { as_of_date: "2019-01-01" });
  assert.equal(c.reason, "NO_EFFECTIVE_VERSION_FOUND");
  const rej = verifyStatuteCitation("測試法規第5條", [rec({ verification_status: "REJECTED", effective_to: null })]);
  assert.equal(rej.verification_status, "REJECTED");
  const rr = verifyStatuteCitation("測試法規第5條", [rec({ verification_status: "REQUIRES REVIEW", effective_to: null })]);
  assert.equal(rr.verification_status, "REQUIRES REVIEW");
  const pend = verifyStatuteCitation("測試法規第5條", [rec({ verification_status: "PENDING", verified_at: null, verified_by: null, effective_to: null })]);
  assert.equal(pend.verification_status, "PENDING");
  const p2 = verifyStatuteCitation("測試法規第5條第二項", [rec({ effective_to: null })]);
  assert.equal(p2.article.paragraph_no, 2);
  const p3 = verifyStatuteCitation("測試法規第5條第三項", [rec({ effective_to: null })]);
  assert.equal(p3.reason, "PARAGRAPH_NOT_FOUND");
  const bad = verifyStatuteCitation("測試法規第5條", [v1], { as_of_date: "2024/01/01" });
  assert.equal(bad.reason, "AS_OF_DATE_INVALID");
});
