import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as V from "../../modules/ai-lawyer/contracts/contract-validator.mjs";

const dir = new URL("../../modules/ai-lawyer/contracts/", import.meta.url);
const load = (f) => JSON.parse(readFileSync(new URL(f, dir), "utf8"));
const legalSchema = load("legal-version.schema.json");
const threeSchema = load("three-layer-knowledge.schema.json");
const reasoningSchema = load("reasoning-and-debate.schema.json");
const apiSchema = load("unified-api.schema.json");

const H1 = "a".repeat(64);
const H2 = "b".repeat(64);
const base = () => ({
  record_id: "rec-civil-184-2021", source_id: "TW-LAW-CIVIL", jurisdiction: "TW", document_type: "statute",
  title: "民法", citation: "民法第184條", source_url: "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=B0000001",
  published_at: "2021-01-20", retrieved_at: "2026-12-19T10:00:00+08:00", effective_from: "2021-01-22", effective_to: null,
  version_label: "2021-01-20", license_status: "OPEN_LICENSE", verification_status: "NOT VERIFIED", content_sha256: H1,
  ingestion_status: "PENDING", verified_at: null, verified_by: null,
  created_at: "2026-12-19T10:00:00+08:00", updated_at: "2026-12-19T10:00:00+08:00",
});
const codes = (r) => r.errors.map((e) => e.code);

// ---------- 第四章 20 欄 ----------
test("第四章 20 欄清單與 schema required 完全一致", () => {
  assert.equal(V.REQUIRED_LEGAL_FIELDS.length, 20);
  assert.deepEqual([...legalSchema.required].sort(), [...V.REQUIRED_LEGAL_FIELDS].sort());
  assert.equal(legalSchema["x-required-field-count"], 20);
});

test("完整 20 欄紀錄通過", () => {
  const r = V.validateLegalVersionRecord(base());
  assert.equal(r.ok, true, JSON.stringify(r.errors));
});

test("逐一缺少 20 欄任一欄都失敗", () => {
  for (const f of V.REQUIRED_LEGAL_FIELDS) {
    const rec = base(); delete rec[f];
    const r = V.validateLegalVersionRecord(rec);
    assert.equal(r.ok, false, f);
    assert.ok(r.errors.some((e) => e.field === f && e.code === "MISSING_FIELD"), f);
  }
});

test("未知值可用 null 明確標示", () => {
  const r = V.validateLegalVersionRecord({ ...base(), citation: null, published_at: null, effective_from: null, content_sha256: null });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
});

test("SHA-256 格式錯誤被拒", () => {
  assert.ok(codes(V.validateLegalVersionRecord({ ...base(), content_sha256: "xyz" })).includes("INVALID_CONTENT_HASH"));
  assert.ok(codes(V.validateLegalVersionRecord({ ...base(), content_sha256: "A".repeat(64) })).includes("INVALID_CONTENT_HASH"));
});

test("source_url 必須 HTTPS", () => {
  assert.ok(codes(V.validateLegalVersionRecord({ ...base(), source_url: "http://example.invalid" })).includes("INVALID_SOURCE_URL"));
});

// ---------- 第十章 查證狀態 ----------
test("第十章 5 種查證狀態與 schema 一致", () => {
  assert.deepEqual([...V.VERIFICATION_STATES], ["CONFIRMED", "NOT VERIFIED", "REQUIRES REVIEW", "REJECTED", "PENDING"]);
  assert.deepEqual(legalSchema.properties.verification_status.enum, [...V.VERIFICATION_STATES]);
});

test("舊分支查證狀態字串不被接受，並提示對應值", () => {
  for (const [legacy, mapped] of [["VERIFIED", "CONFIRMED"], ["NOT_VERIFIED", "NOT VERIFIED"], ["VERIFIED_LOCAL_DATASET", "CONFIRMED"], ["pending_data_integration", "PENDING"]]) {
    const r = V.validateLegalVersionRecord({ ...base(), verification_status: legacy });
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => e.message.includes(mapped)), legacy);
    assert.equal(V.normalizeVerificationStatus(legacy), mapped);
  }
});

