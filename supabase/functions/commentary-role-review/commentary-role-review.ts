import {
  COMMENTARY_ROLE_CODES,
  type CommentaryClaimContext,
  type CommentaryRoleCode,
  type CommentaryRoleResult,
} from "../commentary-model-orchestrator/commentary-model-orchestrator.ts";

export interface CommentaryRoleReviewPackage {
  caseId: string;
  status: "READY_FOR_HUMAN_REVIEW" | "PARTIAL_REQUIRES_REVIEW" | "BLOCKED_MODEL_FAILURE";
  publicationMode: "approval";
  externalPublicationAllowed: false;
  humanApprovalRequired: true;
  expectedRoles: CommentaryRoleCode[];
  completedRoles: CommentaryRoleCode[];
  failedRoles: Array<{
    role: CommentaryRoleCode;
    taskId: string;
    status: CommentaryRoleResult["status"];
    reason: string;
  }>;
  candidateStatements: Array<{
    role: CommentaryRoleCode;
    taskId: string;
    text: string;
    kind: CommentaryRoleResult["statements"][number]["kind"];
    claimIds: string[];
    sourceIds: string[];
    claimStatuses: Array<{
      claimId: string;
      status: CommentaryClaimContext["status"];
    }>;
    reviewStatus: "PENDING_HUMAN_REVIEW";
  }>;
  questions: string[];
  counterarguments: string[];
  unresolved: string[];
  reviewFlags: string[];
}

export function assembleCommentaryRoleReview(input: {
  caseId: string;
  results: CommentaryRoleResult[];
  claims: CommentaryClaimContext[];
  expectedRoles?: CommentaryRoleCode[];
}): CommentaryRoleReviewPackage {
  const expectedRoles = input.expectedRoles ?? [...COMMENTARY_ROLE_CODES];
  if (!input.caseId.trim()) throw new Error("COMMENTARY_CASE_ID_REQUIRED");
  if (new Set(expectedRoles).size !== expectedRoles.length) {
    throw new Error("DUPLICATE_EXPECTED_ROLE");
  }

  const seenTaskIds = new Set<string>();
  for (const result of input.results) {
    if (seenTaskIds.has(result.roleTaskId)) {
      throw new Error("DUPLICATE_ROLE_TASK_RESULT");
    }
    seenTaskIds.add(result.roleTaskId);
  }

  const expectedSet = new Set(expectedRoles);
  const roleResults = input.results.filter((result) => expectedSet.has(result.role));
  const completedRoles = [...new Set(
    roleResults.filter((result) => result.status === "COMPLETED").map((result) => result.role),
  )];
  const failed = roleResults.filter((result) => result.status !== "COMPLETED");
  const failedRoles = failed.map((result) => ({
    role: result.role,
    taskId: result.roleTaskId,
    status: result.status,
    reason: result.error || result.status,
  }));

  const claimById = new Map(input.claims.map((claim) => [claim.id, claim]));
  const candidateStatements: CommentaryRoleReviewPackage["candidateStatements"] = [];
  const questions: string[] = [];
  const counterarguments: string[] = [];
  const unresolved: string[] = [];
  const reviewFlags: string[] = [];

  for (const result of roleResults) {
    if (result.status !== "COMPLETED") {
      reviewFlags.push(`ROLE_NOT_COMPLETED:${result.role}:${result.status}`);
      continue;
    }
    for (const statement of result.statements) {
      const claimStatuses = statement.claimIds.flatMap((claimId) => {
        const claim = claimById.get(claimId);
        return claim ? [{ claimId, status: claim.status }] : [];
      });
      if (statement.claimIds.some((claimId) => !claimById.has(claimId))) {
        reviewFlags.push(`UNKNOWN_CLAIM_REFERENCE:${result.role}:${result.roleTaskId}`);
      }
      if (statement.sourceIds.length === 0 &&
          ["FACTUAL", "LEGAL", "NUMERICAL", "CAUSAL"].includes(statement.kind)) {
        reviewFlags.push(`MISSING_SOURCE_REFERENCE:${result.role}:${result.roleTaskId}`);
      }
      if (claimStatuses.some((claim) => claim.status !== "CONFIRMED")) {
        reviewFlags.push(`CLAIM_NOT_CONFIRMED:${result.role}:${result.roleTaskId}`);
      }
      candidateStatements.push({
        role: result.role,
        taskId: result.roleTaskId,
        ...statement,
        claimStatuses,
        reviewStatus: "PENDING_HUMAN_REVIEW",
      });
    }
    questions.push(...result.questions);
    counterarguments.push(...result.counterarguments);
    unresolved.push(...result.unresolved);
  }

  const missingRoles = expectedRoles.filter((role) => !completedRoles.includes(role));
  for (const role of missingRoles) reviewFlags.push(`ROLE_COVERAGE_INCOMPLETE:${role}`);
  if (input.results.some((result) => result.status === "MODEL_ROUTE_MISMATCH")) {
    reviewFlags.push("MODEL_ROUTE_MISMATCH_REQUIRES_CONFIGURATION_REVIEW");
  }

  const status = completedRoles.length === 0
    ? "BLOCKED_MODEL_FAILURE"
    : missingRoles.length > 0
    ? "PARTIAL_REQUIRES_REVIEW"
    : "READY_FOR_HUMAN_REVIEW";

  return {
    caseId: input.caseId,
    status,
    publicationMode: "approval",
    externalPublicationAllowed: false,
    humanApprovalRequired: true,
    expectedRoles,
    completedRoles,
    failedRoles,
    candidateStatements,
    questions: [...new Set(questions)],
    counterarguments: [...new Set(counterarguments)],
    unresolved: [...new Set(unresolved)],
    reviewFlags: [...new Set(reviewFlags)],
  };
}
