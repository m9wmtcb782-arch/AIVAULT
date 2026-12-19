// AIVAULT AI LAWYER — Bot 02 版本治理核心模組單元測試
// 全部使用合成資料與 example.invalid 網址；不代表任何真實法規已收錄或查證。
import test from "node:test";
import assert from "node:assert/strict";
import {
  STANDARD_COLUMNS, VERIFICATION_STATUSES, VERIFICATION_TO_PR157,
  canonicalizeContent, contentSha256, sha256Hex,
  classifyIncomingVersion, appendVersion, splitArticles, diffStatuteVersions,
  findApplicableVersion, validateStandardRecord, AiLawyerDataError,
} from "../core/versioning-core.mjs";

const NOW = "2026-12-19T12:00:00.000Z";

function rec(over = {}) {
  const content_text = over.content_text ?? "第 1 條\n測試條文甲。";
  return {
    record_id: "r1",
    source_id: "SRC-1",
    jurisdiction: "TW",
    document_type: "statute",
    title: "測試法規",
    citation: "TEST0001",
    source_url: "https://example.invalid/law/TEST0001",
    published_at: null,
    retrieved_at: NOW,
    effective_from: "2000-01-01",
    effective_to: null,
    version_label: "v1",
    license_status: "OPEN_LICENSE",
    verification_status: "CONFIRMED",
    content_sha256: contentSha256(content_text),
    ingestion_status: "INGESTED",
    verified_at: NOW,
    verified_by: "synthetic-test",
    created_at: NOW,
    updated_at: NOW,
    layer: "FIXED_LEGAL_KNOWLEDGE",
    content_text,
    has_transitional_rules: false,
    ...over,
  };
}

// ---------- 20 欄位與狀態 ----------
test("標準欄位共 20 個且名稱正確", () => {
  assert.equal(STANDARD_COLUMNS.length, 20);
  assert.deepEqual([...STANDARD_COLUMNS], [
    "record_id","source_id","jurisdiction","document_type","title","citation","source_url",
    "published_at","retrieved_at","effective_from","effective_to","version_label","license_status",
    "verification_status","content_sha256","ingestion_status","verified_at","verified_by","created_at","updated_at"]);
});

test("查證狀態只允許 5 種", () => {
  assert.deepEqual([...VERIFICATION_STATUSES], ["CONFIRMED", "NOT VERIFIED", "REQUIRES REVIEW", "REJECTED", "PENDING"]);
  for (const s of VERIFICATION_STATUSES) {
    const r = rec({ verification_status: s });
    assert.equal(validateStandardRecord(r).ok, true, s);
  }
});

test("PR #157 狀態字串（VERIFIED / NOT_VERIFIED）不屬於允許的 5 種，應被拒絕", () => {
  for (const s of ["VERIFIED", "NOT_VERIFIED", "REQUIRES_REVIEW", "BLOCKED", "confirmed"]) {
    const v = validateStandardRecord(rec({ verification_status: s }));
    assert.equal(v.ok, false, s);
    assert.ok(v.errors.some((e) => e.code === "INVALID_VERIFICATION_STATUS"));
  }
  assert.equal(VERIFICATION_TO_PR157["CONFIRMED"], "VERIFIED");
  assert.equal(VERIFICATION_TO_PR157["PENDING"], null);
});

test("驗證：完整紀錄通過，缺少必填欄位失敗", () => {
  assert.equal(validateStandardRecord(rec()).ok, true);
  const v = validateStandardRecord(rec({ source_id: "", version_label: null }));
  assert.equal(v.ok, false);
  const fields = v.errors.filter((e) => e.code === "MISSING_REQUIRED").map((e) => e.field).sort();
  assert.deepEqual(fields, ["source_id", "version_label"]);
});