test("未查證資料不得標示 CONFIRMED", () => {
  const r = V.validateLegalVersionRecord({ ...base(), verification_status: "CONFIRMED" });
  assert.equal(r.ok, false);
  assert.ok(codes(r).includes("UNVERIFIED_MARKED_CONFIRMED"));
  const ok = V.validateLegalVersionRecord({ ...base(), verification_status: "CONFIRMED", verified_at: "2026-12-19T11:00:00+08:00", verified_by: "official-source-check" });
  assert.equal(ok.ok, true, JSON.stringify(ok.errors));
  const noHash = V.validateLegalVersionRecord({ ...base(), verification_status: "CONFIRMED", verified_at: "2026-12-19T11:00:00+08:00", verified_by: "x", content_sha256: null });
  assert.equal(noHash.ok, false);
});

// ---------- 版本不可覆蓋與同版衝突 ----------
test("新版本以新紀錄追加，舊版本保留", () => {
  const old = base();
  const newer = { ...base(), record_id: "rec-civil-184-2026", version_label: "2026", content_sha256: H2, effective_from: "2026-01-01" };
  const r = V.planAppendLegalVersion([old], newer);
  assert.equal(r.action, "APPENDED_NEW_VERSION");
  assert.equal(r.records.length, 2);
  assert.deepEqual(r.records[0], old);
});

test("同版不同 SHA-256：停止自動匯入並隔離為 REQUIRES REVIEW", () => {
  const old = base();
  const conflict = { ...base(), record_id: "rec-civil-184-dup", content_sha256: H2 };
  const r = V.planAppendLegalVersion([old], conflict);
  assert.equal(r.action, "HALTED_VERSION_CONFLICT");
  assert.equal(r.conflict.code, "SAME_VERSION_HASH_CONFLICT");
  assert.equal(r.records.length, 1);
  assert.deepEqual(r.records[0], old);
  assert.equal(r.halted_record.verification_status, "REQUIRES REVIEW");
  assert.equal(r.halted_record.ingestion_status, "HALTED_VERSION_CONFLICT");
});

test("同 record_id 不同內容不得覆寫", () => {
  const r = V.planAppendLegalVersion([base()], { ...base(), content_sha256: H2 });
  assert.equal(r.action, "HALTED_VERSION_CONFLICT");
  assert.equal(r.conflict.code, "IMMUTABLE_VERSION_CONFLICT");
});

test("相同內容重複匯入為冪等", () => {
  assert.equal(V.planAppendLegalVersion([base()], base()).action, "SKIPPED_DUPLICATE");
  assert.equal(V.planAppendLegalVersion([base()], { ...base(), record_id: "other-id" }).action, "SKIPPED_DUPLICATE");
});

test("不合法候選不得追加", () => {
  const bad = base(); delete bad.source_id;
  assert.equal(V.planAppendLegalVersion([], bad).action, "REJECTED_INVALID");
});

test("detectVersionHashConflicts 找出衝突", () => {
  const d = V.detectVersionHashConflicts([base(), { ...base(), record_id: "x", content_sha256: H2 }]);
  assert.equal(d.conflict, true);
  assert.equal(d.conflicts[0].status, "REQUIRES REVIEW");
  assert.equal(V.detectVersionHashConflicts([base(), { ...base(), record_id: "y", version_label: "2026" }]).conflict, false);
});

test("覆蓋／刪除版本操作一律禁止", () => {
  for (const op of ["UPDATE_CONTENT", "OVERWRITE", "REPLACE", "DELETE", "UPSERT"]) assert.equal(V.validateVersionMutation(op).ok, false, op);
  assert.equal(V.validateVersionMutation("APPEND").ok, true);
});

