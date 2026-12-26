/**
 * AIVAULT AI Lawyer — Bot 04 Wave 2 unit tests (Node built-in test runner).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const FRONTEND = join(HERE, "..");
const ROOT = join(FRONTEND, "..", "..", "..");

const drawer = await import("../ui/citation-drawer.js");
const adv = await import("../ui/adversarial-viewer.js");
const wb = await import("../ui/case-workbench.js");
const media = await import("../utils/media-permission.js");
const docs = await import("../document/document-ocr-controller.js");

const CIT = {
  record_id: "rec-1", source_id: "TW-B0000001", jurisdiction: "TW", document_type: "statute", title: "民法",
  citation: "第 184 條", source_url: "https://law.moj.gov.tw/", published_at: null, retrieved_at: "2026-12-19T10:00:00Z",
  effective_from: "2021-01-20", effective_to: "2026-01-01", version_label: "2021-01-20", license_status: "OPEN_LICENSE",
  verification_status: "CONFIRMED", content_sha256: "a".repeat(64), ingestion_status: "INGESTED",
  verified_at: "2026-12-19T11:00:00Z", verified_by: "fixture", created_at: "2026-12-19T10:00:00Z", updated_at: "2026-12-19T11:00:00Z",
};

// ---------------- citation drawer
test("half-open effective interval [from, to) formatting and validity", () => {
  assert.equal(drawer.formatEffectiveInterval(CIT, "2025-12-31").text, "[2021-01-20, 2026-01-01)");
  assert.equal(drawer.formatEffectiveInterval(CIT, "2025-12-31").validity, "IN_FORCE");
  assert.equal(drawer.formatEffectiveInterval(CIT, "2026-01-01").validity, "EXPIRED", "end date excluded");
  assert.equal(drawer.formatEffectiveInterval(CIT, "2020-01-01").validity, "NOT_YET_EFFECTIVE");
  assert.equal(drawer.formatEffectiveInterval({ effective_from: null, effective_to: null }).text, "[UNKNOWN, UNKNOWN)");
  assert.equal(drawer.formatEffectiveInterval({ effective_from: "2021-01-20", effective_to: null }, "2026-06-01").validity, "IN_FORCE");
});

test("drawer body shows all 20 fields, version, sha copy, safe link, status badge", () => {
  const d = new drawer.CitationDrawer({ doc: null });
  const html = d.renderBody(CIT, "2025-06-01");
  const c = await_fields();
  for (const f of c) assert.ok(html.includes(`data-field="${f}"`), f);
  assert.match(html, /\[2021-01-20, 2026-01-01\)/);
  assert.match(html, /版本|version_label/);
  assert.match(html, /data-copy-sha/);
  assert.match(html, /rel="noopener noreferrer"/);
  assert.match(html, /data-status="CONFIRMED"/);
});
function await_fields() {
  return ["record_id", "source_id", "jurisdiction", "document_type", "title", "citation", "source_url", "published_at", "retrieved_at", "effective_from", "effective_to", "version_label", "license_status", "verification_status", "content_sha256", "ingestion_status", "verified_at", "verified_by", "created_at", "updated_at"];
}

test("drawer applies Bot 01 downgrade: CONFIRMED without verified_by shows REQUIRES REVIEW", () => {
  const html = new drawer.CitationDrawer({ doc: null }).renderBody({ ...CIT, verified_by: null });
  assert.match(html, /data-status="REQUIRES REVIEW"/);
  assert.doesNotMatch(html, /ail-drawer-status">查證狀態：<span class="ail-vbadge" data-status="CONFIRMED"/);
});

test("unsafe source_url is not linked; chip escapes labels", () => {
  assert.equal(drawer.safeExternalUrl("javascript:alert(1)"), null);
  assert.equal(drawer.safeExternalUrl("http://example.com"), null);
  const html = drawer.citationChipHtml({ title: "<img src=x onerror=1>", verification_status: "PENDING" }, 3);
  assert.ok(!html.includes("<img"));
  assert.match(html, /data-cite-index="3"/);
});

// ---------------- adversarial viewer
const debate = {
  debate_id: "d1", execution_status: "STRUCTURAL_OFFLINE",
  rounds: adv.DEBATE_ROUNDS.map((r) => ({ round: r.round, name: r.name, input: { i: r.round }, output: { o: r.round }, data_citations: [CIT], revision_reason: "reason " + r.round, adverse_facts: r.round >= 2 ? [{ adverse_id: "a" + r.round, kind: "unfavorable_fact", description: "不利 " + r.round }] : [] })),
  adverse_facts: [],
};

test("6 rounds use Bot 03 names and order", () => {
  assert.deepEqual(adv.DEBATE_ROUNDS.map((r) => r.name), ["正方主張", "反方攻擊", "法院觀點", "證據重新檢查", "策略修正", "最終整合"]);
});

test("debate normalization reads Bot 03 data_citations, Bot 01 citations alias, and envelopes", () => {
  const n = adv.normalizeDebate(debate);
  assert.equal(n.rounds.length, 6);
  assert.equal(n.rounds[0].data_citations.length, 1);
  const alias = { rounds: [{ round: 1, citations: [CIT] }] };
  assert.equal(adv.normalizeDebate(alias).rounds[0].data_citations.length, 1);
  assert.equal(adv.normalizeDebate({ ok: true, data: { debate } }).present, true);
  assert.equal(adv.normalizeDebate({ data: debate }).rounds[5].revision_reason, "reason 6");
  const empty = adv.normalizeDebate(null);
  assert.equal(empty.present, false);
  assert.equal(empty.rounds.length, 6);
});

test("adverse facts are rendered in always-visible blocks outside the collapsible content logic, plus summary", () => {
  const html = adv.renderAdversarialHtml(debate);
  assert.equal((html.match(/<details class="ail-round"/g) || []).length, 6);
  assert.equal((html.match(/data-adverse-block/g) || []).length, 7, "6 rounds + summary");
  assert.match(html, /data-adverse-summary/);
  assert.match(html, /不利 6/);
  for (const f of ["input", "output", "data_citations", "revision_reason"]) assert.ok(html.includes(`data-field="${f}"`), f);
  // adverse block appears before the round grid inside each details
  const first = html.indexOf('<details class="ail-round" data-round="2"');
  const seg = html.slice(first, html.indexOf("</details>", first));
  assert.ok(seg.indexOf("data-adverse-block") < seg.indexOf("ail-round-grid"));
});

test("empty state and structural fixture are labelled honestly", () => {
  assert.match(adv.renderAdversarialHtml(null), /data-empty-state/);
  const fx = adv.structuralDebateFixture();
  assert.equal(fx.execution_status, "STRUCTURAL_OFFLINE");
  assert.equal(fx.ai_reasoning_performed, false);
  assert.match(adv.renderAdversarialHtml(fx, { fixture: true }), /結構範例，非真實法律推理/);
});

// ---------------- workbench
test("5 document types and structural templates", () => {
  assert.deepEqual(wb.DOCUMENT_TYPES.map((t) => t.label), ["起訴狀", "答辯狀", "存證信函", "律師函", "和解書"]);
  for (const t of wb.DOCUMENT_TYPES) {
    const d = wb.buildStructuralDocument(t.id, {});
    assert.equal(d.document_type, t.label);
    assert.ok(d.sections.length >= 5);
    assert.ok(d.sections.some((s) => s.heading.includes("不利事項")));
  }
});

test("timeline sorts chronologically with undated last", () => {
  const ev = [{ id: 1, date: "2026-03-01" }, { id: 2, date: "" }, { id: 3, date: "2025-01-01" }];
  assert.deepEqual(wb.sortTimeline(ev, "asc").map((e) => e.id), [3, 1, 2]);
  assert.equal(wb.sortTimeline(ev, "desc")[0].id, 2);
  assert.equal(wb.makeTimelineEvent({ date: "bad", title: "x" }).date, "");
});

test("evidence ledger rows carry 3-tier status and controls", () => {
  const mk = (id, tier, status = "done") => ({ id, status, evidenceTier: tier, kind: "pdf", meta: { name: id + ".pdf", sha256: "b".repeat(64) }, pages: [{ pageNumber: 1 }] });
  const rows = wb.evidenceLedgerRows([mk("a", "DISPLAY_IMAGE", "processing"), mk("b", "OCR_RESULT"), mk("c", "CONFIRMED_EVIDENCE")]);
  assert.deepEqual(rows.map((r) => r.tierLabel), ["展示影像", "OCR 辨識結果", "已確認證據"]);
  assert.deepEqual(rows.map((r) => r.canConfirm), [false, true, false]);
  assert.deepEqual(rows.map((r) => r.canUndo), [false, false, true]);
});

test("txt and md exports always contain disclaimer, model state notice and citation summary", () => {
  const doc = wb.buildStructuralDocument("answer", { citations: [CIT, { ...CIT, record_id: "r2", verification_status: "PENDING" }] });
  for (const format of ["txt", "md"]) {
    const out = wb.exportText(doc, { executionState: "STRUCTURAL_OFFLINE", citations: [CIT, { ...CIT, record_id: "r2", verification_status: "PENDING" }], format });
    assert.equal(out.split("非持牌律師").length - 1 >= 2, true, format + " header+footer");
    assert.match(out, /需.*人工覆核|人工覆核/);
    assert.match(out, /模型執行狀態：STRUCTURAL_OFFLINE/);
    assert.match(out, /離線結構流程不等於真實 AI 推理/);
    assert.match(out, /引用查證狀態摘要：共 2 筆；CONFIRMED 1、NOT VERIFIED 0、REQUIRES REVIEW 0、REJECTED 0、PENDING 1/);
  }
  const p = wb.printHtml(doc, { executionState: "RULE_ONLY", citations: [] });
  assert.match(p, /非持牌律師/);
  assert.match(p, /模型執行狀態：RULE_ONLY/);
  assert.match(p, /引用查證狀態摘要：共 0 筆/);
});

test("backend document extraction accepts LegalDocumentDraft shape", () => {
  const d = wb.extractBackendDocument({ execution_status: "RULE_ONLY", data: { document: { document_type: "答辯狀", title: "t", sections: [{ heading: "h", content: "c" }] } } });
  assert.equal(d.source, "backend");
  assert.equal(d.execution_status, "RULE_ONLY");
  assert.equal(wb.extractBackendDocument({ data: {} }), null);
});

// ---------------- media permissions
test("media permission errors map to actionable Traditional Chinese fallbacks", () => {
  for (const k of ["NotAllowedError", "NotFoundError", "NotReadableError", "OverconstrainedError"]) {
    assert.equal(media.classifyMediaError({ name: k }), k);
    assert.match(media.describeMediaError("mic", { name: k }).message, /文字輸入/);
    assert.match(media.describeMediaError("camera", { name: k }).message, /上傳/);
  }
  assert.equal(media.classifyMediaError("not-allowed"), "NotAllowedError");
  assert.equal(media.classifyMediaError("audio-capture"), "NotFoundError");
  assert.equal(media.classifyMediaError(null, { secureContext: false }), "SecurityError");
  assert.equal(media.classifyMediaError(null, { supported: false }), "UnsupportedError");
  assert.match(media.describeMediaError("camera", null, { secureContext: false }).message, /HTTPS/);
});

// ---------------- 3-tier hardening
test("confirmation requires reviewed=true and unconfirmed docs never enter evidence package", async () => {
  const sent = [];
  const ctl = new docs.DocumentOcrController({ api: { submitEvidence: async (p) => { sent.push(p); return {}; } }, isConsentGranted: () => true });
  const mk = (id, tier) => ({ id, kind: "image", status: "done", evidenceTier: tier, meta: { name: id + ".png", size: 1, type: "image/png" }, pages: [{ pageNumber: 1, text: "t", source: "image-ocr" }] });
  ctl.documents.push(mk("img", "DISPLAY_IMAGE"), mk("ocr", "OCR_RESULT"));
  assert.throws(() => ctl.confirmEvidence("ocr"), /逐頁核對/);
  assert.throws(() => ctl.confirmEvidence("ocr", { reviewed: false }), /逐頁核對/);
  assert.throws(() => ctl.confirmEvidence("img", { reviewed: true }), /不允許/);
  await assert.rejects(() => ctl.submitEvidence(), /已確認證據/);
  ctl.confirmEvidence("ocr", { reviewed: true });
  await ctl.submitEvidence();
  assert.deepEqual(sent[0].documents.map((d) => d.document_id), ["ocr"]);
  ctl.unconfirmEvidence("ocr");
  await assert.rejects(() => ctl.submitEvidence(), /已確認證據/);
  assert.equal(sent.length, 1);
});

test("page includes Wave 2 sections and print stylesheet", () => {
  const html = readFileSync(join(ROOT, "ai-lawyer.html"), "utf8");
  for (const id of ["ailAdversarialView", "ailTimeline", "ailEvidenceLedger", "ailDocPreview", "ailPrintArea", "ailMicNotice", "ailCameraNotice", "ailExportTxt", "ailExportMd", "ailExportPrint"]) assert.ok(html.includes(`id="${id}"`), id);
  assert.match(html, /accept="image\/\*,\.pdf"|accept="image\/\*" capture="environment"/);
  const css = readFileSync(join(FRONTEND, "styles", "ai-lawyer.css"), "utf8");
  assert.match(css, /@media print/);
});
