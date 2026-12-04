import type {
  EvidenceMatrix,
  EvidenceMatrixRow,
  VerificationStatus,
} from "../commentary-evidence/commentary-evidence.ts";

export type DraftSectionKind =
  | "VERIFIED_FACT"
  | "ANALYSIS"
  | "QUESTION"
  | "COUNTERARGUMENT"
  | "CONCLUSION"
  | "UNVERIFIED_NOTE";

export interface DraftStatement {
  statementId: string;
  kind: DraftSectionKind;
  text: string;
  claimIds: string[];
  sourceIds: string[];
}

export interface CommentaryDraftInput {
  caseId: string;
  title: string;
  thesis: string;
  statements: DraftStatement[];
  evidenceMatrix: EvidenceMatrix;
  createdAt: string;
}

export interface CommentaryDraft {
  caseId: string;
  version: 1;
  title: string;
  thesis: string;
  statements: DraftStatement[];
  sourceRegister: Array<{
    sourceId: string;
    title: string;
    publisher: string;
    url: string;
    contentHash: string;
  }>;
  unresolvedClaims: Array<{
    claimId: string;
    text: string;
    status: VerificationStatus;
  }>;
  reviewFlags: string[];
  publicationMode: "approval";
  externalPublicationAllowed: false;
  createdAt: string;
}

export interface DraftValidationIssue {
  code:
    | "EMPTY_STATEMENT"
    | "DUPLICATE_STATEMENT_ID"
    | "UNKNOWN_CLAIM"
    | "UNKNOWN_SOURCE"
    | "FACT_NOT_CONFIRMED"
    | "FACT_WITHOUT_SOURCE"
    | "UNVERIFIED_CLAIM_PRESENTED_AS_FACT";
  statementId?: string;
  claimId?: string;
  message: string;
}

function required(value: string, field: string): string {
  const result = value.trim();
  if (!result) throw new Error(`${field} is required`);
  return result;
}

/**
 * Validate explicit claim/source references in a proposed draft.
 * This is a structural guard, not semantic fact-checking: it cannot determine
 * whether arbitrary prose faithfully represents its referenced evidence.
 */
export function validateCommentaryDraft(
  input: CommentaryDraftInput,
): DraftValidationIssue[] {
  const rows = new Map<string, EvidenceMatrixRow>(
    input.evidenceMatrix.rows.map((row) => [row.claim.claimId, row]),
  );
  const sourceIds = new Set(
    input.evidenceMatrix.rows.flatMap((row) => [
      row.source.sourceId,
      ...row.evidence.map((item) => item.sourceId),
    ]),
  );
  const issues: DraftValidationIssue[] = [];
  const seen = new Set<string>();

  for (const statement of input.statements) {
    if (!statement.text.trim()) {
      issues.push({
        code: "EMPTY_STATEMENT",
        statementId: statement.statementId,
        message: "評論段落不可為空白。",
      });
    }
    if (seen.has(statement.statementId)) {
      issues.push({
        code: "DUPLICATE_STATEMENT_ID",
        statementId: statement.statementId,
        message: "段落識別碼重複。",
      });
    }
    seen.add(statement.statementId);

    for (const claimId of statement.claimIds) {
      const row = rows.get(claimId);
      if (!row) {
        issues.push({
          code: "UNKNOWN_CLAIM",
          statementId: statement.statementId,
          claimId,
          message: "段落引用不存在的主張。",
        });
        continue;
      }
      if (
        statement.kind === "VERIFIED_FACT" &&
        row.status !== "CONFIRMED"
      ) {
        issues.push({
          code: "FACT_NOT_CONFIRMED",
          statementId: statement.statementId,
          claimId,
          message: "未經確認的主張不得列為已核實事實。",
        });
      }
      if (
        statement.kind === "VERIFIED_FACT" &&
        row.needsHumanReview
      ) {
        issues.push({
          code: "UNVERIFIED_CLAIM_PRESENTED_AS_FACT",
          statementId: statement.statementId,
          claimId,
          message: "此主張仍需人工覆核，不得以確定語氣陳述。",
        });
      }
    }

    if (statement.kind === "VERIFIED_FACT" && !statement.sourceIds.length) {
      issues.push({
        code: "FACT_WITHOUT_SOURCE",
        statementId: statement.statementId,
        message: "事實段落至少須附一個來源。",
      });
    }

    for (const sourceId of statement.sourceIds) {
      if (!sourceIds.has(sourceId)) {
        issues.push({
          code: "UNKNOWN_SOURCE",
          statementId: statement.statementId,
          message: `段落引用不存在的來源：${sourceId}`,
        });
      }
    }
  }
  return issues;
}

export function buildCommentaryDraft(
  input: CommentaryDraftInput,
): CommentaryDraft {
  required(input.caseId, "caseId");
  required(input.title, "title");
  required(input.thesis, "thesis");
  required(input.createdAt, "createdAt");

  const issues = validateCommentaryDraft(input);
  if (issues.length) {
    throw new Error(
      `DRAFT_VALIDATION_FAILED:${issues.map((item) => item.code).join(",")}`,
    );
  }

  const rows = input.evidenceMatrix.rows;
  const unresolvedClaims = rows
    .filter((row) => row.status !== "CONFIRMED")
    .map((row) => ({
      claimId: row.claim.claimId,
      text: row.claim.text,
      status: row.status,
    }));
  const sourceMap = new Map<string, CommentaryDraft["sourceRegister"][number]>();
  for (const row of rows) {
    sourceMap.set(row.source.sourceId, {
      sourceId: row.source.sourceId,
      title: row.source.title,
      publisher: row.source.publisher,
      url: row.source.url,
      contentHash: row.source.contentHash,
    });
    for (const item of row.evidence) {
      const source = rows.find((candidate) =>
        candidate.source.sourceId === item.sourceId
      )?.source;
      if (source) {
        sourceMap.set(source.sourceId, {
          sourceId: source.sourceId,
          title: source.title,
          publisher: source.publisher,
          url: source.url,
          contentHash: source.contentHash,
        });
      }
    }
  }

  const reviewFlags = [
    "草稿由結構化輸入組成；本模組未呼叫生成式模型。",
    "結構驗證不能取代語意查證，必須人工確認段落是否忠實引用證據。",
    "所有尚未確認的主張均列入待查清單，不得改寫成確定事實。",
    ...(unresolvedClaims.length
      ? [`仍有 ${unresolvedClaims.length} 項主張尚未確認。`]
      : []),
  ];

  return {
    caseId: input.caseId,
    version: 1,
    title: input.title.trim(),
    thesis: input.thesis.trim(),
    statements: input.statements.map((statement) => ({
      ...statement,
      text: statement.text.trim(),
      claimIds: [...new Set(statement.claimIds)],
      sourceIds: [...new Set(statement.sourceIds)],
    })),
    sourceRegister: [...sourceMap.values()],
    unresolvedClaims,
    reviewFlags,
    publicationMode: "approval",
    externalPublicationAllowed: false,
    createdAt: input.createdAt,
  };
}
