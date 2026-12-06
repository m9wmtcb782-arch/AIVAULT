import {
  buildEvidenceMatrix,
  type ClaimRecord,
  type EvidenceRecord,
  type SourceRecord,
} from "../commentary-evidence/commentary-evidence.ts";
import {
  buildCommentaryDraft,
  validateCommentaryDraft,
} from "./commentary-draft.ts";

const sources: SourceRecord[] = [{
  sourceId: "news",
  url: "https://news.example.com/report",
  title: "新聞報導",
  publisher: "Example News",
  retrievedAt: "2026-12-04T01:00:00Z",
  contentHash: "sha256:news",
}, {
  sourceId: "official",
  url: "https://data.gov.tw/dataset/123",
  title: "官方資料",
  publisher: "政府資料開放平台",
  retrievedAt: "2026-12-04T01:01:00Z",
  contentHash: "sha256:official",
}];

const claims: ClaimRecord[] = [{
  claimId: "claim-confirmed",
  text: "經人工核對的資料主張。",
  kind: "FACTUAL",
  sourceId: "news",
  sourceExcerpt: "報導原文摘錄",
}, {
  claimId: "claim-pending",
  text: "尚未查證的法律主張。",
  kind: "LEGAL",
  sourceId: "news",
  sourceExcerpt: "報導稱合法",
}];

const matrix = buildEvidenceMatrix({
  sources,
  claims,
  evidence: [{
    evidenceId: "evidence-1",
    claimId: "claim-confirmed",
    sourceId: "official",
    relation: "SUPPORTS",
    excerpt: "官方資料摘錄",
    rationale: "待人工核對統計口徑",
  }],
  adjudications: [{
    claimId: "claim-confirmed",
    status: "CONFIRMED",
    reviewer: "reviewer-1",
    rationale: "已核對原始資料及期間。",
    reviewedAt: "2026-12-04T01:02:00Z",
  }],
  generatedAt: "2026-12-04T01:03:00Z",
});

Deno.test("draft keeps source register and unresolved claim warnings", () => {
  const draft = buildCommentaryDraft({
    caseId: "case-1",
    title: "公共政策評論",
    thesis: "應以可核實資料檢視政策成效。",
    createdAt: "2026-12-04T01:04:00Z",
    evidenceMatrix: matrix,
    statements: [{
      statementId: "s1",
      kind: "VERIFIED_FACT",
      text: "官方資料已經核對。",
      claimIds: ["claim-confirmed"],
      sourceIds: ["official"],
    }, {
      statementId: "s2",
      kind: "QUESTION",
      text: "報導所稱合法的依據為何？",
      claimIds: ["claim-pending"],
      sourceIds: ["news"],
    }],
  });
  if (draft.sourceRegister.length !== 2) throw new Error("source register incomplete");
  if (draft.unresolvedClaims.length !== 1) throw new Error("unresolved claim missing");
  if (draft.externalPublicationAllowed !== false) throw new Error("publication gate must remain closed");
});

Deno.test("rejects an unconfirmed claim in a verified fact statement", () => {
  const input = {
    caseId: "case-2",
    title: "評論",
    thesis: "需要查證",
    createdAt: "2026-12-04T01:04:00Z",
    evidenceMatrix: matrix,
    statements: [{
      statementId: "s1",
      kind: "VERIFIED_FACT" as const,
      text: "某措施已確認合法。",
      claimIds: ["claim-pending"],
      sourceIds: ["news"],
    }],
  };
  const issues = validateCommentaryDraft(input);
  if (!issues.some((issue) => issue.code === "FACT_NOT_CONFIRMED")) {
    throw new Error("expected unconfirmed fact issue");
  }
  try {
    buildCommentaryDraft(input);
  } catch (error) {
    if (error instanceof Error && error.message.includes("DRAFT_VALIDATION_FAILED")) return;
    throw error;
  }
  throw new Error("draft should reject unconfirmed fact");
});

Deno.test("rejects fact statements without sources and unknown claim IDs", () => {
  const issues = validateCommentaryDraft({
    caseId: "case-3",
    title: "評論",
    thesis: "論點",
    createdAt: "2026-12-04T01:04:00Z",
    evidenceMatrix: matrix,
    statements: [{
      statementId: "s1",
      kind: "VERIFIED_FACT",
      text: "資料顯示...",
      claimIds: ["not-found"],
      sourceIds: [],
    }],
  });
  const codes = new Set(issues.map((issue) => issue.code));
  if (!codes.has("UNKNOWN_CLAIM") || !codes.has("FACT_WITHOUT_SOURCE")) {
    throw new Error("expected claim and source validation errors");
  }
});

Deno.test("rejects duplicate statement IDs", () => {
  const issues = validateCommentaryDraft({
    caseId: "case-4",
    title: "評論",
    thesis: "論點",
    createdAt: "2026-12-04T01:04:00Z",
    evidenceMatrix: matrix,
    statements: [{
      statementId: "same",
      kind: "ANALYSIS",
      text: "分析一",
      claimIds: [],
      sourceIds: [],
    }, {
      statementId: "same",
      kind: "CONCLUSION",
      text: "結論",
      claimIds: [],
      sourceIds: [],
    }],
  });
  if (!issues.some((issue) => issue.code === "DUPLICATE_STATEMENT_ID")) {
    throw new Error("expected duplicate statement ID issue");
  }
});
