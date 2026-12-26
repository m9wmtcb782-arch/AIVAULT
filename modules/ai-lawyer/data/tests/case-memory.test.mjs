import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createInMemoryCaseMemoryStore, createLocalPgCaseMemoryStore, assertLocalPgTarget } from "../case-memory/case-memory-store.mjs";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

test("記憶體：case_id + user_id 雙重隔離", async () => {
  const s = createInMemoryCaseMemoryStore();
  const ca = await s.createCase(A, { title: "A 案件" });
  const ca2 = await s.createCase(A, { title: "A 第二案件" });
  await s.addFact(A, ca.id, { fact_text: "測試事實" });
  await assert.rejects(s.listFacts(B, ca.id), /CASE_NOT_FOUND_OR_FORBIDDEN/);
  await assert.rejects(s.addFact(B, ca.id, { fact_text: "x" }), /CASE_NOT_FOUND_OR_FORBIDDEN/);
  await assert.rejects(s.listDebateRounds(B, ca.id), /CASE_NOT_FOUND_OR_FORBIDDEN/);
  assert.equal((await s.listCases(B)).length, 0);
  assert.equal((await s.listFacts(A, ca2.id)).length, 0, "同一使用者不同案件不混用");
  assert.equal((await s.listFacts(A, ca.id))[0].owner_id, A);
});

test("記憶體：OCR_RESULT → CONFIRMED_EVIDENCE 需使用者確認", async () => {
  const s = createInMemoryCaseMemoryStore();
  const c = await s.createCase(A, { title: "A" });
  await assert.rejects(s.addEvidence(A, c.id, { evidence_tier: "CONFIRMED_EVIDENCE" }), /EVIDENCE_CONFIRM_REQUIRES_OCR_RESULT/);
  const e = await s.addEvidence(A, c.id, { evidence_tier: "DISPLAY_IMAGE" });
  await assert.rejects(s.transitionEvidence(A, c.id, e.id, "CONFIRMED_EVIDENCE", { confirmed_by_user: A, confirmed_at: new Date().toISOString() }), /EVIDENCE_CONFIRM_REQUIRES_OCR_RESULT/);
  await s.transitionEvidence(A, c.id, e.id, "OCR_RESULT");
  await assert.rejects(s.transitionEvidence(A, c.id, e.id, "CONFIRMED_EVIDENCE", {}), /REQUIRES_USER_CONFIRMATION/);
  await assert.rejects(s.transitionEvidence(A, c.id, e.id, "CONFIRMED_EVIDENCE", { confirmed_by_user: B, confirmed_at: new Date().toISOString() }), /REQUIRES_USER_CONFIRMATION/);
  const ok = await s.transitionEvidence(A, c.id, e.id, "CONFIRMED_EVIDENCE", { confirmed_by_user: A, confirmed_at: new Date().toISOString() });
  assert.equal(ok.evidence_tier, "CONFIRMED_EVIDENCE");
  const back = await s.transitionEvidence(A, c.id, e.id, "OCR_RESULT");
  assert.equal(back.confirmed_at, null);
  await assert.rejects(s.transitionEvidence(B, c.id, e.id, "OCR_RESULT"), /FORBIDDEN/);
});

test("記憶體：六輪攻防 1–6 與第 5 輪修正原因；引用稽核只用 5 種狀態", async () => {
  const s = createInMemoryCaseMemoryStore();
  const c = await s.createCase(A, { title: "A" });
  const debate_id = randomUUID();
  await assert.rejects(s.addDebateRound(A, c.id, { debate_id, round: 7 }), /ROUND_OUT_OF_RANGE/);
  await assert.rejects(s.addDebateRound(A, c.id, { debate_id, round: 5 }), /ROUND5_REVISION_REASON_REQUIRED/);
  for (let r = 1; r <= 6; r++) await s.addDebateRound(A, c.id, { debate_id, round: r, revision_reason: r === 5 ? "依第 4 輪證據檢查修正" : null });
  const rounds = await s.listDebateRounds(A, c.id);
  assert.deepEqual(rounds.map((x) => x.round), [1, 2, 3, 4, 5, 6]);
  assert.equal(rounds[3].name, "證據重新檢查");
  await assert.rejects(s.addCitationAudit(A, c.id, { citation_text: "x", verification_status: "NOT_VERIFIED" }), /INVALID_VERIFICATION_STATUS/);
  const au = await s.addCitationAudit(A, c.id, { citation_text: "民法第184條", verification_status: "NOT VERIFIED", reason_code: "EFFECTIVE_DATE_UNKNOWN" });
  assert.equal(au.case_id, c.id);
  await assert.rejects(s.listCitationAudits(B, c.id), /FORBIDDEN/);
});

test("本機 PG 防護", () => {
  assert.throws(() => assertLocalPgTarget({ PGHOST: "db.clcddygkaaqqtsbswgdf.supabase.co" }), (e) => e.code === "REFUSED_NON_LOCAL_DB");
  assert.throws(() => assertLocalPgTarget({ PGHOST: "127.0.0.1" }), (e) => e.code === "REFUSED_NON_LOCAL_DB");
  assert.throws(() => assertLocalPgTarget({ PGHOST: "/tmp", DATABASE_URL: "postgresql://x@aws-0.pooler.supabase.com/postgres" }), (e) => e.code === "REFUSED_NON_LOCAL_DB");
});
