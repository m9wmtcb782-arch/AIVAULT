// 護欄與法律文書測試。
//  [contract] 驗證人工覆核、非律師聲明、引用標記與不利事實不隱藏等程式規則。
//  [pending Bot 02] 引用內容是否為真實、現行有效的法條／判決，須待 Bot 02 資料串接後驗證。
import test from "node:test";
import assert from "node:assert/strict";
import { ENGINES } from "../../modules/ai-lawyer/reasoning/engines/index.mjs";
import {
  enforceDocumentCompliance,
  extractAdverseFacts,
  assertAdverseFactsPreserved,
  NOT_LICENSED_ATTORNEY_DISCLAIMER,
  REQUIRES_VERIFIED_CITATION,
} from "../../modules/ai-lawyer/reasoning/core/guardrails.mjs";
import { checkDocumentCompliance, validateDef } from "../../modules/ai-lawyer/reasoning/core/validator.mjs";
import { syntheticCase, ctx } from "./helpers.mjs";

test("[contract] 引擎 11：草稿強制 requires_human_review: true", async () => {
  const r = await ENGINES["11-legal-documents"].run(syntheticCase(), ctx());
  assert.equal(r.output.document.requires_human_review, true);
  assert.equal(r.requires_human_review, true);
});

test("[contract] 引擎 11：草稿附非持牌律師聲明，且明示為 AI 輔助分析", async () => {
  const d = (await ENGINES["11-legal-documents"].run(syntheticCase(), ctx())).output.document;
  assert.equal(d.not_licensed_attorney_disclaimer, NOT_LICENSED_ATTORNEY_DISCLAIMER);
  assert.match(d.not_licensed_attorney_disclaimer, /AI 輔助/);
  assert.match(d.not_licensed_attorney_disclaimer, /非由持牌律師/);
  assert.match(d.not_licensed_attorney_disclaimer, /不得冒充持牌律師/);
  assert.equal(d.ai_generated, true);
});

test("[pending Bot 02] 引擎 11：無已驗證法源時，引用一律標記 REQUIRES_VERIFIED_CITATION，不捏造法條", async () => {
  const d = (await ENGINES["11-legal-documents"].run(syntheticCase(), ctx())).output.document;
  assert.ok(d.source_citations.length >= 1);
  for (const c of d.source_citations) {
    assert.equal(c.verification_status, REQUIRES_VERIFIED_CITATION);
    assert.equal(c.citation, null);
  }
  assert.deepEqual(checkDocumentCompliance(d), []);
  assert.deepEqual(await validateDef(d, "common.schema.json", "LegalDocumentDraft"), []);
});

test("[contract] 引擎 11：可指定文書類型；不利事項寫入草稿內容", async () => {
  const d = (await ENGINES["11-legal-documents"].run(syntheticCase({ requested_document_type: "民事起訴狀草稿" }), ctx())).output.document;
  assert.equal(d.document_type, "民事起訴狀"); assert.equal(d.template_id, "civil_complaint");
  const adverseSection = d.sections.find((s) => s.heading.includes("不利"));
  assert.ok(adverseSection.content.includes("遲延給付租金"));
  assert.ok(d.adverse_facts.some((a) => a.adverse_id === "adv-f2"));
});

test("[contract] 文書護欄：沒有引用時丟出 CITATION_REQUIRED", () => {
  assert.throws(() => enforceDocumentCompliance({ title: "x", source_citations: [] }), (e) => e.code === "CITATION_REQUIRED");
  assert.throws(() => enforceDocumentCompliance({ title: "x" }), (e) => e.code === "CITATION_REQUIRED");
});

test("[contract] 文書護欄：即使呼叫端聲稱免覆核或為律師意見，仍強制覆核與聲明", () => {
  const d = enforceDocumentCompliance({
    source_citations: [{ source_id: "s", source_type: "statute", verification_status: "NOT VERIFIED" }],
    requires_human_review: false,
    not_licensed_attorney_disclaimer: "本文件為律師意見",
  });
  assert.equal(d.requires_human_review, true);
  assert.equal(d.not_licensed_attorney_disclaimer, NOT_LICENSED_ATTORNEY_DISCLAIMER);
  assert.equal(d.source_citations[0].verification_status, REQUIRES_VERIFIED_CITATION);
});

test("[contract] 文書護欄：附 sha256 與來源網址的本地已驗證來源可保留 VERIFIED_LOCAL_DATASET", () => {
  const d = enforceDocumentCompliance({
    source_citations: [{ source_id: "s", source_type: "statute", verification_status: "VERIFIED_LOCAL_DATASET", sha256: "abc", source_url: "https://example.invalid/x" }],
  });
  assert.equal(d.source_citations[0].verification_status, "VERIFIED_LOCAL_DATASET");
});

test("[contract] 合規檢查可偵測缺少覆核標記或聲明的文書", () => {
  const errs = checkDocumentCompliance({ source_citations: [], requires_human_review: false });
  assert.ok(errs.length >= 3);
});

test("[contract] 不利事實抽取：不利事實、爭執事實、對方證據、缺少證據、無證據主張都會列出", () => {
  const ids = extractAdverseFacts(syntheticCase()).map((a) => a.adverse_id);
  for (const id of ["adv-f2", "adv-disputed-f2", "adv-e2", "adv-missing-e3", "adv-gap-c2", "adv-gap-sources"]) assert.ok(ids.includes(id), id);
});

test("[contract] 不利事實不得被抑制：assertAdverseFactsPreserved 會抓出遺漏", () => {
  const expected = extractAdverseFacts(syntheticCase());
  assert.equal(assertAdverseFactsPreserved(expected, expected), true);
  assert.throws(() => assertAdverseFactsPreserved(expected, expected.slice(1)), (e) => e.code === "ADVERSE_FACT_SUPPRESSED");
});

test("[contract] 正方攻防（06）不輸出勝訴率，並承認弱點", async () => {
  const r = await ENGINES["06-proponent-advocacy"].run(syntheticCase(), ctx());
  assert.equal(r.output.win_probability, null);
  assert.ok(r.output.weaknesses_acknowledged.includes("adv-f2"));
});

test("[contract] 沒有任何事實與證據時，仍揭露資訊與證據缺口，而非給出有利結論", async () => {
  const r = await ENGINES["06-proponent-advocacy"].run({ case_summary: "【合成】僅有摘要" }, ctx());
  const ids = r.adverse_facts.map((a) => a.adverse_id);
  assert.ok(ids.includes("adv-gap-facts"));
  assert.ok(ids.includes("adv-gap-evidence"));
});
