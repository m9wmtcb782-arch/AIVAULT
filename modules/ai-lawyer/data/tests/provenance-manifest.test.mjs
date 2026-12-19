// AIVAULT AI LAWYER — Bot 02 Wave 6：統一來源追溯清單測試（資料皆為合成測試 fixture）
import test from "node:test";
import assert from "node:assert/strict";
import { buildProvenanceManifest, verifyProvenanceManifest, computeManifestSha256 } from "../provenance/provenance-manifest.mjs";
import { computeSnapshotSha256 } from "../case-memory/case-memory-store.mjs";

const SHA_A = "a".repeat(64);
const l1 = (i, status = "NOT VERIFIED") => ({ record_id: "r" + i, source_id: "TW_MOJ_LAW_OPENAPI_CH_LAW:B0000001", jurisdiction: "TW", document_type: "statute", title: "民法", citation: "B0000001", source_url: "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=B0000001", version_label: "v" + i, effective_from: "2020-01-01", effective_to: null, verification_status: status, content_sha256: SHA_A, license_status: "OPEN_LICENSE" });
const l2 = (i, extra = {}) => ({ record_id: "n" + i, source_id: "LIVE_PUBLIC:example.gov.tw", document_type: "news", title: "測試新聞 " + i, source_url: "https://example.gov.tw/news/" + i, published_at: "2026-01-0" + i, retrieved_at: "2026-12-19T12:00:00Z", verification_status: "NOT VERIFIED", content_sha256: SHA_A, license_status: "LICENSE_REVIEW_REQUIRED", full_text_allowed: false, ...extra });
function snap(extra = {}) {
  const s = { snapshot_version: "reasoning-audit-snapshot-v1", case_id: "c1", jurisdiction: "TW", ok: true, ...extra };
  s.snapshot_sha256 = computeSnapshotSha256(s);
  return s;
}
const input = () => ({
  case_id: "c1", user_id: "u1", generated_at: "2026-12-19T12:00:00Z",
  layer1_records: [l1(2), l1(1, "PENDING")],
  layer2_records: [l2(2), l2(1, { verification_status: "REQUIRES REVIEW" })],
  layer3_evidence: [
    { id: "e1", case_id: "c1", evidence_tier: "OCR_RESULT", file_name: "a.png" },
    { id: "e2", case_id: "c1", evidence_tier: "CONFIRMED_EVIDENCE", confirmed_by_user: "u1", confirmed_at: "2026-12-19T12:00:00Z" },
  ],
  layer3_audit_snapshots: [snap()],
});

test("產生清單：版本、三層彙整、確定性雜湊、統計", () => {
  const m = buildProvenanceManifest(input());
  assert.equal(m.manifest_version, "provenance-manifest-v1");
  assert.match(m.manifest_sha256, /^[0-9a-f]{64}$/);
  assert.equal(m.manifest_sha256, computeManifestSha256(m));
  const shuffled = input();
  shuffled.layer1_records.reverse();
  shuffled.layer2_records.reverse();
  assert.equal(buildProvenanceManifest(shuffled).manifest_sha256, m.manifest_sha256, "輸入順序不影響雜湊");
  assert.deepEqual(m.summary.by_layer, { layer1_fixed_legal_knowledge: 2, layer2_live_research: 2, layer3_evidence: 2, layer3_audit_snapshots: 1 });
  assert.equal(m.summary.by_verification_status.PENDING, 1);
  assert.equal(m.summary.by_verification_status["REQUIRES REVIEW"], 1);
  assert.equal(m.summary.by_verification_status["NOT VERIFIED"], 2);
  assert.equal(m.summary.unconfirmed_ocr_count, 1);
  const e1 = m.layers.layer1_fixed_legal_knowledge[0];
  assert.equal(e1.effective_interval, "[2020-01-01, 開放)");
  for (const k of ["record_id", "source_id", "jurisdiction", "document_type", "title", "citation", "source_url", "version_label", "effective_from", "effective_to", "verification_status", "content_sha256", "license_status"]) assert.ok(k in e1, k);
  const ocr = m.layers.layer3_case_memory.evidence.find((e) => e.evidence_id === "e1");
  assert.equal(ocr.unconfirmed_ocr, true);
  assert.match(ocr.tier_note, /尚未經使用者確認/);
  assert.equal(m.layers.layer3_case_memory.audit_snapshots[0].snapshot_hash_valid, true);
  const v = verifyProvenanceManifest(m);
  assert.equal(v.valid, true, JSON.stringify(v.errors));
  assert.equal(v.computed_sha256, m.manifest_sha256);
});