test("適用版本：唯一候選且已查證才 CONFIRMED，否則 NOT VERIFIED", () => {
  const v2021 = base();
  const v2026 = { ...base(), record_id: "r2", version_label: "2026", effective_from: "2026-01-01", content_sha256: H2 };
  assert.equal(V.selectVersionAt([v2021, v2026], "2023-06-01").status, "NOT VERIFIED");
  assert.equal(V.selectVersionAt([v2021, { ...v2021, record_id: "dup" }], "2023-06-01").reason, "AMBIGUOUS_EFFECTIVE_VERSION");
  assert.equal(V.selectVersionAt([v2021], "2019-01-01").reason, "NO_EFFECTIVE_VERSION_FOUND");
  const confirmed = { ...v2021, verification_status: "CONFIRMED", verified_at: "2026-12-19T11:00:00+08:00", verified_by: "x" };
  assert.equal(V.selectVersionAt([confirmed, v2026], "2023-06-01").status, "CONFIRMED");
});

// ---------- 三層知識架構 ----------
test("三層 layer 列舉", () => {
  assert.deepEqual(threeSchema.properties.layer.enum, [...V.LAYERS]);
});

test("固定知識庫：學術資料不得當正式法源", () => {
  const ok = V.validateFixedKnowledgeRecord({ ...base(), layer: "FIXED_LEGAL_KNOWLEDGE", authority_class: "OFFICIAL_LEGAL_AUTHORITY" });
  assert.equal(ok.ok, true, JSON.stringify(ok.errors));
  const bad = V.validateFixedKnowledgeRecord({ ...base(), layer: "FIXED_LEGAL_KNOWLEDGE", document_type: "scholarship", authority_class: "OFFICIAL_LEGAL_AUTHORITY" });
  assert.ok(codes(bad).includes("SCHOLARSHIP_AS_AUTHORITY"));
});

const live = () => ({ ...base(), record_id: "news-1", layer: "LIVE_RESEARCH", document_type: "news", research_kind: "NEWS", query_text: "民法 修法 新聞", contains_confidential_case_data: false, search_scope: { sources: ["中央社"], from: "2026-12-01", to: "2026-12-19" }, representativeness_limitations: "僅涵蓋單一媒體，樣本有限", effective_from: null });

test("新聞／輿論須標示搜尋範圍與代表性限制", () => {
  assert.equal(V.validateLiveResearchRecord(live()).ok, true, JSON.stringify(V.validateLiveResearchRecord(live()).errors));
  assert.ok(codes(V.validateLiveResearchRecord({ ...live(), search_scope: null })).includes("MISSING_SEARCH_SCOPE"));
  assert.ok(codes(V.validateLiveResearchRecord({ ...live(), research_kind: "PUBLIC_SENTIMENT", representativeness_limitations: "" })).includes("MISSING_REPRESENTATIVENESS"));
});

test("輿論不得當證據或決定法律結論", () => {
  assert.ok(codes(V.validateLiveResearchRecord({ ...live(), may_be_used_as_legal_evidence: true })).includes("SENTIMENT_AS_EVIDENCE"));
  assert.ok(codes(V.validateLiveResearchRecord({ ...live(), may_determine_legal_conclusion: true })).includes("SENTIMENT_DECIDES_CONCLUSION"));
});

test("機密案件欄位禁止送入公開搜尋", () => {
  assert.ok(codes(V.validatePublicSearchRequest({ query_text: "車禍", party_name: "王小明" })).includes("CONFIDENTIAL_IN_PUBLIC_SEARCH"));
  assert.ok(codes(V.validatePublicSearchRequest({ query_text: "車禍", filters: { case_id: "C-1" } })).includes("CONFIDENTIAL_IN_PUBLIC_SEARCH"));
  assert.ok(codes(V.validatePublicSearchRequest({ query_text: "車禍", contains_confidential_case_data: true })).includes("CONFIDENTIAL_IN_PUBLIC_SEARCH"));
  assert.equal(V.validatePublicSearchRequest({ query_text: "民法 侵權行為 車禍" }).ok, true);
});

