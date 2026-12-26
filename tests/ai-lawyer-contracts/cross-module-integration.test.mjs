// AIVAULT AI LAWYER — 步驟 1–3 跨模組整合煙霧測試（Bot 01 整合分支）
// 只做離線契約比對；全部使用合成資料與 example.invalid 網址，不代表任何真實法規已收錄或查證。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import * as bot01 from "../../modules/ai-lawyer/contracts/contract-validator.mjs";
import * as bot02 from "../../modules/ai-lawyer/data/core/versioning-core.mjs";
import * as bot03 from "../../modules/ai-lawyer/reasoning/core/blueprint-contract.mjs";
import * as bot04 from "../../modules/ai-lawyer/frontend/contracts/legal-contracts.js";
import { runMasterBrain } from "../../modules/ai-lawyer/reasoning/orchestrator/master-brain.mjs";
import { syntheticCase } from "../ai-lawyer-reasoning/helpers.mjs";

const schema = (name) => JSON.parse(readFileSync(new URL("../../modules/ai-lawyer/contracts/" + name, import.meta.url), "utf8"));
const sorted = (a) => [...a].sort();

const CANONICAL_20 = [
  "record_id", "source_id", "jurisdiction", "document_type", "title",
  "citation", "source_url", "published_at", "retrieved_at", "effective_from",
  "effective_to", "version_label", "license_status", "verification_status",
  "content_sha256", "ingestion_status", "verified_at", "verified_by",
  "created_at", "updated_at",
];
const CANONICAL_VERIFICATION = ["CONFIRMED", "NOT VERIFIED", "REQUIRES REVIEW", "REJECTED", "PENDING"];
const CANONICAL_EXECUTION = ["MODEL_AVAILABLE", "MODEL_UNAVAILABLE", "RULE_ONLY", "STRUCTURAL_OFFLINE", "REQUIRES_REVIEW"];

test("[cross] 第四章 20 欄：Bot 01 schema = Bot 01 validator = Bot 02 = Bot 03 = Bot 04（順序一致）", () => {
  assert.deepEqual(schema("legal-version.schema.json").required, CANONICAL_20);
  assert.deepEqual([...bot01.REQUIRED_LEGAL_FIELDS], CANONICAL_20);
  assert.deepEqual([...bot02.STANDARD_COLUMNS], CANONICAL_20);
  assert.deepEqual([...bot03.STANDARD_FIELDS_20], CANONICAL_20);
  assert.deepEqual([...bot04.SOURCE_CITATION_FIELD_NAMES], CANONICAL_20);
  for (const f of ["layer", "case_id", "issuing_authority", "ingestion_allowed", "excerpt"]) {
    assert.ok(bot03.OPTIONAL_COMPAT_FIELDS.includes(f), f);
    assert.ok(!bot03.STANDARD_FIELDS_20.includes(f), f);
  }
});

test("[cross] 第十章 5 種查證狀態：四個模組一致（含空格寫法）", () => {
  assert.deepEqual([...bot01.VERIFICATION_STATES], CANONICAL_VERIFICATION);
  assert.deepEqual([...bot02.VERIFICATION_STATUSES], CANONICAL_VERIFICATION);
  assert.deepEqual([...bot03.VERIFICATION_STATUSES], CANONICAL_VERIFICATION);
  assert.deepEqual([...bot04.VERIFICATION_STATUS_LIST], CANONICAL_VERIFICATION);
  assert.deepEqual(schema("legal-version.schema.json").properties.verification_status.enum, CANONICAL_VERIFICATION);
});

test("[cross] PR #157 底線寫法保留為相容對應，且不會把未知值升級為 CONFIRMED", () => {
  assert.equal(bot01.normalizeVerificationStatus("VERIFIED"), "CONFIRMED");
  assert.equal(bot01.normalizeVerificationStatus("NOT_VERIFIED"), "NOT VERIFIED");
  assert.equal(bot01.normalizeVerificationStatus("REQUIRES_REVIEW"), "REQUIRES REVIEW");
  assert.equal(bot02.VERIFICATION_TO_PR157["NOT VERIFIED"], "NOT_VERIFIED");
  assert.equal(bot02.VERIFICATION_TO_PR157["REQUIRES REVIEW"], "REQUIRES_REVIEW");
  assert.equal(bot03.toBlueprintVerification("REQUIRES_VERIFIED_CITATION"), "REQUIRES REVIEW");
  assert.equal(bot03.toBlueprintVerification("VERIFIED"), "REQUIRES REVIEW");
  assert.equal(bot04.normalizeVerificationStatus("NOT_VERIFIED"), "NOT VERIFIED");
  assert.equal(bot04.normalizeVerificationStatus("REQUIRES_REVIEW"), "REQUIRES REVIEW");
  assert.equal(bot03.toBlueprintVerification("???"), "NOT VERIFIED");
  assert.equal(bot04.normalizeVerificationStatus("???"), "NOT VERIFIED");
});

test("[cross] 第十三章 5 種執行狀態：Bot 01 = Bot 03 = Bot 04", () => {
  assert.deepEqual([...bot01.EXECUTION_STATES], CANONICAL_EXECUTION);
  assert.deepEqual([...bot03.EXECUTION_STATUSES], CANONICAL_EXECUTION);
  assert.deepEqual([...bot04.MODEL_EXECUTION_STATE_LIST], CANONICAL_EXECUTION);
});

