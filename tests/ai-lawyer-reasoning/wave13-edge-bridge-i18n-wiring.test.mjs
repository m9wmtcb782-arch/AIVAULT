/** Wave 13：Edge Function reasoningHandler 橋接與多法域聲明自動接線。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createEdgeFunctionReasoningHandler, BOT02_WAVE8_AUDITED_COMMIT, AUTHENTICATED_REASONING_ROUTES_7,
  runMasterBrain, exportLegalDocument, runHearingDrill, getLegalDisclaimers,
} from "../../modules/ai-lawyer/reasoning/index.mjs";
import { ENGINES } from "../../modules/ai-lawyer/reasoning/engines/index.mjs";
import { syntheticCase, ctx } from "./helpers.mjs";

async function blocked(fn) {
  const orig = globalThis.fetch; let calls = 0;
  globalThis.fetch = () => { calls++; throw new Error("blocked"); };
  try { const out = await fn(); return { out, calls }; } finally { globalThis.fetch = orig; }
}
const PATCH_KEYS = ["status", "ok", "data", "sources", "verification_status", "execution_status", "uncertainties", "requires_human_review"];

test("[bridge] 7 條需登入路由與 sentiment 都能處理，回傳 Bot 02 patch 格式，預設離線", async () => {
  assert.equal(BOT02_WAVE8_AUDITED_COMMIT, "286ec824");
  assert.deepEqual([...AUTHENTICATED_REASONING_ROUTES_7], ["intake", "case-analysis", "evidence", "opponent-analysis", "strategy", "documents", "voice-session"]);
  const { calls } = await blocked(async () => {
    const h = createEdgeFunctionReasoningHandler();
    for (const route of AUTHENTICATED_REASONING_ROUTES_7) {
      const body = { ...syntheticCase(), ...(route === "voice-session" ? { action: "start" } : {}), ...(route === "documents" ? { requested_document_type: "答辯狀" } : {}) };
      const out = await h({ route, user: { id: "user-1" }, body, caseMemory: null });
      for (const k of PATCH_KEYS) assert.ok(k in out, route + " " + k);
      assert.equal(out.status, 200, route + " " + JSON.stringify(out.error));
      assert.equal(out.bridge.authenticated_user_id, "user-1");
      assert.equal(out.bridge.external_calls, 0);
      assert.equal(out.bridge.allow_external_call, false);
    }
    const s = await h({ route: "sentiment", body: { sentiment_summary: "公開討論（合成）" } });
    assert.equal(s.status, 200);
    const bad = await h({ route: "statutes", body: {} });
    assert.equal(bad.status, 404);
  });
  assert.equal(calls, 0);
});

test("[bridge] 缺少 user_id 回 401；跨使用者或跨案件回 403；supabaseStore 會被記錄為可用", async () => {
  const listed = [];
  const caseMemoryStore = { async listCases(u) { listed.push(u); return u === "user-1" ? [{ id: "case-1" }] : [{ id: "case-2" }]; }, async listFacts() { return []; }, async listEvidence() { return []; } };
  const h = createEdgeFunctionReasoningHandler({ bot02Modules: { caseMemoryStore } });
  for (const route of AUTHENTICATED_REASONING_ROUTES_7) {
    assert.equal((await h({ route, user: null, body: syntheticCase() })).status, 401, route);
    assert.equal((await h({ route, body: syntheticCase() })).error.code, "UNAUTHORIZED");
  }
  let r = await h({ route: "case-analysis", user: { id: "user-1" }, body: { ...syntheticCase(), user_id: "user-2" } });
  assert.equal(r.status, 403);
  assert.equal(r.error.code, "FORBIDDEN_CASE_ACCESS");
  r = await h({ route: "case-analysis", user: { id: "user-1" }, body: { ...syntheticCase(), case_id: "case-2" } });
  assert.equal(r.status, 403);
  assert.ok(listed.includes("user-1"));
  const sb = { marker: "supabase-store" };
  r = await h({ route: "strategy", user: { id: "user-1" }, body: { ...syntheticCase(), case_id: "case-1" }, caseMemory: null, supabaseStore: sb, caseMemorySearch: { total: 0 } });
  assert.equal(r.status, 200);
  assert.equal(r.bridge.supabase_store_available, true);
  assert.equal(r.bridge.case_memory_search_provided, true);
  assert.ok(!JSON.stringify(r).includes("supabase-store"));
  const h2 = createEdgeFunctionReasoningHandler({ supabaseStore: sb });
  assert.equal((await h2({ route: "intake", user: { id: "user-1" }, body: syntheticCase() })).bridge.supabase_store_available, true);
});

test("[i18n] Master Brain 依法域自動附 jurisdiction_disclaimer_bundle，既有欄位保留", async () => {
  for (const [j, expect] of [["TW", "TW"], ["US", "US"], ["JP", "JP"], ["EU", "EU"], ["SG", "SG"], ["XX", "UNKNOWN"]]) {
    const r = await runMasterBrain({ case: syntheticCase({ jurisdiction: j }) }, ctx());
    assert.equal(r.jurisdiction_disclaimer_bundle.jurisdiction, expect, j);
    assert.deepEqual(r.jurisdiction_disclaimer_bundle.not_licensed_attorney_disclaimer, getLegalDisclaimers(j).not_licensed_attorney_disclaimer);
    assert.equal(Object.keys(r.jurisdiction_disclaimer_bundle.verification_status_labels).length, 5);
  }
  const tw = await runMasterBrain({ case: syntheticCase() }, ctx());
  assert.equal(tw.jurisdiction_disclaimer_bundle.jurisdiction, "TW");
  assert.equal(tw.jurisdiction_disclaimer_bundle.fallback, false);
  assert.equal(tw.not_licensed_attorney_disclaimer, tw.jurisdiction_disclaimer_bundle.not_licensed_attorney_disclaimer);
  const a = JSON.stringify(await runMasterBrain({ case: syntheticCase({ jurisdiction: "JP" }) }, ctx()));
  const b = JSON.stringify(await runMasterBrain({ case: syntheticCase({ jurisdiction: "JP" }) }, ctx()));
  assert.equal(a, b);
});

test("[i18n] 文件匯出與模擬演練依法域附聲明組合，TW 向下相容", async () => {
  const e = await ENGINES["11-legal-documents"].run(syntheticCase({ requested_document_type: "和解書" }), ctx());
  const tw = exportLegalDocument(e.output);
  assert.equal(tw.jurisdiction_disclaimer_bundle.jurisdiction, "TW");
  assert.equal(tw.print_structure.jurisdiction_disclaimer_bundle.jurisdiction, "TW");
  assert.ok(tw.markdown.includes("[待補填]"));
  for (const j of ["US", "JP"]) {
    const x = exportLegalDocument(e.output, { jurisdiction: j });
    assert.equal(x.jurisdiction_disclaimer_bundle.jurisdiction, j);
    assert.equal(x.print_structure.jurisdiction_disclaimer_bundle.jurisdiction, j);
  }
  assert.equal(exportLegalDocument({ ...e.output.document, jurisdiction: "SG" }, { jurisdiction: "US" }).jurisdiction_disclaimer_bundle.jurisdiction, "SG");
  assert.equal(runHearingDrill({}).jurisdiction_disclaimer_bundle.jurisdiction, "TW");
  assert.equal(runHearingDrill({ jurisdiction: "US" }).jurisdiction_disclaimer_bundle.jurisdiction, "US");
  assert.equal(runHearingDrill({ jurisdiction: "EU" }).jurisdiction_disclaimer_bundle.jurisdiction, "EU");
  const us = await runMasterBrain({ case: syntheticCase({ jurisdiction: "US" }) }, ctx());
  assert.equal(runHearingDrill(us).jurisdiction_disclaimer_bundle.jurisdiction, "US");
});