test("驗證：未知日期保持 null 可以通過；格式錯誤的日期被拒絕", () => {
  assert.equal(validateStandardRecord(rec({ effective_from: null, published_at: null })).ok, true);
  assert.equal(validateStandardRecord(rec({ effective_from: "2000/01/01" })).ok, false);
  assert.equal(validateStandardRecord(rec({ effective_from: "2000-02-30" })).ok, false);
});

test("驗證：必填欄位不得使用佔位字串", () => {
  const v = validateStandardRecord(rec({ source_id: "unknown" }));
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => e.code === "PLACEHOLDER_NOT_ALLOWED"));
});

test("驗證：SHA-256 格式與內容一致性", () => {
  assert.equal(validateStandardRecord(rec({ content_sha256: "abc" })).ok, false);
  const v = validateStandardRecord(rec({ content_sha256: sha256Hex("different") }));
  assert.ok(v.errors.some((e) => e.code === "SHA256_MISMATCH_CONTENT"));
});

test("驗證：CONFIRMED 必須有 verified_at 與 verified_by；source_url 必須是 https", () => {
  assert.equal(validateStandardRecord(rec({ verified_by: null })).ok, false);
  assert.equal(validateStandardRecord(rec({ source_url: "http://example.invalid/x" })).ok, false);
});

test("驗證：effective_to 必須晚於 effective_from（半開區間）", () => {
  assert.equal(validateStandardRecord(rec({ effective_from: "2000-01-01", effective_to: "2000-01-01" })).ok, false);
  assert.equal(validateStandardRecord(rec({ effective_from: "2000-01-01", effective_to: "2001-01-01" })).ok, true);
});

// ---------- SHA-256 與衝突 ----------
test("SHA-256：正規化換行與行尾空白後雜湊一致", () => {
  assert.equal(contentSha256("第 1 條\r\n內容  \r\n"), contentSha256("第 1 條\n內容"));
  assert.notEqual(contentSha256("甲"), contentSha256("乙"));
  assert.match(contentSha256("x"), /^[a-f0-9]{64}$/);
  assert.equal(canonicalizeContent("  a  \n"), "a");
});

test("正常匯入：沒有既有版本 → 追加新版本", () => {
  const d = classifyIncomingVersion([], rec());
  assert.equal(d.action, "APPENDED_NEW_VERSION");
  assert.equal(d.ingestion_status, "INGESTED");
});

test("冪等去重：同版本同雜湊 → 略過", () => {
  const a = rec();
  const d = classifyIncomingVersion([a], rec({ record_id: "r1-again" }));
  assert.equal(d.action, "IDEMPOTENT_DUPLICATE");
  assert.equal(d.ingestion_status, "SKIPPED_DUPLICATE");
  const d2 = classifyIncomingVersion([a], rec());
  assert.equal(d2.action, "IDEMPOTENT_DUPLICATE");
});

test("同版本衝突：同版本不同雜湊 → 停止自動匯入、REQUIRES REVIEW、不覆寫", () => {
  const a = rec();
  const before = JSON.stringify(a);
  const incoming = rec({ record_id: "r2", content_text: "第 1 條\n被竄改的內容。" });
  const d = classifyIncomingVersion([a], incoming);
  assert.equal(d.action, "HALT_CONFLICT");
  assert.equal(d.ingestion_status, "HALTED_VERSION_CONFLICT");
  assert.equal(d.verification_status, "REQUIRES REVIEW");
  assert.equal(d.alert.conflict_type, "SAME_VERSION_HASH_MISMATCH");
  assert.equal(d.alert.existing_sha256, a.content_sha256);
  assert.equal(JSON.stringify(a), before);
});

test("同 record_id 不同雜湊 → 停止", () => {
  const d = classifyIncomingVersion([rec()], rec({ version_label: "vX", content_text: "不同" }));
  assert.equal(d.action, "HALT_CONFLICT");
  assert.equal(d.alert.conflict_type, "RECORD_ID_HASH_MISMATCH");
});

