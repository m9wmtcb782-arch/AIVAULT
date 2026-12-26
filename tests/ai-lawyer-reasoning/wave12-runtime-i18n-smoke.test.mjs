/** Wave 12：統一執行環境 9 步離線生命週期、11 路由、多法域聲明。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createAiLawyerReasoningRuntime, getLegalDisclaimers, getVerificationStatusLabel, listSupportedDisclaimerJurisdictions, LEGAL_DISCLAIMER_DICTIONARY,
} from "../../modules/ai-lawyer/reasoning/index.mjs";
import { syntheticCase } from "./helpers.mjs";

async function withFetchBlocked(fn) {
  const orig = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = () => { calls += 1; throw new Error("network blocked in test"); };
  try { const out = await fn(); return { out, calls }; } finally { globalThis.fetch = orig; }
}

const stageOf = (x) => x?.item?.stage ?? x?.stage ?? null;

test("[runtime] 9 步離線生命週期，fetch 被封鎖且 0 次呼叫", async () => {
  const { out, calls } = await withFetchBlocked(async () => {
    const rt = createAiLawyerReasoningRuntime();
    assert.ok(Object.isFrozen(rt));
    // 1 intake
    let s = rt.intake.createSession({ case_summary: "租期屆滿押金未返還（合成）", jurisdiction: "TW" });
    const adv = rt.intake.advanceTurn(s, [{ question_id: "q1", answer: "有簽租約（合成）" }]);
    const summary = rt.intake.getSummary(adv.session ?? adv);
    assert.ok(s && summary);
    // 2 evidence
    let item = rt.evidence.createItem({ evidence_id: "ev-1", file_name: "租約（合成）.png" });
    assert.equal(stageOf(item) ?? "DISPLAY_IMAGE", "DISPLAY_IMAGE");
    item = item.item ?? item;
    const ocr = rt.evidence.transition(item, "OCR_RESULT", { ocr_text: "租賃契約 違約金按日給付千分之五 甲方得隨時片面終止契約（合成）" });
    const blocked = rt.evidence.transition(ocr.item ?? ocr, "CONFIRMED_EVIDENCE", {});
    assert.notEqual(stageOf(blocked), "CONFIRMED_EVIDENCE");
    const confirmed = rt.evidence.transition(ocr.item ?? ocr, "CONFIRMED_EVIDENCE", { user_confirmed: true });
    assert.equal(stageOf(confirmed), "CONFIRMED_EVIDENCE");
    // 3 contract
    const red = rt.reviewContractRedFlags(confirmed.item ?? confirmed);
    assert.ok(red && typeof red === "object");
    // 4 timeline
    const tl = rt.analyzeTimelineConsistency({ jurisdiction: "TW", as_of_date: "2026-12-19", events: [
      { event_id: "t1", date: "2026-03-01", description: "簽約（合成）", origin_type: "DOCUMENT_RECORD" },
      { event_id: "t2", date: "2026-02-01", description: "付款（合成）", origin_type: "CLIENT_STATEMENT" },
    ] });
    assert.ok(tl && typeof tl === "object");
    // 5 master brain
    const { result, audit_snapshot } = await rt.runMasterBrainWithAudit({ case: syntheticCase() }, { now: "2026-12-19T00:00:00.000Z", auditOptions: { generatedAt: "2026-12-19T00:00:00.000Z" } });
    assert.equal(result.engine_results.length, 12);
    assert.ok(audit_snapshot);
    // 6 drill
    const drill = rt.generateHearingDrill(result);
    assert.deepEqual(drill.roles_covered, ["judge", "prosecutor", "mediator", "opposing_counsel"]);
    // 7 export
    const docRes = await rt.handleRoute({ method: "POST", path: "/api/legal/documents", body: { ...syntheticCase(), requested_document_type: "民事起訴狀" } });
    assert.equal(docRes.status, 200);
    const ex = rt.exportDocument(docRes.body.data);
    for (const k of ["markdown", "plain_text", "print_structure"]) assert.ok(ex[k], k);
    assert.ok(ex.markdown.includes("[待補填]") && ex.markdown.includes("引用查證附錄"));
    assert.equal(ex.print_structure.header_disclaimer, ex.print_structure.footer_disclaimer);
    // 8 verify
    const v = rt.verifyAuditSnapshot(audit_snapshot);
    assert.equal(v.valid ?? v.verified ?? v.ok, true, JSON.stringify(v));
    // 9 quality
    const q = rt.evaluateQuality(result, { auditSnapshot: audit_snapshot });
    const qs = JSON.stringify(q);
    for (let i = 1; i <= 8; i++) assert.ok(qs.includes("QM-0" + i), "QM-0" + i);
    assert.equal(q.de_identified, true);
    assert.equal(q.contains_case_secrets, false);
    return true;
  });
  assert.equal(out, true);
  assert.equal(calls, 0);
});

test("[runtime] 11 路由 handleRoute：bot02Modules 自動建立委派；預設 invokeFreeTierModel 離線", async () => {
  const { out, calls } = await withFetchBlocked(async () => {
    const statuteSearch = { searchStatutes: () => ({ results: [], total: 0 }) };
    const judgmentSearch = { searchJudgments: () => ({ items: [], results: [], total: 0, verification_status: "NOT VERIFIED" }) };
    const store = { async listFacts() { return []; }, async listEvidence() { return []; } };
    const rt = createAiLawyerReasoningRuntime({ bot02Modules: { statuteSearch, judgmentParser: {}, judgmentSearch, caseMemoryStore: store } });
    const meta = rt.getRuntimeMetadata();
    assert.equal(meta.routes_count, 11);
    assert.equal(meta.routes.length, 11);
    assert.equal(meta.bot02_delegate_source, "built_from_bot02_modules");
    assert.deepEqual(meta.bot02_delegate_routes, ["judgments", "research", "statutes"]);
    assert.equal(meta.offline_default, true);
    assert.equal(meta.contains_secrets, false);
    const statuses = {};
    for (const route of ["intake", "case-analysis", "evidence", "opponent-analysis", "strategy", "documents", "sentiment", "voice-session", "statutes", "judgments", "research"]) {
      const body = route === "sentiment" ? { sentiment_summary: "公開討論提到某類消費爭議（合成）" } : route === "voice-session" ? { action: "start" } : { ...syntheticCase(), query: "押金" };
      const r = await rt.handleRoute({ method: "POST", path: "/api/legal/" + route, body });
      statuses[route] = r.status;
      assert.equal(r.status, 200, route + " " + r.status);
    }
    for (const route of ["statutes", "judgments", "research"]) assert.equal(statuses[route], 200, route);
    const bare = createAiLawyerReasoningRuntime();
    assert.equal((await bare.handleRoute({ method: "POST", path: "/api/legal/statutes", body: { query: "x" } })).status, 501);
    assert.equal(bare.getRuntimeMetadata().bot02_delegates_wired, false);
    let modelCalls = 0;
    const injected = createAiLawyerReasoningRuntime({ freeTierTransport: { provider: "groq_free", allowExternalCall: false, execute: async () => { modelCalls++; } } });
    const m = await injected.invokeFreeTierModel({ engineId: "03-fact-investigation" });
    assert.equal(m.execution_status, "STRUCTURAL_OFFLINE");
    assert.equal(m.external_calls, 0);
    assert.equal(modelCalls, 0);
    assert.equal((await bare.invokeFreeTierModel({ engineId: "03-fact-investigation" })).external_calls, 0);
    assert.ok(bare.buildEnginePromptPack("03-fact-investigation", {}).system_prompt);
    assert.ok(bare.buildDebateRoundPromptPack(1, {}));
    assert.equal(bare.validateModelResponse("03-fact-investigation", "not json").valid, false);
    assert.equal(bare.estimateTwCourtFees({ claim_amount_twd: 100000 }).jurisdiction, "TW");
    return statuses;
  });
  assert.equal(calls, 0);
});

test("[i18n] 5 法域與未知 fallback：5 種查證狀態標籤與跨境警示", () => {
  assert.deepEqual(listSupportedDisclaimerJurisdictions(), ["TW", "US", "JP", "EU", "SG"]);
  for (const j of ["TW", "US", "JP", "EU", "SG", "XX", "TW/JP", undefined]) {
    const d = getLegalDisclaimers(j);
    for (const k of ["jurisdiction", "locale", "not_licensed_attorney_disclaimer", "verification_status_labels", "cross_border_tw_formula_blocked_warning", "human_review_required_notice"]) assert.ok(d[k], j + " " + k);
    for (const st of ["CONFIRMED", "NOT VERIFIED", "REQUIRES REVIEW", "REJECTED", "PENDING"]) {
      assert.ok(d.verification_status_labels[st], j + " " + st);
      const l = getVerificationStatusLabel(st, j ?? "XX");
      assert.equal(l.recognized, true);
      assert.equal(l.label, d.verification_status_labels[st]);
    }
    if (j === "TW") { assert.equal(d.fallback, false); assert.ok(d.cross_border_tw_formula_blocked_warning.includes("衝突法則")); }
    else if (["US", "JP", "EU", "SG"].includes(j)) { assert.equal(d.fallback, false); assert.ok(/停用|無効化/.test(d.cross_border_tw_formula_blocked_warning)); }
    else { assert.equal(d.fallback, true); assert.ok(d.cross_border_tw_formula_blocked_warning.includes("停用")); }
  }
  assert.equal(LEGAL_DISCLAIMER_DICTIONARY.JP.locale, "ja-JP");
  assert.equal(getVerificationStatusLabel("whatever", "TW").recognized, false);
  const rt = createAiLawyerReasoningRuntime();
  assert.equal(rt.getLegalDisclaimers("US").jurisdiction, "US");
  assert.equal(rt.getVerificationStatusLabel("PENDING", "SG").recognized, true);
});
