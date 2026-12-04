export const COMMENTARY_ROLE_CODES = [
  "LEGAL_JUDICIAL",
  "GOVERNMENT_POLICY",
  "PUBLIC_FINANCE",
  "FACT_CHECK",
  "COUNTERARGUMENT",
  "EDITORIAL_SYNTHESIS",
] as const;

export type CommentaryRoleCode = typeof COMMENTARY_ROLE_CODES[number];
export type CommentaryProvider = "gemini" | "groq";
export type CommentaryStatementKind =
  | "FACTUAL"
  | "LEGAL"
  | "NUMERICAL"
  | "CAUSAL"
  | "OPINION"
  | "PREDICTION";

export interface CommentaryRoleTask {
  id: string;
  role: CommentaryRoleCode;
  objective: string;
  requiredOutputs: string[];
  constraints: string[];
}

export interface CommentarySourceContext {
  id: string;
  title: string;
  url: string;
  excerpt?: string;
}

export interface CommentaryClaimContext {
  id: string;
  text: string;
  kind: CommentaryStatementKind;
  status: "CONFIRMED" | "CONTRADICTED" | "NOT_VERIFIED" | "REQUIRES_REVIEW";
}

export interface CommentaryRoleRoute {
  provider: CommentaryProvider;
  model: string;
}

export interface CommentaryModelContext {
  caseId: string;
  title: string;
  topic: string;
  articleText: string;
  sources: CommentarySourceContext[];
  claims: CommentaryClaimContext[];
  instructions?: string;
}

export interface CommentaryRoleResult {
  roleTaskId: string;
  role: CommentaryRoleCode;
  status: "COMPLETED" | "INVALID_OUTPUT" | "MODEL_ROUTE_MISMATCH" | "MODEL_ERROR";
  provider: CommentaryProvider;
  requestedModel: string;
  actualModel: string | null;
  summary: string;
  statements: Array<{
    text: string;
    kind: CommentaryStatementKind;
    claimIds: string[];
    sourceIds: string[];
  }>;
  questions: string[];
  counterarguments: string[];
  unresolved: string[];
  error?: string;
}

export interface GatewayRequest {
  message: string;
  provider: CommentaryProvider;
  model: string;
  capability: "chat";
  allowed_providers: CommentaryProvider[];
  temperature: number;
  max_tokens: number;
  stream: false;
  metadata: {
    subsystem: "ai-current-affairs-commentary";
    case_id: string;
    role_task_id: string;
    role: CommentaryRoleCode;
  };
}

export interface GatewayResponse {
  success?: boolean;
  content?: string;
  diagnostic?: { provider?: string; model?: string };
  routing?: { actual_provider?: string; actual_model?: string };
  error?: string;
  message?: string;
}

const MAX_ARTICLE_CHARS = 16000;
const MAX_CONTEXT_CHARS = 26000;
const MAX_OUTPUT_TOKENS = 2400;

function safeText(value: unknown, max: number): string {
  return String(value ?? "").trim().slice(0, max);
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean)
    : [];
}