test("Layer 2：CONFIRMED、full_text_allowed 非 false、含全文 → 產生時拒絕", () => {
  assert.throws(() => buildProvenanceManifest({ layer2_records: [l2(1, { verification_status: "CONFIRMED" })] }), (e) => e.code === "LAYER2_CONFIRMED_NOT_ALLOWED");
  assert.throws(() => buildProvenanceManifest({ layer2_records: [l2(1, { full_text_allowed: true })] }), (e) => e.code === "LAYER2_FULL_TEXT_FLAG_REQUIRED");
  assert.throws(() => buildProvenanceManifest({ layer2_records: [l2(1, { full_text_allowed: undefined })] }), (e) => e.code === "LAYER2_FULL_TEXT_FLAG_REQUIRED");
  assert.throws(() => buildProvenanceManifest({ layer2_records: [l2(1, { full_text: "全文" })] }), (e) => e.code === "PUBLIC_FULL_TEXT_NOT_ALLOWED");
});

test("驗證：竄改內容、缺少雜湊、無效狀態、Layer 2 上限", () => {
  const m = buildProvenanceManifest(input());
  const t1 = structuredClone(m);
  t1.layers.layer1_fixed_legal_knowledge[0].title = "被竄改";
  let v = verifyProvenanceManifest(t1);
  assert.equal(v.valid, false);
  assert.ok(v.errors.some((e) => e.code === "MANIFEST_SHA256_MISMATCH_TAMPERED"));

  const t2 = structuredClone(m);
  delete t2.manifest_sha256;
  v = verifyProvenanceManifest(t2);
  assert.ok(v.errors.some((e) => e.code === "MISSING_MANIFEST_SHA256"));

  const t3 = structuredClone(m);
  t3.layers.layer1_fixed_legal_knowledge[0].verification_status = "VERIFIED";
  t3.manifest_sha256 = computeManifestSha256(t3);
  v = verifyProvenanceManifest(t3);
  assert.equal(v.valid, false);
  assert.ok(v.errors.some((e) => e.code === "INVALID_VERIFICATION_STATUS"));

  const t4 = structuredClone(m);
  t4.layers.layer2_live_research[0].verification_status = "CONFIRMED";
  t4.manifest_sha256 = computeManifestSha256(t4);
  v = verifyProvenanceManifest(t4);
  assert.ok(v.errors.some((e) => e.code === "LAYER2_CONFIRMED_NOT_ALLOWED"));

  const t5 = structuredClone(m);
  t5.layers.layer2_live_research[0].full_text_allowed = true;
  t5.manifest_sha256 = computeManifestSha256(t5);
  assert.ok(verifyProvenanceManifest(t5).errors.some((e) => e.code === "LAYER2_FULL_TEXT_FLAG_REQUIRED"));

  const t6 = structuredClone(m);
  delete t6.layers.layer1_fixed_legal_knowledge[0].source_url;
  t6.manifest_sha256 = computeManifestSha256(t6);
  assert.ok(verifyProvenanceManifest(t6).errors.some((e) => e.code === "MISSING_REQUIRED_FIELD"));
});

test("驗證：Layer 3 快照雜湊竄改、OCR 未標記、已確認證據缺少使用者確認", () => {
  const m = buildProvenanceManifest(input());
  const t1 = structuredClone(m);
  t1.layers.layer3_case_memory.audit_snapshots[0].computed_snapshot_sha256 = "b".repeat(64);
  t1.manifest_sha256 = computeManifestSha256(t1);
  assert.ok(verifyProvenanceManifest(t1).errors.some((e) => e.code === "SNAPSHOT_SHA256_MISMATCH_TAMPERED"));

  const bad = { ...snap(), ok: false };
  const m2 = buildProvenanceManifest({ ...input(), layer3_audit_snapshots: [bad] });
  assert.equal(m2.layers.layer3_case_memory.audit_snapshots[0].snapshot_hash_valid, false);
  assert.ok(verifyProvenanceManifest(m2).errors.some((e) => e.code === "SNAPSHOT_SHA256_MISMATCH_TAMPERED"));

  const t3 = structuredClone(m);
  t3.layers.layer3_case_memory.evidence.find((e) => e.evidence_tier === "OCR_RESULT").unconfirmed_ocr = false;
  t3.manifest_sha256 = computeManifestSha256(t3);
  assert.ok(verifyProvenanceManifest(t3).errors.some((e) => e.code === "UNCONFIRMED_OCR_NOT_FLAGGED"));

  const t4 = structuredClone(m);
  t4.layers.layer3_case_memory.evidence.find((e) => e.evidence_tier === "CONFIRMED_EVIDENCE").confirmed_by_user = null;
  t4.manifest_sha256 = computeManifestSha256(t4);
  assert.ok(verifyProvenanceManifest(t4).errors.some((e) => e.code === "CONFIRMED_EVIDENCE_WITHOUT_USER_CONFIRMATION"));

  assert.equal(verifyProvenanceManifest(null).valid, false);
});