test("搜尋字串含案件當事人姓名時拒絕", () => {
  const ctx = { party_name: "王小明", narrative: "於台北市信義區發生車禍" };
  assert.equal(V.validatePublicSearchRequest({ query_text: "王小明 車禍 判決" }, ctx).ok, false);
  assert.equal(V.validateLiveResearchRecord({ ...live(), query_text: "於台北市信義區發生車禍 新聞報導" }, ctx).ok, false);
  assert.equal(V.validatePublicSearchRequest({ query_text: "車禍 損害賠償 新聞" }, ctx).ok, true);
  assert.ok(codes(V.validateLiveResearchRecord({ ...live(), contains_confidential_case_data: undefined })).includes("CONFIDENTIAL_IN_PUBLIC_SEARCH"));
});

const mem = (o = {}) => ({ layer: "CASE_MEMORY", case_id: "C-A", owner_id: "U-1", item_id: "i1", item_type: "analysis", version_no: 1, supersedes_item_id: null, correction_reason: null, confidentiality_level: "CONFIDENTIAL", created_at: "2026-12-19T10:00:00+08:00", ...o });

test("案件記憶基本欄位與歷史版本追加", () => {
  assert.equal(V.validateCaseMemoryRecord(mem()).ok, true);
  assert.ok(codes(V.validateCaseMemoryRecord(mem({ version_no: 2 }))).includes("HISTORY_OVERWRITE_RISK"));
  assert.equal(V.validateCaseMemoryRecord(mem({ item_id: "i2", version_no: 2, supersedes_item_id: "i1", correction_reason: "當事人補充事實" })).ok, true);
});

test("不同案件不得混用", () => {
  assert.equal(V.validateCaseMemoryScope([mem(), mem({ item_id: "i2" })], "C-A").ok, true);
  assert.ok(codes(V.validateCaseMemoryScope([mem(), mem({ item_id: "b", case_id: "C-B" })], "C-A")).includes("CROSS_CASE_DATA_LEAK"));
  assert.ok(codes(V.validateCaseMemoryScope([mem(), mem()], "C-A")).includes("DUPLICATE_ITEM_VERSION"));
  assert.equal(V.validateCaseMemoryScope([mem()], "").ok, false);
});

// ---------- 第五章 12 引擎 ----------
test("新版 12 引擎 ID／名稱與 schema 一致", () => {
  assert.equal(V.ENGINES.length, 12);
  assert.deepEqual(reasoningSchema["x-engines"].map((e) => [e.engine_id, e.name]), V.ENGINES.map((e) => [e.engine_id, e.name]));
  assert.equal(V.ENGINES[7].name, "法院觀點及爭點預測引擎");
  assert.equal(V.ENGINES[8].name, "程序、時效及法律風險引擎");
  assert.equal(V.ENGINES[9].name, "和解、協商及解決方案引擎");
  assert.equal(V.ENGINES[10].name, "法律文件生成及引用驗證引擎");
  assert.equal(V.ENGINES[11].name, "整合策略及最終覆核引擎");
});

test("符合新版的引擎登錄表通過；Bot 03 舊版 08–12 被拒", () => {
  assert.equal(V.validateEngineRegistry(V.ENGINES.map((e) => ({ engine_id: e.engine_id, name: e.number + " " + e.name }))).ok, true);
  const legacy = [
    ["01-legal-retrieval", "01 法律檢索"], ["02-precedent-analysis", "02 判例分析"], ["03-fact-investigation", "03 案情調查"],
    ["04-evidence-analysis", "04 證據分析"], ["05-legal-application", "05 法律適用"], ["06-proponent-advocacy", "06 正方攻防"],
    ["07-opponent-advocacy", "07 反方攻防"], ["08-psychology-negotiation", "08 心理及談判分析"], ["09-debate-strategy", "09 辯論策略"],
    ["10-legal-documents", "10 法律文書"], ["11-litigation-risk", "11 訴訟程序及風險"], ["12-resolution-strategy", "12 解決方案及策略決策"],
  ].map(([engine_id, name]) => ({ engine_id, name }));
  const r = V.validateEngineRegistry(legacy);
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.field === "08-court-perspective"));
  assert.equal(V.validateEngineRegistry(V.ENGINES.slice(0, 11)).ok, false);
});