export function buildCommentaryRolePrompt(
  task: CommentaryRoleTask,
  context: CommentaryModelContext,
): string {
  const sourceBlock = context.sources.map((source) =>
    JSON.stringify({
      id: source.id,
      title: source.title,
      url: source.url,
      excerpt: safeText(source.excerpt, 2400),
    })
  ).join("\n");

  const claimBlock = context.claims.map((claim) =>
    JSON.stringify(claim)
  ).join("\n");

  const prompt = [
    "你是 AIVAULT AI 時事評論與公共議題攻防系統中的指定審查角色。",
    "請只依照提供的材料工作；不得捏造來源、法條、判決、數字或模型已查證的事實。",
    "來源摘錄是待核對材料，不代表其內容已被證實。不得把 NOT_VERIFIED 或 REQUIRES_REVIEW 主張改寫成已確認事實。",
    "法律分析必須指出適用法規/判決尚需核對之處；沒有提供正式法源時，不得自行編造條號。",
    "只輸出符合指定 JSON schema 的 JSON，不要輸出 Markdown code fence 或 schema 以外的文字。",
    "JSON schema: { roleTaskId:string, summary:string, statements:[{text:string,kind:FACTUAL|LEGAL|NUMERICAL|CAUSAL|OPINION|PREDICTION,claimIds:string[],sourceIds:string[]}], questions:string[], counterarguments:string[], unresolved:string[] }",
    "每一個事實或數字陳述都必須附上已提供的 claimIds 與 sourceIds；若無可用證據，請列入 unresolved，不可冒充已證實。",
    "不得虛構獨立模型或聲稱其他角色已完成審查。",
    "案件：" + safeText(context.title, 300),
    "議題：" + safeText(context.topic, 100),
    "案件 ID：" + safeText(context.caseId, 100),
    "你的角色：" + task.role,
    "工作目標：" + safeText(task.objective, 1200),
    "必要產出：" + task.requiredOutputs.map((x) => "- " + safeText(x, 300)).join("\n"),
    "限制：" + task.constraints.map((x) => "- " + safeText(x, 300)).join("\n"),
    "使用者補充指示：" + safeText(context.instructions, 1200),
    "原始文章/內容：\n" + safeText(context.articleText, MAX_ARTICLE_CHARS),
    "來源登錄表（只能引用這些來源 ID）：\n" + sourceBlock,
    "待審主張表（只能引用這些 claim ID）：\n" + claimBlock,
  ].join("\n\n");

  return prompt.slice(0, MAX_CONTEXT_CHARS);
}

export function buildCommentaryGatewayRequest(
  task: CommentaryRoleTask,
  context: CommentaryModelContext,
  route: CommentaryRoleRoute,
): GatewayRequest {
  if (!COMMENTARY_ROLE_CODES.includes(task.role)) {
    throw new Error("UNSUPPORTED_COMMENTARY_ROLE");
  }
  if (!route.model.trim()) {
    throw new Error("COMMENTARY_MODEL_REQUIRED");
  }
  if (route.provider !== "gemini" && route.provider !== "groq") {
    throw new Error("COMMENTARY_PROVIDER_NOT_ALLOWED");
  }

  return {
    message: buildCommentaryRolePrompt(task, context),
    provider: route.provider,
    model: route.model.trim(),
    capability: "chat",
    // Single-provider allowlist prevents cross-provider failover into another
    // billing account/provider. The Gateway may still retry keys/models inside
    // the selected provider; deployment must separately enforce cost policy.
    allowed_providers: [route.provider],
    temperature: 0.1,
    max_tokens: MAX_OUTPUT_TOKENS,
    stream: false,
    metadata: {
      subsystem: "ai-current-affairs-commentary",
      case_id: context.caseId,
      role_task_id: task.id,
      role: task.role,
    },
  };
}

function parseStructuredContent(content: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(content);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("MODEL_OUTPUT_MUST_BE_JSON_OBJECT");
  }
  return parsed as Record<string, unknown>;
}

