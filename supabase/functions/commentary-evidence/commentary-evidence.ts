export type ClaimKind =
  | "FACTUAL"
  | "LEGAL"
  | "NUMERICAL"
  | "CAUSAL"
  | "OPINION"
  | "PREDICTION";

export type VerificationStatus =
  | "CONFIRMED"
  | "CONTRADICTED"
  | "NOT_VERIFIED"
  | "REQUIRES_REVIEW";

export type EvidenceRelation = "SUPPORTS" | "CONTRADICTS" | "CONTEXT";

export interface SourceRecord {
  sourceId: string;
  url: string;
  title: string;
  publisher: string;
  publishedAt?: string;
  retrievedAt: string;
  contentHash: string;
}

export interface ClaimRecord {
  claimId: string;
  text: string;
  kind: ClaimKind;
  sourceId: string;
  sourceExcerpt: string;
}

export interface EvidenceRecord {
  evidenceId: string;
  claimId: string;
  sourceId: string;
  relation: EvidenceRelation;
  excerpt: string;
  rationale: string;
}

export interface ClaimAdjudication {
  claimId: string;
  status: VerificationStatus;
  reviewer: string;
  rationale: string;
  reviewedAt: string;
}

export interface EvidenceMatrixRow {
  claim: ClaimRecord;
  source: SourceRecord;
  evidence: EvidenceRecord[];
  supportingSourceIds: string[];
  contradictingSourceIds: string[];
  status: VerificationStatus;
  needsHumanReview: boolean;
  reviewQuestions: string[];
}

export interface EvidenceMatrix {
  generatedAt: string;
  sources: SourceRecord[];
  rows: EvidenceMatrixRow[];
  summary: Record<VerificationStatus, number>;
  limitations: string[];
}

const CLAIM_KINDS = new Set<ClaimKind>([
  "FACTUAL",
  "LEGAL",
  "NUMERICAL",
  "CAUSAL",
  "OPINION",
  "PREDICTION",
]);

const STATUSES = new Set<VerificationStatus>([
  "CONFIRMED",
  "CONTRADICTED",
  "NOT_VERIFIED",
  "REQUIRES_REVIEW",
]);

function required(value: string, field: string): string {
  const normalized = value.trim();
  if (!normalized) throw new Error(`${field} is required`);
  return normalized;
}

export function validateSourceRecord(source: SourceRecord): void {
  required(source.sourceId, "sourceId");
  required(source.title, "title");
  required(source.publisher, "publisher");
  required(source.contentHash, "contentHash");
  required(source.retrievedAt, "retrievedAt");
  const url = new URL(source.url);
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error("source URL must be HTTPS without credentials");
  }
}

export function validateClaimRecord(
  claim: ClaimRecord,
  sourceIds: Set<string>,
): void {
  required(claim.claimId, "claimId");
  required(claim.text, "claim text");
  required(claim.sourceExcerpt, "sourceExcerpt");
  if (!CLAIM_KINDS.has(claim.kind)) throw new Error("unsupported claim kind");
  if (!sourceIds.has(claim.sourceId)) {
    throw new Error("claim references an unknown source");
  }
}

export function validateAdjudication(
  adjudication: ClaimAdjudication,
): void {
  required(adjudication.claimId, "claimId");
  required(adjudication.reviewer, "reviewer");
  required(adjudication.rationale, "rationale");
  required(adjudication.reviewedAt, "reviewedAt");
  if (!STATUSES.has(adjudication.status)) {
    throw new Error("unsupported verification status");
  }
}

/**
 * Build a traceable evidence matrix. Evidence is grouped only by exact claimId;
 * this module deliberately does not perform semantic matching or fact finding.
 * A status is never inferred from the number of sources. Only an explicit,
 * validated human adjudication can mark a claim CONFIRMED or CONTRADICTED.
 */
