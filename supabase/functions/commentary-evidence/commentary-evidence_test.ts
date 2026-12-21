import {
  buildEvidenceMatrix,
  type ClaimRecord,
  type EvidenceRecord,
  type SourceRecord,
} from "./commentary-evidence.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function assertThrows(fn: () => unknown, expected: string): void {
  try {
    fn();
  } catch (error) {
    assert(
      error instanceof Error && error.message.includes(expected),
      `unexpected error: ${String(error)}`,
    );
    return;
  }
  throw new Error("expected function to throw");
}

const sources: SourceRecord[] = [
  {
    sourceId: "news-1",
    url: "https://news.example.com/story",
    title: "新聞來源",
    publisher: "Example News",
    retrievedAt: "2026-12-04T00:00:00Z",
    contentHash: "sha256:abc",
  },
  {
    sourceId: "gov-1",
    url: "https://data.gov.tw/dataset/1",
    title: "政府資料",
    publisher: "政府資料開放平台",
    retrievedAt: "2026-12-04T00:01:00Z",
    contentHash: "sha256:def",
  },
];

const claims: ClaimRecord[] = [
  {
    claimId: "claim-budget-1",
    text: "某項預算增加 10%。",
    kind: "NUMERICAL",
    sourceId: "news-1",
    sourceExcerpt: "預算增加 10%",
  },
  {
    claimId: "claim-law-1",
    text: "某措施符合現行法律。",
    kind: "LEGAL",
    sourceId: "news-1",
    sourceExcerpt: "符合現行法律",
  },
];

const evidence: EvidenceRecord[] = [
  {
    evidenceId: "ev-1",
    claimId: "claim-budget-1",
    sourceId: "gov-1",
    relation: "SUPPORTS",
    excerpt: "資料列示相關預算數字。",
    rationale: "需依相同年度與口徑重算。",
  },
  {
    evidenceId: "ev-2",
    claimId: "claim-budget-1",
    sourceId: "news-1",
    relation: "CONTRADICTS",
    excerpt: "報導另稱預算減少。",
    rationale: "與主張方向相反，需查明期間。",
  },
];

Deno.test("conflicting evidence requires review and is not auto-confirmed", () => {
  const matrix = buildEvidenceMatrix({
    sources,
    claims,
    evidence,
    generatedAt: "2026-12-04T00:02:00Z",
  });
  assert(matrix.rows[0].status === "REQUIRES_REVIEW", "conflict status");
  assert(matrix.rows[0].needsHumanReview, "human review required");
  assert(matrix.rows[0].supportingSourceIds.length === 1, "support source");
  assert(matrix.rows[0].contradictingSourceIds.length === 1, "conflict source");
  assert(matrix.rows[1].status === "NOT_VERIFIED", "unverified by default");
  assert(matrix.summary.REQUIRES_REVIEW === 1, "summary review count");
  assert(matrix.summary.NOT_VERIFIED === 1, "summary unverified count");
});

Deno.test("explicit adjudication is recorded without inventing evidence", () => {
  const matrix = buildEvidenceMatrix({
    sources,
    claims,
    evidence: [],
    adjudications: [{
      claimId: "claim-budget-1",
      status: "CONFIRMED",
      reviewer: "human-reviewer",
      rationale: "已比對原始資料及計算口徑。",
      reviewedAt: "2026-12-04T00:03:00Z",
    }],
    generatedAt: "2026-12-04T00:04:00Z",
  });
  assert(matrix.rows[0].status === "CONFIRMED", "adjudicated status");
  assert(matrix.rows[0].evidence.length === 0, "no evidence fabricated");
});

Deno.test("rejects unknown evidence source", () => {
  assertThrows(() => buildEvidenceMatrix({
    sources,
    claims,
    evidence: [{
      evidenceId: "ev-x",
      claimId: "claim-budget-1",
      sourceId: "missing",
      relation: "SUPPORTS",
      excerpt: "內容",
      rationale: "理由",
    }],
    generatedAt: "2026-12-04T00:05:00Z",
  }), "unknown source");
});

Deno.test("rejects unknown claim references", () => {
  assertThrows(() => buildEvidenceMatrix({
    sources,
    claims,
    evidence: [{
      evidenceId: "ev-x",
      claimId: "missing",
      sourceId: "gov-1",
      relation: "SUPPORTS",
      excerpt: "內容",
      rationale: "理由",
    }],
    generatedAt: "2026-12-04T00:05:00Z",
  }), "unknown claim");
});

Deno.test("rejects non-HTTPS and credential-bearing source URLs", () => {
  const invalid = { ...sources[0], url: "http://news.example.com/story" };
  assertThrows(() => buildEvidenceMatrix({
    sources: [invalid],
    claims: [],
    evidence: [],
    generatedAt: "2026-12-04T00:05:00Z",
  }), "HTTPS");
  const credentialUrl = {
    ...sources[0],
    url: "https://user:pass@news.example.com/story",
  };
  assertThrows(() => buildEvidenceMatrix({
    sources: [credentialUrl],
    claims: [],
    evidence: [],
    generatedAt: "2026-12-04T00:05:00Z",
  }), "HTTPS");
});