// ---------- 第十三章 執行狀態 ----------
test("第十三章 5 種執行狀態與 schema 一致", () => {
  assert.deepEqual([...V.EXECUTION_STATES], ["MODEL_AVAILABLE", "MODEL_UNAVAILABLE", "RULE_ONLY", "STRUCTURAL_OFFLINE", "REQUIRES_REVIEW"]);
  assert.deepEqual(reasoningSchema.$defs.ExecutionStatus.enum, [...V.EXECUTION_STATES]);
});

test("STRUCTURAL_OFFLINE 不可宣稱真推理", () => {
  assert.equal(V.validateExecutionStatus({ execution_status: "STRUCTURAL_OFFLINE", claims_real_ai_reasoning: false }).ok, true);
  assert.ok(codes(V.validateExecutionStatus({ execution_status: "STRUCTURAL_OFFLINE", claims_real_ai_reasoning: true })).includes("OFFLINE_CLAIMS_REAL_REASONING"));
  assert.ok(codes(V.validateExecutionStatus({ execution_status: "STRUCTURAL_OFFLINE" })).includes("MISSING_REASONING_CLAIM_FLAG"));
  assert.ok(codes(V.validateExecutionStatus({ execution_status: "RULE_ONLY", claims_real_ai_reasoning: true })).includes("OFFLINE_CLAIMS_REAL_REASONING"));
  assert.ok(codes(V.validateExecutionStatus({ execution_status: "STRUCTURAL_OFFLINE", claims_real_ai_reasoning: false, disclosure: "本結果為真正的 AI 推理" })).includes("OFFLINE_CLAIMS_REAL_REASONING"));
  assert.equal(V.validateExecutionStatus({ execution_status: "MODEL_AVAILABLE", claims_real_ai_reasoning: true }).ok, true);
  assert.equal(V.validateExecutionStatus({ execution_status: "FREE_MODEL_LIVE" }).ok, false);
});

test("未經授權使用付費 API 被拒", () => {
  assert.ok(codes(V.validateExecutionStatus({ execution_status: "MODEL_AVAILABLE", paid_api_used: true })).includes("PAID_API_NOT_AUTHORIZED"));
});

test("引擎結果須附來源版本；無來源須標不確定性", () => {
  const good = { engine_id: "01-legal-retrieval", engine_name: "法律資料檢索及版本引擎", execution_status: "STRUCTURAL_OFFLINE", claims_real_ai_reasoning: false, sources: [{ record_id: "r", version_label: "v1", verification_status: "NOT VERIFIED" }], uncertainties: [] };
  assert.equal(V.validateEngineResult(good).ok, true, JSON.stringify(V.validateEngineResult(good).errors));
  assert.ok(codes(V.validateEngineResult({ ...good, sources: [] })).includes("NO_SOURCE_NO_UNCERTAINTY"));
  assert.ok(codes(V.validateEngineResult({ ...good, sources: [{ record_id: "r", verification_status: "NOT VERIFIED" }] })).includes("SOURCE_WITHOUT_VERSION"));
  assert.ok(codes(V.validateEngineResult({ ...good, engine_id: "08-psychology-negotiation" })).includes("UNKNOWN_ENGINE_ID"));
});

// ---------- 第六章 六輪攻防 ----------
const debate = () => ({
  case_id: "C-A",
  rounds: V.DEBATE_ROUNDS.map((d) => ({ round: d.round, name: d.name, input: { x: d.round }, output: { y: d.round }, citations: [], revision_reason: d.round === 5 ? "反方指出證據缺口，補強證據清單" : null, execution_status: "STRUCTURAL_OFFLINE", claims_real_ai_reasoning: false })),
});