test("候選沒有合法雜湊且沒有內容 → 丟出錯誤", () => {
  assert.throws(() => classifyIncomingVersion([], { record_id: "x", content_sha256: "zz" }), AiLawyerDataError);
});

// ---------- 歷史版本追加與差異 ----------
test("追加歷史版本：舊版本保留，新版本為新 record_id，並建議關閉舊版本區間", () => {
  const old = rec();
  const snapshot = JSON.stringify(old);
  const next = rec({ record_id: "r2", version_label: "v2", effective_from: "2010-01-01", content_text: "第 1 條\n修正後條文。" });
  const out = appendVersion([old], next);
  assert.equal(out.decision.action, "APPENDED_NEW_VERSION");
  assert.equal(out.records.length, 2);
  assert.equal(out.records[0].content_text, old.content_text);
  assert.equal(out.records[0].effective_to, null);
  assert.equal(JSON.stringify(old), snapshot);
  assert.deepEqual(out.interval_updates.map((u) => [u.record_id, u.effective_to]), [["r1", "2010-01-01"]]);
});

test("追加時遇到同版本衝突：不追加", () => {
  const out = appendVersion([rec()], rec({ record_id: "r2", content_text: "衝突內容" }));
  assert.equal(out.decision.action, "HALT_CONFLICT");
  assert.equal(out.records.length, 1);
});

test("追加未通過驗證的版本 → 丟出錯誤", () => {
  assert.throws(() => appendVersion([], rec({ record_id: "r3", version_label: "v3", source_url: "ftp://example.invalid" })), AiLawyerDataError);
});

test("條文切割：支援「第 15-1 條」與中文條號", () => {
  const arts = splitArticles("第 1 條\n甲\n第 15-1 條\n乙\n第二條\n丙");
  assert.deepEqual(arts.map((a) => a.article_key), ["1", "15-1", "二"]);
});

test("新舊條文差異：新增、刪除、修改、未變更", () => {
  const oldV = { version_label: "v1", effective_from: "2000-01-01", content_text: "第 1 條\n甲\n第 2 條\n乙\n第 3 條\n丙" };
  const newV = { version_label: "v2", effective_from: "2010-01-01", content_text: "第 1 條\n甲\n第 2 條\n乙修正\n第 4 條\n丁" };
  const d = diffStatuteVersions(oldV, newV);
  assert.deepEqual(d.added.map((x) => x.article_key), ["4"]);
  assert.deepEqual(d.removed.map((x) => x.article_key), ["3"]);
  assert.deepEqual(d.modified.map((x) => x.article_key), ["2"]);
  assert.equal(d.unchanged_count, 1);
  assert.equal(d.structured, true);
  assert.equal(d.verification_status, "PENDING");
});

test("新舊條文差異：日期未知時照實為 null 並標 NOT VERIFIED", () => {
  const d = diffStatuteVersions({ version_label: "v1", content_text: "第 1 條\n甲" }, { version_label: "v2", effective_from: "2010-01-01", content_text: "第 1 條\n甲" });
  assert.equal(d.from_effective_from, null);
  assert.equal(d.verification_status, "NOT VERIFIED");
  assert.equal(d.reason, "EFFECTIVE_DATE_UNKNOWN");
});

// ---------- 指定日期適用版本 ----------
const versions = () => [
  rec({ record_id: "v1", version_label: "v1", effective_from: "2000-01-01", effective_to: "2010-01-01", content_text: "舊" }),
  rec({ record_id: "v2", version_label: "v2", effective_from: "2010-01-01", effective_to: null, content_text: "新" }),
];

test("指定日期：命中正確版本，邊界日屬於新版本（半開區間）", () => {
  assert.equal(findApplicableVersion(versions(), "2005-06-01").record.record_id, "v1");
  assert.equal(findApplicableVersion(versions(), "2009-12-31").record.record_id, "v1");
  const b = findApplicableVersion(versions(), "2010-01-01");
  assert.equal(b.record.record_id, "v2");
  assert.equal(b.verification_status, "CONFIRMED");
});

