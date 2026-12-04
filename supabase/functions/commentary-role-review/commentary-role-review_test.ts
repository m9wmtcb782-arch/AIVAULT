import {
  assembleCommentaryRoleReview,
} from "./commentary-role-review.ts";
import type {
  CommentaryRoleResult,
  CommentaryClaimContext,
} from "../commentary-model-orchestrator/commentary-model-orchestrator.ts";
import { assertEquals, assertThrows } from "https://deno.land/std@0.224.0/assert/mod.ts";

const claim: CommentaryClaimContext = {
  id: "claim-1",
  text: "待核對的法律主張",
  kind: "LEGAL",
  status: "REQUIRES_REVIEW",
};

function result(role: CommentaryRoleResult["role"], status: CommentaryRoleResult["status"] = "COMPLETED"): CommentaryRoleResult {
  return {
    roleTaskId: `task-${role}`,
    role,
    status,
    provider: "gemini",
    requestedModel: "gemini-test",
    actualModel: "gemini-test",
    summary: "分析摘要",
    statements: [{
      text: "待人工核對的主張",
      kind: "LEGAL",
      claimIds: ["claim-1"],
      sourceIds: ["source-1"],
    }],
    questions: ["是否有正式法源？"],
    counterarguments: [],
    unresolved: ["判決全文尚未取得"],
  };
}

Deno.test("assembled role output remains a candidate and requires human approval", () => {
  const output = assembleCommentaryRoleReview({
    caseId: "case-1",
    results: [result("LEGAL_JUDICIAL")],
    claims: [claim],
    expectedRoles: ["LEGAL_JUDICIAL"],
  });
  assertEquals(output.status, "READY_FOR_HUMAN_REVIEW");
  assertEquals(output.candidateStatements[0].reviewStatus, "PENDING_HUMAN_REVIEW");
  assertEquals(output.candidateStatements[0].claimStatuses[0].status, "REQUIRES_REVIEW");
  assertEquals(output.externalPublicationAllowed, false);
  assertEquals(output.humanApprovalRequired, true);
});

Deno.test("missing role coverage keeps the package partial", () => {
  const output = assembleCommentaryRoleReview({
    caseId: "case-1",
    results: [result("LEGAL_JUDICIAL")],
    claims: [claim],
    expectedRoles: ["LEGAL_JUDICIAL", "FACT_CHECK"],
  });
  assertEquals(output.status, "PARTIAL_REQUIRES_REVIEW");
  assertEquals(output.reviewFlags.includes("ROLE_COVERAGE_INCOMPLETE:FACT_CHECK"), true);
});

Deno.test("failed model route is never counted as a completed role", () => {
  const output = assembleCommentaryRoleReview({
    caseId: "case-1",
    results: [result("LEGAL_JUDICIAL", "MODEL_ROUTE_MISMATCH")],
    claims: [claim],
    expectedRoles: ["LEGAL_JUDICIAL"],
  });
  assertEquals(output.status, "BLOCKED_MODEL_FAILURE");
  assertEquals(output.completedRoles.length, 0);
  assertEquals(output.reviewFlags.includes("MODEL_ROUTE_MISMATCH_REQUIRES_CONFIGURATION_REVIEW"), true);
});

Deno.test("duplicate role task results are rejected", () => {
  assertThrows(() => assembleCommentaryRoleReview({
    caseId: "case-1",
    results: [result("LEGAL_JUDICIAL"), result("LEGAL_JUDICIAL")],
    claims: [claim],
  }), Error, "DUPLICATE_ROLE_TASK_RESULT");
});