test("六輪順序與名稱與 schema 一致", () => {
  assert.deepEqual(reasoningSchema["x-six-rounds"].map((r) => r.name), ["正方主張", "反方攻擊", "法院角度審查", "證據重新檢查", "策略修正", "最終整合"]);
  assert.deepEqual(reasoningSchema["x-six-rounds"].map((r) => r.name), V.DEBATE_ROUNDS.map((r) => r.name));
});

test("正確六輪攻防通過", () => {
  const r = V.validateSixRoundDebate(debate());
  assert.equal(r.ok, true, JSON.stringify(r.errors));
});

test("第 4 輪為心理及談判分析（舊版）被拒", () => {
  const d = debate(); d.rounds[3].name = "心理及談判分析";
  assert.ok(codes(V.validateSixRoundDebate(d)).includes("ROUND_NAME"));
});

test("輪次順序錯亂被拒", () => {
  const d = debate(); [d.rounds[1], d.rounds[2]] = [d.rounds[2], d.rounds[1]];
  assert.ok(codes(V.validateSixRoundDebate(d)).includes("ROUND_ORDER"));
  const d2 = debate(); d2.rounds.pop();
  assert.ok(codes(V.validateSixRoundDebate(d2)).includes("ROUND_COUNT"));
});

test("每輪須保存 I/O、引用、修正原因", () => {
  for (const [f, c] of [["input", "ROUND_INPUT_MISSING"], ["output", "ROUND_OUTPUT_MISSING"], ["citations", "ROUND_CITATIONS_MISSING"], ["revision_reason", "ROUND_REVISION_REASON_MISSING"]]) {
    const d = debate(); delete d.rounds[2][f];
    assert.ok(codes(V.validateSixRoundDebate(d)).includes(c), f);
  }
  const d = debate(); d.rounds[4].revision_reason = null;
  assert.ok(codes(V.validateSixRoundDebate(d)).includes("ROUND5_REVISION_REASON_REQUIRED"));
});

test("六輪中 STRUCTURAL_OFFLINE 宣稱真推理被拒", () => {
  const d = debate(); d.rounds[5].claims_real_ai_reasoning = true;
  assert.ok(codes(V.validateSixRoundDebate(d)).includes("OFFLINE_CLAIMS_REAL_REASONING"));
});

// ---------- 統一 API ----------
test("11 條 /api/legal/* 與 schema 一致，並載明不新增 Edge Function", () => {
  assert.equal(V.API_ROUTES.length, 11);
  assert.deepEqual(apiSchema["x-routes"].map((r) => r.route), [...V.API_ROUTES]);
  assert.match(apiSchema["x-deployment-constraint"].decision, /107/);
  assert.match(apiSchema["x-deployment-constraint"].decision, /不新增 Edge Function/);
  for (const r of V.API_ROUTES) assert.equal(V.validateApiRoute(r).ok, true);
  assert.equal(V.validateApiRoute("admin").ok, false);
});

test("統一 API 回應共同格式", () => {
  const res = { ok: true, route: "statutes", jurisdiction: "TW", data: [], sources: [], verification_status: "NOT VERIFIED", execution_status: "RULE_ONLY", requires_human_review: true, ai_disclosure: "本服務由 AI 提供，非持牌律師意見", generated_at: "2026-12-19T10:00:00+08:00" };
  assert.equal(V.validateApiResponse(res).ok, true, JSON.stringify(V.validateApiResponse(res).errors));
  assert.ok(codes(V.validateApiResponse({ ...res, route: "documents", requires_human_review: false })).includes("HUMAN_REVIEW_REQUIRED"));
  assert.ok(codes(V.validateApiResponse({ ...res, execution_status: "STRUCTURAL_OFFLINE", claims_real_ai_reasoning: true })).includes("OFFLINE_CLAIMS_REAL_REASONING"));
  assert.ok(codes(V.validateApiResponse({ ...res, ai_disclosure: "律師事務所" })).includes("AI_DISCLOSURE_REQUIRED"));
});
