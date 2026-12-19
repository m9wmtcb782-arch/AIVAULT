// 預留統一 API 介面與 JSON Schema 結構測試。
//  [contract] 驗證 6 個 /api/legal/* 介面的請求／回應契約。
//  [pending Bot 02] 回應中的法律內容尚未以真實法規／判決資料驗證。
import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { LEGAL_API_ROUTES, handleLegalRequest, handlers } from "../../modules/ai-lawyer/reasoning/api/unified-endpoints.mjs";
import { validateAgainstSchema, validateDef, schemaRegistry, loadSchema } from "../../modules/ai-lawyer/reasoning/core/validator.mjs";
import { syntheticCase, ctx, exhaustedAdapter } from "./helpers.mjs";

const PATHS = [
  "/api/legal/intake",
  "/api/legal/case-analysis",
  "/api/legal/evidence",
  "/api/legal/opponent-analysis",
  "/api/legal/strategy",
  "/api/legal/documents",
];

test("[contract] 預留 6 個統一 API 路徑，皆有處理函式", () => {
  assert.deepEqual(LEGAL_API_ROUTES.map((r) => r.path), PATHS);
  for (const p of PATHS) assert.equal(typeof handlers[p], "function");
});

for (const p of PATHS) {
  test("[contract] " + p + "：有效請求回傳符合 ApiSuccessResponse 的結果，且需人工覆核", async () => {
    const body = { case: syntheticCase() };
    assert.deepEqual(await validateDef(body, "api-contracts.schema.json", "ApiRequest"), []);
    const res = await handleLegalRequest(p, body, ctx());
    assert.equal(res.http_status, 200);
    assert.deepEqual(await validateDef(res.body, "api-contracts.schema.json", "ApiSuccessResponse"), []);
    assert.equal(res.body.endpoint, p);
    assert.equal(res.body.requires_human_review, true);
    assert.match(res.body.not_licensed_attorney_disclaimer, /不得冒充持牌律師/);
    assert.equal(res.body.verification_mode, "STRUCTURAL_OFFLINE");
  });

  test("[contract] " + p + "：缺少 case 或 case 無效時回 400 + INVALID_INPUT（ApiErrorResponse）", async () => {
    for (const bad of [undefined, {}, { case: null }, { case: { facts: [] } }]) {
      const res = await handleLegalRequest(p, bad, ctx());
      assert.equal(res.http_status, 400);
      assert.equal(res.body.error.code, "INVALID_INPUT");
      assert.deepEqual(await validateDef(res.body, "api-contracts.schema.json", "ApiErrorResponse"), []);
    }
  });

  test("[contract] " + p + "：免費額度耗盡回 429 + FREE_QUOTA_EXHAUSTED，無付費備援", async () => {
    const { adapter, state } = exhaustedAdapter();
    const res = await handleLegalRequest(p, { case: syntheticCase() }, { ...ctx(), modelAdapter: adapter });
    assert.equal(res.http_status, 429);
    assert.equal(res.body.error.code, "FREE_QUOTA_EXHAUSTED");
    assert.equal(res.body.error.paid_fallback_attempted, false);
    assert.equal(state.paidCalls, 0);
  });
}

test("[contract] /api/legal/intake 回傳正規化案件與案情調查結果", async () => {
  const res = await handleLegalRequest("/api/legal/intake", { case: syntheticCase() }, ctx());
  assert.equal(res.body.data.accepted, true);
  assert.equal(res.body.data.intake.engine_id, "03-fact-investigation");
});

test("[contract] /api/legal/evidence 只執行證據分析引擎", async () => {
  const res = await handleLegalRequest("/api/legal/evidence", { case: syntheticCase() }, ctx());
  assert.deepEqual(res.body.data.engine_results.map((r) => r.engine_id), ["04-evidence-analysis"]);
});

