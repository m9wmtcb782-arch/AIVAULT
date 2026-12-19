/** AIVAULT AI Lawyer — Bot 04 Wave 5 unit tests. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as W from "../contracts/wave5-contracts.js";
import * as CW from "../ui/case-workbench.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..", "..", "..");
const HTML = readFileSync(join(ROOT, "ai-lawyer.html"), "utf8");
const SHA = (s) => createHash("sha256").update(s, "utf8").digest("hex");
const CITES = [
  { source_id: "TW-1", citation: "民法第 184 條", verification_status: "VERIFIED_LOCAL_DATASET" },
  { citation_id: "c-2", title: "某判決", verification_status: "NOT VERIFIED", origin_type: "DOCUMENT_RECORD" },
];

test("all 5 document types export md/txt/print with citation appendix and placeholder checklist", () => {
  for (const type of CW.DOCUMENT_TYPES) {
    const doc = CW.buildStructuralDocument(type.id, {});
    const md = CW.exportText(doc, { executionState: "STRUCTURAL_OFFLINE", citations: CITES, format: "md" });
    const txt = CW.exportText(doc, { executionState: "STRUCTURAL_OFFLINE", citations: CITES, format: "txt" });
    const html = CW.printHtml(doc, { executionState: "STRUCTURAL_OFFLINE", citations: CITES });
    for (const out of [md, txt]) {
      assert.ok(out.includes("引用查證附錄"), type.id);
      assert.ok(out.includes("citation_id | 引用 | origin_type | verification_status | 標示"));
      assert.ok(out.includes("TW-1 | 民法第 184 條 | AI_INFERENCE | CONFIRMED"));
      assert.ok(out.includes("未查證／待查證（NOT VERIFIED）"));
      assert.ok(out.includes("待補填欄位清單"));
      assert.ok(out.includes("[待補填] ph-1"));
      assert.ok(out.includes("非持牌律師"));
      assert.ok(out.includes("模型執行狀態：STRUCTURAL_OFFLINE"));
      assert.ok(!out.includes("［待填］"));
    }
    assert.ok(html.includes("引用查證附錄") && html.includes("待補填欄位清單") && html.includes("非持牌律師") && html.includes("模型執行狀態"));
    assert.ok(html.includes('data-citation-id="c-2"'));
  }
});

test("placeholder checklist deduplicates repeated placeholders", () => {
  const cl = W.missingPlaceholderChecklist([{ heading: "A", content: "x：[待補填]\nx：[待補填]\ny：［待填］" }]);
  assert.equal(cl.length, 2);
  assert.equal(cl[0].occurrences, 2);
});

test("Bot 03 Wave 12 disclaimers are verbatim for TW/US/JP/EU/SG with fallback", () => {
  assert.deepEqual(W.DISCLAIMER_JURISDICTIONS, ["TW", "US", "JP", "EU", "SG"]);
  assert.equal(W.getLegalDisclaimers("TW").not_licensed_attorney_disclaimer, "本內容為 AI 輔助之法律分析草稿，並非由持牌律師提供之法律意見，亦不構成律師與當事人關係；不得冒充持牌律師。使用或提交前必須經合格專業人員人工覆核。");
  assert.ok(W.getLegalDisclaimers("us").not_licensed_attorney_disclaimer.startsWith("This is an AI-assisted legal analysis draft. It is not legal advice from a licensed attorney"));
  assert.ok(W.getLegalDisclaimers("JP").not_licensed_attorney_disclaimer.startsWith("本内容はAIによる法的分析の下書き"));
  assert.ok(W.getLegalDisclaimers("EU").not_licensed_attorney_disclaimer.includes("Laws differ between EU Member States"));
  assert.ok(W.getLegalDisclaimers("SG").not_licensed_attorney_disclaimer.includes("advocate and solicitor admitted in Singapore"));
  assert.equal(W.getLegalDisclaimers("XX").fallback, true);
  assert.equal(W.getVerificationStatusLabel("NOT VERIFIED", "JP").label, "未検証（未查證）");
  assert.equal(W.getVerificationStatusLabel("REQUIRES_REVIEW", "US").label, "Requires review（需覆核）");
  const doc = CW.buildStructuralDocument("answer", {});
  const jp = CW.exportText(doc, { executionState: "RULE_ONLY", citations: [], format: "md", jurisdiction: "JP" });
  assert.ok(jp.includes("法域：JP（日本）") && jp.includes("弁護士による法律意見ではなく"));
});

test("UI has header, document and hearing disclaimer mounts plus jurisdiction badge", () => {
  for (const id of ["ailHeaderJurisdictionBadge", "ailHeaderJurisdictionDisclaimer", "ailDocJurisdictionDisclaimer", "ailDrillJurisdictionDisclaimer"]) assert.ok(HTML.includes('id="' + id + '"'), id);
  const ctrl = readFileSync(join(HERE, "..", "ui", "wave5-controller.js"), "utf8");
  assert.ok(ctrl.includes('jurSel.addEventListener("change"'));
  assert.ok(ctrl.includes("data-drill-non-tw-warning"));
});

test("case privacy archive embeds provenance-manifest-v1, hashes and local-only notice", async () => {
  const a = await W.buildCasePrivacyArchive({ jurisdiction: "TW", facts: [{ statement: "x" }], timeline: [{ title: "t" }], citations: CITES, adversarial_rounds: [{ round: 1 }] }, { exportedAt: "2026-12-19T12:00:00Z" });
  for (const k of ["case_metadata", "intake", "facts", "timeline", "evidence_records", "citations", "adversarial_rounds", "provenance_manifest", "manifest_sha256", "exported_at"]) assert.ok(k in a, k);
  assert.equal(a.provenance_manifest.manifest_version, "provenance-manifest-v1");
  assert.equal(a.manifest_sha256, a.provenance_manifest.manifest_sha256);
  const { manifest_sha256, ...m } = a.provenance_manifest;
  assert.equal(manifest_sha256, SHA(JSON.stringify(sortKeys(m))));
  assert.equal(a.online_database_writes, 0);
  assert.equal(a.storage_scope, "local_client_side_only");
  assert.ok(a.local_archive_notice.includes("沒有寫入任何線上資料庫"));
});

function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]));
  return v;
}

test("2-step purge unlocks only with checkbox and exact phrase, and removes only case keys", () => {
  assert.equal(W.purgeStep2Unlocked({ checked: false, phrase: W.PURGE_CONFIRM_PHRASE }), false);
  assert.equal(W.purgeStep2Unlocked({ checked: true, phrase: "清除" }), false);
  assert.equal(W.purgeStep2Unlocked({ checked: true, phrase: " 清除本案本機暫存 " }), true);
  const mk = () => { const m = new Map([["aivault.ai-lawyer.timeline.v1", "[]"], ["aivault.ai-lawyer.wave3.facts.v1", "[]"], ["aivault.aiLawyer.consent", "1"], ["other", "1"]]); return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), removeItem: (k) => m.delete(k) }; };
  const s1 = mk(), s2 = mk();
  const removed = W.purgeCaseLocalData([s1, s2]);
  assert.equal(removed.length, 4);
  assert.ok(s1.m.has("aivault.aiLawyer.consent") && s1.m.has("other"));
  assert.ok(!s1.m.has("aivault.ai-lawyer.timeline.v1"));
  for (const id of ["ailPrivacyExport", "ailPurgeStart", "ailPurgePanel", "ailPurgeCheck", "ailPurgePhrase", "ailPurgeFinal", "ailPurgeAudit"]) assert.ok(HTML.includes('id="' + id + '"'), id);
  assert.ok(/id="ailPurgeFinal"[^>]*disabled/.test(HTML));
});

test("Wave 5 modules add no secrets and no network calls", () => {
  const src = readFileSync(join(HERE, "..", "contracts", "wave5-contracts.js"), "utf8") + readFileSync(join(HERE, "..", "ui", "wave5-controller.js"), "utf8");
  assert.ok(!/(api[_-]?key|secret|password|token)\s*[:=]\s*["'][A-Za-z0-9_\-]{12,}/i.test(src));
  assert.ok(!/\bfetch\s*\(/.test(src));
});

test("archive carries Bot 02 Wave 9 case-export-v1 fields", async () => {
  const a = await W.buildCasePrivacyArchive({ case_id: "case-abc", facts: [{ statement: "x" }], evidence: [{ id: "e1", evidence_tier: "OCR_RESULT" }, { id: "e2", evidence_tier: "CONFIRMED_EVIDENCE" }], citations: CITES, adversarial_rounds: [{ round: 1 }] });
  assert.equal(a.export_version, "case-export-v1");
  assert.equal(a.scope, "(user_id, case_id)");
  assert.equal(a.case_id, "case-abc");
  assert.equal(a.case.id, "case-abc");
  assert.equal(a.evidence[0].unconfirmed_ocr, true);
  assert.equal(a.evidence[1].unconfirmed_ocr, false);
  assert.equal(a.debate_rounds.length, 1);
  assert.equal(a.citation_audits.length, CITES.length);
  assert.deepEqual(Object.keys(a.counts).sort(), ["citation_audits", "debate_rounds", "evidence", "facts", "reasoning_audit_snapshots", "timeline"]);
  assert.equal(a.counts.evidence, 2);
  assert.equal(a.provenance_manifest_valid, true);
  const b = await W.buildCasePrivacyArchive({});
  assert.equal(b.case_id, W.LOCAL_CASE_ID);
});

test("purge step 2 also accepts the case id (Bot 02 confirm_case_id semantics)", () => {
  assert.equal(W.purgeStep2Unlocked({ checked: true, phrase: "case-abc", caseId: "case-abc" }), true);
  assert.equal(W.purgeStep2Unlocked({ checked: false, phrase: "case-abc", caseId: "case-abc" }), false);
  assert.equal(W.purgeStep2Unlocked({ checked: true, phrase: "case-abd", caseId: "case-abc" }), false);
  assert.equal(W.purgeStep2Unlocked({ checked: true, phrase: W.LOCAL_CASE_ID }), true);
  assert.equal(W.purgeStep2Unlocked({ checked: true, phrase: "" }), false);
});

test("mediation fee default follows Bot 03 Wave 14 § 77-20 calibration", async () => {
  const F = await import("../contracts/wave4-contracts.js");
  assert.equal(F.DEFAULT_FEE_SCHEDULE, "statute_77_20");
  assert.equal(F.calculateCourtFee("mediation_property", 50000).fee, 0);
  assert.equal(F.REFERENCE_ONLY_NOTICE, "實際金額以司法院最新公告及法院裁定為準");
  const html = readFileSync(join(ROOT, "ai-lawyer.html"), "utf8");
  assert.ok(html.indexOf('value="statute_77_20"') < html.indexOf('value="bot03_wave10_reference"'));
});
