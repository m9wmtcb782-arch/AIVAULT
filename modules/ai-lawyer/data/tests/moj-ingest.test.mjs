import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { parseMojLaw, parseArticleStructure, normalizeArticleNo, mojDateToIso, findMojLaws } from "../ingest/moj-statute-parser.mjs";
import { toStandardRecord, deterministicUuid } from "../ingest/standardize-moj.mjs";
import { assertLocalPgTarget, buildLawSql, loadChLaw } from "../ingest/dry-run-moj.mjs";
import { STANDARD_COLUMNS } from "../core/versioning-core.mjs";

const CHLAW = process.env.MOJ_CHLAW_JSON ?? "/workspace/bot02-ai-lawyer/law/ChLaw.json";
const haveMoj = fs.existsSync(CHLAW);

// 結構測試用片段：條號與層級符號為格式樣本，內容僅為測試字串
test("條號正規化：6-1、之、中文數字", () => {
  assert.equal(normalizeArticleNo("第 6-1 條"), "6-1");
  assert.equal(normalizeArticleNo("第 6 條之 1"), "6-1");
  assert.equal(normalizeArticleNo("第六條之一"), "6-1");
  assert.equal(normalizeArticleNo("第 271 條"), "271");
  assert.equal(normalizeArticleNo("第 三十六 章"), null);
});

test("項／款／目 拆分且不遺失文字", () => {
  const content = "第一項文字：\r\n一、第一款。\r\n二、第二款：\r\n（一）第一目。\r\n（二）第二目。\r\n第二項文字。";
  const s = parseArticleStructure(content);
  assert.equal(s.lossless, true);
  assert.equal(s.paragraphs.length, 2);
  assert.equal(s.paragraphs[0].paragraph_no, 1);
  assert.equal(s.paragraphs[0].subparagraphs.length, 2);
  assert.equal(s.paragraphs[0].subparagraphs[1].items.length, 2);
  assert.equal(s.paragraphs[0].subparagraphs[1].items[1].label, "二");
  assert.equal(s.paragraphs[1].paragraph_no, 2);
});

test("日期：空白與 99991231 一律 null", () => {
  assert.equal(mojDateToIso(""), null);
  assert.equal(mojDateToIso("99991231"), null);
  assert.equal(mojDateToIso("20261120"), "2026-11-20");
  assert.equal(mojDateToIso("20261340"), null);
});

test("本機資料庫防護：拒絕 Supabase 與 TCP 主機", () => {
  assert.throws(() => assertLocalPgTarget({ PGHOST: "db.clcddygkaaqqtsbswgdf.supabase.co" }), /REFUSED_NON_LOCAL_DB/);
  assert.throws(() => assertLocalPgTarget({ PGHOST: "localhost" }), /REFUSED_NON_LOCAL_DB/);
  assert.throws(() => assertLocalPgTarget({}), /REFUSED_NON_LOCAL_DB/);
  assert.throws(() => assertLocalPgTarget({ PGHOST: "/tmp", DATABASE_URL: "postgresql://u:p@db.clcddygkaaqqtsbswgdf.supabase.co:5432/postgres" }), /REFUSED_NON_LOCAL_DB/);
  assert.throws(() => assertLocalPgTarget({ PGHOST: "/tmp", PGHOSTADDR: "1.2.3.4" }), /REFUSED_NON_LOCAL_DB/);
  assert.equal(assertLocalPgTarget({ PGHOST: "/workspace/bot02-ai-lawyer/pg", PGPORT: "55432" }).port, "55432");
});

test("確定性 UUID 格式正確", () => {
  assert.match(deterministicUuid("a"), /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(deterministicUuid("a"), deterministicUuid("a"));
});

test("真實 MOJ OpenAPI：刑法與勞動基準法解析、20 欄位、SHA-256、日期保持 null", { skip: !haveMoj && "ChLaw.json 不在本機" }, () => {
  const { json, sha256 } = loadChLaw(CHLAW);
  assert.match(sha256, /^[0-9a-f]{64}$/);
  const [criminal, labor] = findMojLaws(json, ["中華民國刑法", "勞動基準法"]);
  for (const [law, pcode, minArticles] of [[criminal, "C0000001", 400], [labor, "N0030001", 90]]) {
    const p = parseMojLaw(law);
    assert.equal(p.statute.statute_code, pcode);
    assert.ok(p.stats.articles >= minArticles);
    assert.equal(p.stats.lossless, true);
    assert.equal(p.stats.unparsed_article_no, 0);
    assert.equal(p.version.effective_from, null);
    const { record, validation } = toStandardRecord(p, { retrieved_at: "2026-12-19T00:00:00.000Z" });
    assert.equal(validation.ok, true, JSON.stringify(validation.errors));
    for (const c of STANDARD_COLUMNS) assert.ok(c in record, c);
    assert.equal(record.license_status, "OPEN_LICENSE");
    assert.equal(record.license_name, "政府資料開放授權條款-第1版");
    assert.equal(record.verification_status, "PENDING");
    assert.match(record.content_sha256, /^[0-9a-f]{64}$/);
    const sql = buildLawSql(p, record, { batchTag: "t" });
    assert.ok(sql.includes("ai_lawyer_statute_articles"));
    assert.ok(!/dark_star_legal_/.test(sql));
  }
  const pc = parseMojLaw(criminal);
  assert.ok(pc.entries.some((e) => e.article_key && e.article_key.includes("-")), "刑法應有之條（如 6-1 形式）");
});

test("真實 MOJ OpenAPI：民法 99991231 不當成 effective_from", { skip: !haveMoj && "ChLaw.json 不在本機" }, () => {
  const { json } = loadChLaw(CHLAW);
  const [civil] = findMojLaws(json, ["民法"]);
  const p = parseMojLaw(civil);
  assert.equal(p.version.effective_from, null);
});