test("[cross] Bot 04 的 11 條 /api/legal/* 路由 = Bot 01 API_ROUTES = unified-api.schema.json", () => {
  const fromSchema = schema("unified-api.schema.json")["x-routes"].map((r) => r.route);
  assert.equal(bot01.API_ROUTES.length, 11);
  assert.deepEqual(sorted(bot04.LEGAL_ROUTE_LIST.map((r) => r.route)), sorted(bot01.API_ROUTES));
  assert.deepEqual(sorted(fromSchema), sorted(bot01.API_ROUTES));
  for (const r of bot04.LEGAL_ROUTE_LIST) assert.equal(r.path, "/api/legal/" + r.route);
  for (const r of bot01.API_ROUTES) assert.equal(bot01.validateApiRoute(r).ok, true, r);
});

const NOW = "2026-12-19T12:00:00+08:00";
function sample(over = {}) {
  const content_text = "第 1 條\n合成測試條文（非真實法規）。";
  return {
    record_id: "syn-r1", source_id: "SYN-SRC-1", jurisdiction: "TW", document_type: "statute",
    title: "合成測試法規", citation: "SYN0001", source_url: "https://example.invalid/law/SYN0001",
    published_at: null, retrieved_at: NOW, effective_from: "2000-01-01", effective_to: null,
    version_label: "v1", license_status: "OPEN_LICENSE", verification_status: "CONFIRMED",
    content_sha256: bot02.contentSha256(content_text), ingestion_status: "INGESTED",
    verified_at: NOW, verified_by: "synthetic-test", created_at: NOW, updated_at: NOW,
    layer: "FIXED_LEGAL_KNOWLEDGE", content_text, has_transitional_rules: false,
    ...over,
  };
}

// Bot 02 自 Wave 2 起 ingestion_status 已改為大寫（與 001 migration CHECK 及 Bot 01 權威契約一致）。
// 舊小寫寫法僅保留為相容對照：Bot 01 契約會拒絕小寫，需經對照表轉為大寫後才通過。
const BOT02_INGESTION_TO_CANONICAL = Object.freeze({
  pending: "PENDING", ingested: "INGESTED", skipped_duplicate: "SKIPPED_DUPLICATE",
  halted_conflict: "HALTED_VERSION_CONFLICT",
});

test("[cross] Bot 02 驗證過的樣本紀錄 → Bot 01 契約驗證 → Bot 03 Master Brain 離線流程（STRUCTURAL_OFFLINE）", async () => {
  const v = bot02.validateStandardRecord(sample(), { now: NOW });
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  for (const f of CANONICAL_20) assert.ok(Object.prototype.hasOwnProperty.call(v.record, f), f);

  assert.equal(v.record.ingestion_status, "INGESTED");
  const legacyLower = { ...v.record, ingestion_status: "ingested" };
  const raw = bot01.validateLegalVersionRecord(legacyLower);
  const mapped = { ...v.record, ingestion_status: BOT02_INGESTION_TO_CANONICAL[v.record.ingestion_status] ?? v.record.ingestion_status };
  const checked = bot01.validateLegalVersionRecord(mapped);
  assert.equal(checked.ok, true, JSON.stringify(checked.errors));
  if (!raw.ok) assert.deepEqual(raw.errors.map((e) => e.field), ["ingestion_status"]);
  assert.equal(bot04.validateSourceCitation(mapped).valid, true, JSON.stringify(bot04.validateSourceCitation(mapped).errors));

  const mb = await runMasterBrain({ case: syntheticCase({ knowledge_context: { fixed_knowledge_base: [v.record] } }) });
  assert.equal(mb.ok, true, JSON.stringify(mb.error ?? null));
  assert.equal(mb.execution_status, "STRUCTURAL_OFFLINE");
  assert.equal(mb.ai_reasoning_performed, false);
  assert.equal(mb.knowledge_dispatch.fixed_knowledge_base.record_count, 1);
  assert.equal(mb.knowledge_dispatch.network_calls_performed, 0);
  assert.equal(mb.knowledge_dispatch.paid_api_calls_performed, 0);
  assert.deepEqual(mb.knowledge_dispatch.standard_fields, CANONICAL_20);
});

test("[cross] 生效區間半開 [effective_from, effective_to)：修法交界日只命中新版本（Bot 01 = Bot 02）", () => {
  const oldV = { ...sample({ record_id: "syn-old", version_label: "v1", effective_from: "2000-01-01", effective_to: "2020-01-01" }) };
  const newV = { ...sample({ record_id: "syn-new", version_label: "v2", effective_from: "2020-01-01", effective_to: null }) };
  const recs = [oldV, newV];
  assert.equal(bot01.selectVersionAt(recs, "2019-12-31").record.record_id, "syn-old");
  assert.equal(bot01.selectVersionAt(recs, "2020-01-01").record.record_id, "syn-new");
  assert.equal(bot02.findApplicableVersion(recs, "2019-12-31").record.record_id, "syn-old");
  assert.equal(bot02.findApplicableVersion(recs, "2020-01-01").record.record_id, "syn-new");
  assert.equal(bot02.findApplicableVersion(recs, "2020-01-01").match_count, 1);
  assert.equal(bot03.isEffectiveAt(oldV, "2019-12-31"), true);
  assert.equal(bot03.isEffectiveAt(oldV, "2020-01-01"), false);
  assert.equal(bot03.isEffectiveAt(newV, "2020-01-01"), true);
  assert.equal(bot03.EFFECTIVE_INTERVAL, "[effective_from, effective_to)");
  assert.match(schema("legal-version.schema.json")["x-effective-interval"], /^\[effective_from, effective_to\)/);
});