test("指定日期：早於所有版本 → NOT VERIFIED", () => {
  const r = findApplicableVersion(versions(), "1999-12-31");
  assert.equal(r.verification_status, "NOT VERIFIED");
  assert.equal(r.reason, "NO_EFFECTIVE_VERSION_FOUND");
});

test("指定日期：日期缺漏或格式錯誤 → NOT VERIFIED", () => {
  for (const d of [null, undefined, "", "2010/01/01"]) {
    const r = findApplicableVersion(versions(), d);
    assert.equal(r.verification_status, "NOT VERIFIED");
    assert.equal(r.reason, "AS_OF_DATE_MISSING_OR_INVALID");
  }
});

test("指定日期：版本生效日未知 → NOT VERIFIED", () => {
  const rs = [...versions(), rec({ record_id: "v0", version_label: "v0", effective_from: null })];
  const r = findApplicableVersion(rs, "2015-01-01");
  assert.equal(r.verification_status, "NOT VERIFIED");
  assert.equal(r.reason, "OTHER_VERSION_EFFECTIVE_DATE_UNKNOWN");
});

test("指定日期：版本重疊 → NOT VERIFIED 且不選任何版本", () => {
  const rs = [
    rec({ record_id: "a", version_label: "a", effective_from: "2000-01-01" }),
    rec({ record_id: "b", version_label: "b", effective_from: "2001-01-01" }),
  ];
  const r = findApplicableVersion(rs, "2002-01-01");
  assert.equal(r.verification_status, "NOT VERIFIED");
  assert.equal(r.reason, "AMBIGUOUS_EFFECTIVE_VERSION");
  assert.equal(r.record, null);
  assert.equal(r.match_count, 2);
});

test("指定日期：過渡條款／施行法／不溯及既往 → NOT VERIFIED", () => {
  const a = findApplicableVersion([rec({ has_transitional_rules: true })], "2005-01-01");
  assert.equal(a.reason, "TRANSITIONAL_RULES_REQUIRE_REVIEW");
  const b = findApplicableVersion([rec({ content_text: "第 1 條\n本法修正施行前之行為，適用舊法（不溯及既往）。" })], "2005-01-01");
  assert.equal(b.verification_status, "NOT VERIFIED");
  assert.equal(b.reason, "TRANSITIONAL_RULES_REQUIRE_REVIEW");
  const c = findApplicableVersion([rec({ flags: ["施行法"] })], "2005-01-01");
  assert.equal(c.reason, "TRANSITIONAL_RULES_REQUIRE_REVIEW");
});

test("指定日期：過渡條款標記未知 → NOT VERIFIED", () => {
  const r = findApplicableVersion([rec({ has_transitional_rules: null })], "2005-01-01");
  assert.equal(r.verification_status, "NOT VERIFIED");
  assert.equal(r.reason, "TRANSITIONAL_RULES_UNKNOWN");
});

test("指定日期：命中版本未查證或衝突停止 → NOT VERIFIED", () => {
  assert.equal(findApplicableVersion([rec({ verification_status: "PENDING" })], "2005-01-01").reason, "SOURCE_NOT_VERIFIED");
  assert.equal(findApplicableVersion([rec({ verification_status: "REQUIRES REVIEW" })], "2005-01-01").reason, "SOURCE_REQUIRES_REVIEW");
  assert.equal(findApplicableVersion([rec({ ingestion_status: "HALTED_VERSION_CONFLICT" })], "2005-01-01").reason, "SOURCE_REQUIRES_REVIEW");
});

test("指定日期：可用 source_id / citation 過濾", () => {
  const rs = [...versions(), rec({ record_id: "other", source_id: "SRC-2", citation: "OTHER" })];
  const r = findApplicableVersion(rs, "2005-01-01", { source_id: "SRC-1" });
  assert.equal(r.record.record_id, "v1");
});