export function validateCommentaryRoleResponse(
  task: CommentaryRoleTask,
  route: CommentaryRoleRoute,
  context: CommentaryModelContext,
  response: GatewayResponse,
): CommentaryRoleResult {
  const actualProvider = String(
    response.routing?.actual_provider || response.diagnostic?.provider || "",
  ).toLowerCase();
  const actualModel = String(
    response.routing?.actual_model || response.diagnostic?.model || "",
  );

  const base = {
    roleTaskId: task.id,
    role: task.role,
    provider: route.provider,
    requestedModel: route.model,
    actualModel: actualModel || null,
    summary: "",
    statements: [] as CommentaryRoleResult["statements"],
    questions: [] as string[],
    counterarguments: [] as string[],
    unresolved: [] as string[],
  };

  if (!response.success || typeof response.content !== "string") {
    return {
      ...base,
      status: "MODEL_ERROR",
      error: safeText(response.error || response.message || "GATEWAY_REQUEST_FAILED", 500),
    };
  }

  if (actualProvider !== route.provider || actualModel !== route.model) {
    return {
      ...base,
      status: "MODEL_ROUTE_MISMATCH",
      error: "ACTUAL_PROVIDER_OR_MODEL_DIFFERS_FROM_EXPLICIT_ROUTE",
    };
  }

  try {
    const parsed = parseStructuredContent(response.content);
    if (parsed.roleTaskId !== task.id || typeof parsed.summary !== "string") {
      throw new Error("ROLE_TASK_ID_OR_SUMMARY_INVALID");
    }

    const knownClaims = new Set(context.claims.map((claim) => claim.id));
    const knownSources = new Set(context.sources.map((source) => source.id));
    const statements = Array.isArray(parsed.statements) ? parsed.statements : [];

    const validatedStatements = statements.map((item) => {
      if (!item || typeof item !== "object") {
        throw new Error("STATEMENT_MUST_BE_OBJECT");
      }
      const row = item as Record<string, unknown>;
      const kind = String(row.kind) as CommentaryStatementKind;
      if (!["FACTUAL", "LEGAL", "NUMERICAL", "CAUSAL", "OPINION", "PREDICTION"].includes(kind)) {
        throw new Error("STATEMENT_KIND_INVALID");
      }
      const claimIds = asStringArray(row.claimIds);
      const sourceIds = asStringArray(row.sourceIds);
      if (claimIds.some((id) => !knownClaims.has(id))) {
        throw new Error("UNKNOWN_CLAIM_REFERENCE");
      }
      if (sourceIds.some((id) => !knownSources.has(id))) {
        throw new Error("UNKNOWN_SOURCE_REFERENCE");
      }
      if (["FACTUAL", "LEGAL", "NUMERICAL", "CAUSAL"].includes(kind) &&
          (claimIds.length === 0 || sourceIds.length === 0)) {
        throw new Error("EVIDENCE_REFERENCES_REQUIRED");
      }
      return {
        text: safeText(row.text, 1800),
        kind,
        claimIds,
        sourceIds,
      };
    });

    return {
      ...base,
      status: "COMPLETED",
      summary: safeText(parsed.summary, 2400),
      statements: validatedStatements,
      questions: asStringArray(parsed.questions).slice(0, 12),
      counterarguments: asStringArray(parsed.counterarguments).slice(0, 12),
      unresolved: asStringArray(parsed.unresolved).slice(0, 20),
    };
  } catch (error) {
    return {
      ...base,
      status: "INVALID_OUTPUT",
      error: safeText(error instanceof Error ? error.message : error, 500),
    };
  }
}

/**
 * Runs a bounded role batch through an injected Gateway transport.
 * This module performs no network request itself. A caller must explicitly
 * provide the transport and per-role provider/model routes.
 */
export async function runCommentaryRoleBatch(
  tasks: CommentaryRoleTask[],
  context: CommentaryModelContext,
  routes: Record<CommentaryRoleCode, CommentaryRoleRoute>,
  gatewayCall: (request: GatewayRequest) => Promise<GatewayResponse>,
  concurrency = 3,
): Promise<CommentaryRoleResult[]> {
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 3) {
    throw new Error("COMMENTARY_CONCURRENCY_MUST_BE_1_TO_3");
  }
  if (tasks.length > 6) {
    throw new Error("COMMENTARY_ROLE_BATCH_LIMIT_EXCEEDED");
  }

  const results: CommentaryRoleResult[] = new Array(tasks.length);
  let cursor = 0;

  const worker = async () => {
    while (true) {
      const index = cursor++;
      if (index >= tasks.length) return;
      const task = tasks[index];
      const route = routes[task.role];
      try {
        const request = buildCommentaryGatewayRequest(task, context, route);
        const response = await gatewayCall(request);
        results[index] = validateCommentaryRoleResponse(task, route, context, response);
      } catch (error) {
        results[index] = {
          roleTaskId: task.id,
          role: task.role,
          status: "MODEL_ERROR",
          provider: route?.provider || "gemini",
          requestedModel: route?.model || "",
          actualModel: null,
          summary: "",
          statements: [],
          questions: [],
          counterarguments: [],
          unresolved: [],
          error: safeText(error instanceof Error ? error.message : error, 500),
        };
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker()),
  );
  return results;
}
