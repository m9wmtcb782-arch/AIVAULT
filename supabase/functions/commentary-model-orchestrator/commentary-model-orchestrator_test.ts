import {
  buildCommentaryGatewayRequest,
  runCommentaryRoleBatch,
  validateCommentaryRoleResponse,
  type CommentaryModelContext,
  type CommentaryRoleRoute,
  type CommentaryRoleTask,
} from "./commentary-model-orchestrator.ts";
import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";

const task: CommentaryRoleTask = {
  id: "task-legal-1",
  role: "LEGAL_JUDICIAL",
  objective: "檢視法律爭點",
  requiredOutputs: ["法律爭點", "待查法源"],
  constraints: ["不得虛構法條"],
};
const context: CommentaryModelContext = {
  caseId: "case-1",
  title: "公共政策新聞",
  topic: "法律與司法",
  articleText: "文章內容",
  sources: [{ id: "src-1", title: "官方資料", url: "https://www.gov.tw/example", excerpt: "來源摘錄" }],
  claims: [{ id: "claim-1", text: "待核對主張", kind: "LEGAL", status: "REQUIRES_REVIEW" }],
};
const route: CommentaryRoleRoute = { provider: "gemini", model: "gemini-test-model" };

Deno.test("builds a single-provider request and strict approval-independent metadata", () => {
  const request = buildCommentaryGatewayRequest(task, context, route);
  assertEquals(request.provider, "gemini");
  assertEquals(request.allowed_providers, ["gemini"]);
  assertEquals(request.model, "gemini-test-model");
  assertEquals(request.metadata.role_task_id, "task-legal-1");
  assertEquals(request.stream, false);
});

Deno.test("rejects provider outside explicit commentary allowlist", () => {
  assertRejects(
    () => Promise.resolve(buildCommentaryGatewayRequest(task, context, { provider: "grok" as "gemini", model: "grok-test" })),
    Error,
    "COMMENTARY_PROVIDER_NOT_ALLOWED",
  );
});

Deno.test("accepts structured output only when source and claim references exist", () => {
  const result = validateCommentaryRoleResponse(task, route, context, {
    success: true,
    content: JSON.stringify({
      roleTaskId: task.id,
      summary: "法律爭點摘要",
      statements: [{
        text: "此主張仍待正式法源核對",
        kind: "LEGAL",
        claimIds: ["claim-1"],
        sourceIds: ["src-1"],
      }],
      questions: ["是否有適用判決？"],
      counterarguments: [],
      unresolved: ["尚未取得判決全文"],
    }),
    routing: { actual_provider: "gemini", actual_model: route.model },
  });
  assertEquals(result.status, "COMPLETED");
  assertEquals(result.statements.length, 1);
});

Deno.test("rejects unknown source references and factual statements without evidence", () => {
  const result = validateCommentaryRoleResponse(task, route, context, {
    success: true,
    content: JSON.stringify({
      roleTaskId: task.id,
      summary: "測試",
      statements: [{
        text: "未附證據的事實",
        kind: "FACTUAL",
        claimIds: ["claim-1"],
        sourceIds: ["missing-source"],
      }],
    }),
    routing: { actual_provider: "gemini", actual_model: route.model },
  });
  assertEquals(result.status, "INVALID_OUTPUT");
  assertEquals(result.error, "UNKNOWN_SOURCE_REFERENCE");
});

Deno.test("rejects silent model/provider failover", () => {
  const result = validateCommentaryRoleResponse(task, route, context, {
    success: true,
    content: "{}",
    routing: { actual_provider: "groq", actual_model: "other-model" },
  });
  assertEquals(result.status, "MODEL_ROUTE_MISMATCH");
});

Deno.test("runs bounded role tasks through injected transport without making network calls itself", async () => {
  const requests: unknown[] = [];
  const results = await runCommentaryRoleBatch(
    [task],
    context,
    { LEGAL_JUDICIAL: route } as any,
    async (request) => {
      requests.push(request);
      return {
        success: true,
        content: JSON.stringify({ roleTaskId: task.id, summary: "完成", statements: [], questions: [], counterarguments: [], unresolved: [] }),
        routing: { actual_provider: "gemini", actual_model: route.model },
      };
    },
  );
  assertEquals(requests.length, 1);
  assertEquals(results[0].status, "COMPLETED");
});