export function buildEvidenceMatrix(input: {
  sources: SourceRecord[];
  claims: ClaimRecord[];
  evidence: EvidenceRecord[];
  adjudications?: ClaimAdjudication[];
  generatedAt: string;
}): EvidenceMatrix {
  required(input.generatedAt, "generatedAt");
  const sourceMap = new Map<string, SourceRecord>();
  for (const source of input.sources) {
    validateSourceRecord(source);
    if (sourceMap.has(source.sourceId)) {
      throw new Error("duplicate sourceId");
    }
    sourceMap.set(source.sourceId, source);
  }

  const claimMap = new Map<string, ClaimRecord>();
  for (const claim of input.claims) {
    validateClaimRecord(claim, new Set(sourceMap.keys()));
    if (claimMap.has(claim.claimId)) throw new Error("duplicate claimId");
    claimMap.set(claim.claimId, claim);
  }

  const evidenceByClaim = new Map<string, EvidenceRecord[]>();
  for (const item of input.evidence) {
    required(item.evidenceId, "evidenceId");
    required(item.excerpt, "evidence excerpt");
    required(item.rationale, "evidence rationale");
    if (!claimMap.has(item.claimId)) {
      throw new Error("evidence references an unknown claim");
    }
    if (!sourceMap.has(item.sourceId)) {
      throw new Error("evidence references an unknown source");
    }
    const items = evidenceByClaim.get(item.claimId) ?? [];
    items.push(item);
    evidenceByClaim.set(item.claimId, items);
  }

  const adjudicationMap = new Map<string, ClaimAdjudication>();
  for (const adjudication of input.adjudications ?? []) {
    validateAdjudication(adjudication);
    if (!claimMap.has(adjudication.claimId)) {
      throw new Error("adjudication references an unknown claim");
    }
    adjudicationMap.set(adjudication.claimId, adjudication);
  }

  const rows: EvidenceMatrixRow[] = [];
  const summary: Record<VerificationStatus, number> = {
    CONFIRMED: 0,
    CONTRADICTED: 0,
    NOT_VERIFIED: 0,
    REQUIRES_REVIEW: 0,
  };

  for (const claim of input.claims) {
    const related = evidenceByClaim.get(claim.claimId) ?? [];
    const supportingSourceIds = [...new Set(
      related.filter((item) => item.relation === "SUPPORTS")
        .map((item) => item.sourceId),
    )];
    const contradictingSourceIds = [...new Set(
      related.filter((item) => item.relation === "CONTRADICTS")
        .map((item) => item.sourceId),
    )];
    const adjudication = adjudicationMap.get(claim.claimId);
    const hasConflict = supportingSourceIds.length > 0 &&
      contradictingSourceIds.length > 0;
    const status: VerificationStatus = adjudication?.status ??
      (hasConflict ? "REQUIRES_REVIEW" : "NOT_VERIFIED");

    const reviewQuestions = [
      "原始資料是否足以支持這項主張，且是否保留完整上下文？",
      "是否存在時間、統計口徑、母體或法規版本差異？",
    ];
    if (claim.kind === "LEGAL") {
      reviewQuestions.push("引用法規或判決是否為現行有效版本，適用範圍是否相符？");
    }
    if (claim.kind === "NUMERICAL") {
      reviewQuestions.push("數字是否能由原始資料重算，單位與期間是否一致？");
    }
    if (hasConflict) {
      reviewQuestions.push("支持與反對證據的差異，是否源於來源可信度或定義不同？");
    }

    rows.push({
      claim,
      source: sourceMap.get(claim.sourceId)!,
      evidence: related,
      supportingSourceIds,
      contradictingSourceIds,
      status,
      needsHumanReview: status === "REQUIRES_REVIEW" ||
        status === "NOT_VERIFIED" || claim.kind === "LEGAL",
      reviewQuestions,
    });
    summary[status]++;
  }

  return {
    generatedAt: input.generatedAt,
    sources: [...sourceMap.values()],
    rows,
    summary,
    limitations: [
      "本模組不會自行閱讀新聞或抽取主張；claims 必須由上游提供。",
      "本模組不會自行搜尋、下載或驗證外部證據。",
      "只按完全相同的 claimId 關聯證據，不做語意等價判斷。",
      "來源數量不代表真實性；CONFIRMED/CONTRADICTED 必須有明確審查紀錄。",
      "本模組是證據整理與人工覆核骨架，不代表已接通大型語言模型。",
    ],
  };
}