test("[contract] /api/legal/opponent-analysis 與 /api/legal/strategy 預設附六輪辯論結果", async () => {
  const o = await handleLegalRequest("/api/legal/opponent-analysis", { case: syntheticCase() }, ctx());
  assert.equal(o.body.data.debate.rounds.length, 6);
  assert.equal(o.body.data.opponent_round.round, 2);
  const s = await handleLegalRequest("/api/legal/strategy", { case: syntheticCase() }, ctx());
  assert.equal(s.body.data.strategy_round.round, 5);
  assert.ok(s.body.data.final_report.adverse_facts_summary.length > 0);
  const s2 = await handleLegalRequest("/api/legal/strategy", { case: syntheticCase(), options: { skip_debate: true } }, ctx());
  assert.deepEqual(s2.body.data.engine_results.map((r) => r.engine_id), ["09-procedure-limitation-risk", "10-settlement-negotiation"]);
});

test("[contract] /api/legal/documents 回傳合規文書草稿，可指定文書類型", async () => {
  const res = await handleLegalRequest("/api/legal/documents", { case: syntheticCase(), options: { document_type: "答辯狀草稿" } }, ctx());
  const d = res.body.data.document;
  assert.equal(d.document_type, "答辯狀"); assert.equal(d.template_id, "answer_brief");
  assert.equal(d.requires_human_review, true);
  assert.deepEqual(await validateDef(d, "common.schema.json", "LegalDocumentDraft"), []);
});

test("[contract] 未知路徑回 404", async () => {
  const res = await handleLegalRequest("/api/legal/unknown", { case: syntheticCase() }, ctx());
  assert.equal(res.http_status, 404);
});

test("[contract] 三份 JSON Schema 皆可解析，且定義齊全", async () => {
  const dir = new URL("../../modules/ai-lawyer/reasoning/schemas/", import.meta.url);
  const files = (await readdir(dir)).sort();
  assert.deepEqual(files, ["api-contracts.schema.json", "common.schema.json", "engines.schema.json"]);
  for (const f of files) JSON.parse(await readFile(new URL(f, dir), "utf8"));
  const common = await loadSchema("common.schema.json");
  for (const def of ["LegalCaseInput", "LegalSourceCitation", "ReasoningTraceStep", "UncertaintyMarker", "AdverseFact", "EngineResult", "EngineError", "QuotaStatus", "LegalDocumentDraft", "DebateRoundResult", "SixRoundDebateResult"]) {
    assert.ok(common.$defs[def], "common 缺少 " + def);
  }
  const engines = await loadSchema("engines.schema.json");
  assert.equal(engines.engine_ids.length, 12);
  for (const id of engines.engine_ids) {
    assert.ok(engines.$defs[id].input && engines.$defs[id].output && engines.$defs[id].result, id);
  }
  const api = await loadSchema("api-contracts.schema.json");
  assert.deepEqual(api.endpoints.map((e) => e.path), PATHS);
});

test("[contract] Schema 驗證器：跨檔 $ref、enum、const 能正確判定", async () => {
  const registry = await schemaRegistry();
  const engines = registry["engines.schema.json"];
  assert.deepEqual(validateAgainstSchema(syntheticCase(), engines.$defs["01-legal-retrieval"].input, registry, engines), []);
  assert.ok(validateAgainstSchema({ case_summary: "x", client_role: "judge" }, engines.$defs["01-legal-retrieval"].input, registry, engines).length > 0);
  assert.ok((await validateDef({ requires_human_review: false }, "common.schema.json", "LegalDocumentDraft")).length > 0);
});

test("[contract] 模組原始碼不含任何金鑰或外部網路呼叫", async () => {
  const root = new URL("../../modules/ai-lawyer/reasoning/", import.meta.url);
  const files = [];
  async function walk(u) {
    for (const ent of await readdir(u, { withFileTypes: true })) {
      const c = new URL(ent.name + (ent.isDirectory() ? "/" : ""), u);
      if (ent.isDirectory()) await walk(c); else files.push(c);
    }
  }
  await walk(root);
  for (const f of files) {
    const text = await readFile(f, "utf8");
    assert.doesNotMatch(text, /fetch\s*\(/, f.pathname);
    assert.doesNotMatch(text, /(api[_-]?key|secret|token)\s*[:=]\s*["'][A-Za-z0-9_\-]{12,}/i, f.pathname);
    assert.doesNotMatch(text, /Deno\.env|process\.env/, f.pathname);
  }
});
