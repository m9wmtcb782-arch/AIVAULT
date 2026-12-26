import "jsr:@supabase/functions-js/edge-runtime.d.ts";

/**
 * ============================================================
 * AIVAULT AUTONOMOUS RUNNER
 * ============================================================
 *
 * Function:
 *   aivault-autonomous-runner
 *
 * File:
 *   aivault-autonomous-runner/index.ts
 *
 * Version:
 *   aivault-autonomous-runner-v0.6.2
 *
 * ============================================================
 *
 * FLOW
 *
 * Owner
 *   ↓
 * Plan
 *   ↓
 * AIVAULT Autonomous Runner
 *   ↓
 * Developer
 *   ↓
 * TypeScript Generation
 *   ↓
 * Workspace
 *   ↓
 * QA
 *   ↓
 * PASS
 *   ↓
 * SUCCESS
 *
 * FAIL
 *   ↓
 * Root Cause
 *   ↓
 * Improvement Plan
 *   ↓
 * Self Repair
 *   ↓
 * QA Again
 *   ↓
 * Maximum 3 repairs
 *
 * BLOCKED
 *   ↓
 * Safe controlled result
 *   ↓
 * Owner Report
 *
 * ============================================================
 *
 * v0.6.2 FIXES
 *
 * 1. Defensive AI JSON parser
 * 2. Handles ```json fenced responses
 * 3. Handles JSON surrounded by normal text
 * 4. Handles missing optional fields
 * 5. BLOCKED is a valid AI state
 * 6. FAILED is a valid AI state
 * 7. Gateway errors never directly crash Runner
 * 8. No undefined error object
 * 9. Always returns structured error
 * 10. Developer / QA / Repair isolation
 * 11. Root Cause preservation
 * 12. Improvement Plan preservation
 * 13. Repair History preservation
 * 14. Owner Report preservation
 * 15. Protected Core enforcement
 * 16. No false SUCCESS
 * 17. Maximum 3 repair attempts
 * 18. Safe workspace paths
 * 19. Global exception safety net
 *
 * ============================================================
 */

const ENGINE =
  "AIVAULT_AUTONOMOUS_RUNNER";

const DISPLAY_NAME =
  "AIVAULT Autonomous Runner";

const VERSION =
  "aivault-autonomous-runner-v0.6.2";

const MAX_REPAIR_ATTEMPTS = 3;

const PROTECTED_SYSTEMS = [
  "aivault-core",
  "cognitive-engine",
  "governance-engine",
  "ai-gateway",
];

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods":
    "POST, OPTIONS",
  "Content-Type":
    "application/json; charset=utf-8",
};

/**
 * ============================================================
 * TYPES
 * ============================================================
 */

type Task = {
  task_id?: string;
  title?: string;
  description?: string;
  priority?: string;
  requires_tool?: boolean;
};

type GeneratedFile = {
  path: string;
  language: string;
  content: string;
};

type Improvement = {
  priority: "HIGH" | "MEDIUM" | "LOW";
  issue: string;
  recommendation: string;
  expected_benefit: string;
};

type TestResult = {
  status:
    | "PASS"
    | "FAIL"
    | "BLOCKED"
    | "FAILED";

  summary: string;

  issues: string[];

  tests: unknown[];

  improvement_plan: Improvement[];
};

type RepairRecord = {
  attempt: number;
  error: string;
  root_cause: string;
  improvement_plan: string[];
  changes: string[];
  test_result: string;
};

type RunnerRequest = {
  goal?: string;

  owner_id?: string;

  execution_id?: string;

  plan?: {
    tasks?: Task[];
    agents?: unknown[];
    tools?: unknown[];
    resources?: unknown[];
    testing_strategy?: unknown[];
    repair_strategy?: unknown[];
    acceptance_criteria?: unknown[];
  };
};

/**
 * ============================================================
 * ERROR
 * ============================================================
 */

class AIVAULTRunnerError extends Error {
  code: string;
  details: unknown;

  constructor(
    code: string,
    message: string,
    details: unknown = null,
  ) {
    super(message);

    this.name =
      "AIVAULTRunnerError";

    this.code = code;
    this.details = details;
  }
}

/**
 * ============================================================
 * SAFE STRING
 * ============================================================
 */

function safeString(
  value: unknown,
  fallback = "",
): string {
  if (
    value === null ||
    value === undefined
  ) {
    return fallback;
  }

  if (
    typeof value === "string"
  ) {
    return value;
  }

  try {
    return String(value);
  } catch {
    return fallback;
  }
}

/**
 * ============================================================
 * SAFE ARRAY
 * ============================================================
 */

function safeArray<T = unknown>(
  value: unknown,
): T[] {
  return Array.isArray(value)
    ? (value as T[])
    : [];
}

/**
 * ============================================================
 * SAFE OBJECT
 * ============================================================
 */

function isObject(
  value: unknown,
): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value)
  );
}

/**
 * ============================================================
 * JSON RESPONSE
 *
 * IMPORTANT:
 * Frontend previously showed:
 *
 * undefined is not an object
 * (evaluating 'a.error')
 *
 * Therefore every error response MUST contain:
 *
 * error
 * message
 * root_cause
 *
 * even when something unexpected happens.
 * ============================================================
 */

function json(
  data: unknown,
  status = 200,
): Response {
  try {
    return new Response(
      JSON.stringify(
        data,
        null,
        2,
      ),
      {
        status,
        headers:
          corsHeaders,
      },
    );
  } catch (error) {
    console.error(
      "AIVAULT RESPONSE SERIALIZATION ERROR:",
      error,
    );

    return new Response(
      JSON.stringify({
        success: false,
        engine: ENGINE,
        display_name:
          DISPLAY_NAME,
        version: VERSION,
        status: "FAILED",
        error:
          "AIVAULT_RESPONSE_SERIALIZATION_FAILED",
        message:
          "Runner response serialization failed.",
        root_cause:
          error instanceof Error
            ? error.message
            : "Unknown serialization error.",
      }),
      {
        status: 500,
        headers:
          corsHeaders,
      },
    );
  }
}

/**
 * ============================================================
 * ID
 * ============================================================
 */

function createId(
  prefix: string,
): string {
  return `${prefix}_${crypto.randomUUID()}`;
}

/**
 * ============================================================
 * PROTECTED CORE
 * ============================================================
 */

function getProtectedCore() {
  return {
    owner_only_modification:
      true,

    autonomous_ai_can_modify_core:
      false,

    systems:
      PROTECTED_SYSTEMS,
  };
}

function touchesProtectedCore(
  text: unknown,
): boolean {
  const normalized =
    safeString(text)
      .toLowerCase();

  return PROTECTED_SYSTEMS.some(
    (system) =>
      normalized.includes(
        system.toLowerCase(),
      ),
  );
}

/**
 * ============================================================
 * HIGH RISK
 * ============================================================
 */

function detectHighRisk(
  text: unknown,
): boolean {
  const normalized =
    safeString(text)
      .toLowerCase();

  const patterns = [
    "payment",
    "credit card",
    "billing",
    "purchase",
    "create account",
    "external account",
    "delete account",
    "drop database",
    "delete database",
    "delete production",
    "legal agreement",
    "contract",
    "sign contract",
    "financial",
    "public github",
    "public repository",
    "publish package",
    "accept terms",
    "terms of service",
  ];

  return patterns.some(
    (pattern) =>
      normalized.includes(
        pattern,
      ),
  );
}

/**
 * ============================================================
 * GATEWAY URL
 * ============================================================
 */

function getGatewayURL(): string {
  const value =
    Deno.env.get(
      "AIVAULT_AI_GATEWAY_URL",
    );

  if (!value?.trim()) {
    throw new AIVAULTRunnerError(
      "AIVAULT_AI_GATEWAY_URL_NOT_CONFIGURED",
      "AIVAULT_AI_GATEWAY_URL 尚未設定。",
    );
  }

  return value.trim();
}

/**
 * ============================================================
 * GATEWAY
 * ============================================================
 */

async function callGateway(
  message: string,
) {
  let response: Response;

  try {
    response =
      await fetch(
        getGatewayURL(),
        {
          method: "POST",

          headers: {
            "Content-Type":
              "application/json",
          },

          body:
            JSON.stringify({
              message,
            }),
        },
      );
  } catch (error) {
    throw new AIVAULTRunnerError(
      "AIVAULT_GATEWAY_FETCH_FAILED",
      error instanceof Error
        ? error.message
        : "AI Gateway fetch failed.",
    );
  }

  const raw =
    await response.text();

  if (!raw?.trim()) {
    throw new AIVAULTRunnerError(
      "AIVAULT_GATEWAY_EMPTY_RESPONSE",
      `AI Gateway 回傳空內容，HTTP ${response.status}`,
      {
        http_status:
          response.status,
      },
    );
  }

  let data: unknown;

  try {
    data =
      JSON.parse(raw);
  } catch {
    throw new AIVAULTRunnerError(
      "AIVAULT_GATEWAY_INVALID_JSON",
      `AI Gateway 回傳非 JSON，HTTP ${response.status}`,
      {
        http_status:
          response.status,

        raw:
          raw.slice(
            0,
            4000,
          ),
      },
    );
  }

  /**
   * HTTP error
   */

  if (!response.ok) {
    const gatewayError =
      isObject(data)
        ? safeString(
            data.error,
          )
        : "";

    throw new AIVAULTRunnerError(
      "AIVAULT_GATEWAY_HTTP_ERROR",
      gatewayError ||
        `AI Gateway HTTP ${response.status}`,
      {
        http_status:
          response.status,

        gateway:
          data,
      },
    );
  }

  /**
   * Gateway explicitly reports failure
   */

  if (
    isObject(data) &&
    data.success === false
  ) {
    throw new AIVAULTRunnerError(
      "AIVAULT_GATEWAY_EXECUTION_FAILED",
      safeString(
        data.error,
        "AI Gateway execution failed.",
      ),
      {
        gateway:
          data,
      },
    );
  }

  /**
   * Content
   */

  const content =
    isObject(data)
      ? data.content
      : undefined;

  if (
    typeof content !==
      "string" ||
    !content.trim()
  ) {
    throw new AIVAULTRunnerError(
      "AIVAULT_GATEWAY_CONTENT_MISSING",
      "AI Gateway 成功但沒有回傳有效 content。",
      {
        gateway:
          data,
      },
    );
  }

  return {
    ...(isObject(data)
      ? data
      : {}),

    content,
  };
}

/**
 * ============================================================
 * AI JSON PARSER
 *
 * Handles:
 *
 * 1. pure JSON
 * 2. ```json ... ```
 * 3. ``` ... ```
 * 4. JSON surrounded by text
 * 5. leading/trailing whitespace
 * 6. BLOCKED responses
 * 7. FAILED responses
 *
 * Never assumes:
 *
 * a.error
 *
 * exists.
 * ============================================================
 */

function cleanAIText(
  content: string,
): string {
  let text =
    content.trim();

  text =
    text.replace(
      /^\uFEFF/,
      "",
    );

  /**
   * Remove opening markdown fence
   */

  text =
    text.replace(
      /^```json\s*/i,
      "",
    );

  text =
    text.replace(
      /^```typescript\s*/i,
      "",
    );

  text =
    text.replace(
      /^```ts\s*/i,
      "",
    );

  text =
    text.replace(
      /^```\s*/i,
      "",
    );

  /**
   * Remove closing fence
   */

  text =
    text.replace(
      /\s*```\s*$/i,
      "",
    );

  return text.trim();
}

function parseAI(
  content: unknown,
): Record<string, unknown> {
  if (
    typeof content !==
      "string" ||
    !content.trim()
  ) {
    throw new AIVAULTRunnerError(
      "AIVAULT_AI_RESPONSE_EMPTY",
      "AI 回應 content 為空。",
    );
  }

  const text =
    cleanAIText(
      content,
    );

  /**
   * Attempt 1:
   * Exact JSON
   */

  try {
    const parsed =
      JSON.parse(text);

    if (
      isObject(parsed)
    ) {
      return parsed;
    }

    throw new AIVAULTRunnerError(
      "AIVAULT_AI_RESPONSE_INVALID_OBJECT",
      "AI JSON 必須是 object。",
      {
        parsed_type:
          Array.isArray(parsed)
            ? "array"
            : typeof parsed,
      },
    );
  } catch (firstError) {
    /**
     * Attempt 2:
     * Extract object from surrounding text.
     */

    const start =
      text.indexOf("{");

    const end =
      text.lastIndexOf("}");

    if (
      start >= 0 &&
      end > start
    ) {
      const extracted =
        text.slice(
          start,
          end + 1,
        );

      try {
        const parsed =
          JSON.parse(
            extracted,
          );

        if (
          isObject(parsed)
        ) {
          return parsed;
        }
      } catch {
        // Continue to controlled parser error.
      }
    }

    throw new AIVAULTRunnerError(
      "AIVAULT_AI_RESPONSE_PARSE_FAILED",
      "AI 回傳內容不是可解析的 JSON。",
      {
        raw:
          text.slice(
            0,
            10000,
          ),

        parser_stage:
          "AI_JSON_PARSE",

        original_error:
          firstError instanceof Error
            ? firstError.message
            : "Unknown JSON parse error.",
      },
    );
  }
}

/**
 * ============================================================
 * NORMALIZE IMPROVEMENTS
 * ============================================================
 */

function normalizeImprovements(
  input: unknown,
): Improvement[] {
  if (
    !Array.isArray(input)
  ) {
    return [];
  }

  return input
    .map(
      (item: unknown) => {
        const value =
          isObject(item)
            ? item
            : {};

        let priority:
          | "HIGH"
          | "MEDIUM"
          | "LOW" =
          "MEDIUM";

        const rawPriority =
          safeString(
            value.priority,
          ).toUpperCase();

        if (
          rawPriority ===
          "HIGH"
        ) {
          priority =
            "HIGH";
        } else if (
          rawPriority ===
          "LOW"
        ) {
          priority =
            "LOW";
        }

        return {
          priority,

          issue:
            safeString(
              value.issue,
            ),

          recommendation:
            safeString(
              value.recommendation,
            ),

          expected_benefit:
            safeString(
              value.expected_benefit,
            ),
        };
      },
    )
    .filter(
      (item) =>
        Boolean(
          item.issue ||
          item.recommendation,
        ),
    );
}

/**
 * ============================================================
 * NORMALIZE FILES
 * ============================================================
 */

function normalizeFiles(
  input: unknown,
): GeneratedFile[] {
  if (
    !Array.isArray(input)
  ) {
    return [];
  }

  return input
    .map(
      (file: unknown) => {
        const value =
          isObject(file)
            ? file
            : {};

        return {
          path:
            safeString(
              value.path,
            ),

          language:
            safeString(
              value.language,
              "typescript",
            ),

          content:
            safeString(
              value.content,
            ),
        };
      },
    )
    .filter(
      (file) =>
        Boolean(
          file.path &&
          file.content,
        ),
    );
}

/**
 * ============================================================
 * NORMALIZE TEST RESULT
 * ============================================================
 */

function normalizeTestResult(
  value: unknown,
): TestResult {
  const data =
    isObject(value)
      ? value
      : {};

  const rawStatus =
    safeString(
      data.status,
      "FAILED",
    ).toUpperCase();

  let status:
    | "PASS"
    | "FAIL"
    | "BLOCKED"
    | "FAILED" =
    "FAILED";

  switch (
    rawStatus
  ) {
    case "PASS":
      status =
        "PASS";
      break;

    case "FAIL":
      status =
        "FAIL";
      break;

    case "BLOCKED":
      status =
        "BLOCKED";
      break;

    default:
      status =
        "FAILED";
  }

  return {
    status,

    summary:
      safeString(
        data.summary,
        "QA 未提供摘要。",
      ),

    issues:
      safeArray(
        data.issues,
      ).map(
        (item) =>
          safeString(item),
      ),

    tests:
      safeArray(
        data.tests,
      ),

    improvement_plan:
      normalizeImprovements(
        data.improvement_plan,
      ),
  };
}

/**
 * ============================================================
 * PROMPTS
 * ============================================================
 */

function buildDeveloperPrompt(
  goal: string,
  task: Task,
): string {
  return `
你是 AIVAULT Autonomous Developer Agent。

Owner Goal:
${goal}

Task:
${JSON.stringify(
  task,
  null,
  2,
)}

你必須遵守：

1. 只產生真實 TypeScript。
2. 不得假裝執行不存在的工具。
3. 不得假裝建立不存在的外部資源。
4. 不得付款。
5. 不得建立第三方帳號。
6. 不得接受第三方條款。
7. 不得做法律承諾。
8. 不得修改 Protected Core。
9. 不得產生 false SUCCESS。
10. 如果任務本身不可安全或不可行，回傳 BLOCKED。
11. BLOCKED 是合法結果，不是 Parser Error。
12. SUCCESS 必須有實際有效 files。
13. 所有欄位都必須使用合法 JSON。

只回傳 JSON。

{
  "status": "SUCCESS | BLOCKED | FAILED",
  "files": [],
  "tests": [],
  "design_summary": "",
  "known_risks": [],
  "improvement_plan": []
}
`;
}

function buildTestPrompt(
  goal: string,
  task: Task,
  files: GeneratedFile[],
  testPlan: unknown[],
): string {
  return `
你是 AIVAULT QA Tester Agent。

Owner Goal:
${goal}

Task:
${JSON.stringify(
  task,
  null,
  2,
)}

Current Files:
${JSON.stringify(
  files,
  null,
  2,
)}

Test Plan:
${JSON.stringify(
  testPlan,
  null,
  2,
)}

請嚴格測試：

1. TypeScript 結構。
2. TypeScript 邏輯。
3. 輸入輸出。
4. 邊界條件。
5. 錯誤處理。
6. 安全性。
7. Task 是否完成。
8. Protected Core 是否被觸碰。
9. 是否存在假成功。
10. 是否存在不可執行卻 SUCCESS。
11. 如果任務本身無法安全執行，可以回傳 BLOCKED。
12. BLOCKED 是合法狀態。

只回傳合法 JSON：

{
  "status": "PASS | FAIL | BLOCKED | FAILED",
  "summary": "",
  "issues": [],
  "tests": [],
  "improvement_plan": []
}
`;
}

function buildRepairPrompt(
  goal: string,
  task: Task,
  files: GeneratedFile[],
  testResult: TestResult,
  attempt: number,
): string {
  return `
你是 AIVAULT Self-Repair Agent。

Owner Goal:
${goal}

Task:
${JSON.stringify(
  task,
  null,
  2,
)}

Repair Attempt:
${attempt}

Current Files:
${JSON.stringify(
  files,
  null,
  2,
)}

QA Result:
${JSON.stringify(
  testResult,
  null,
  2,
)}

請：

1. 找出 Root Cause。
2. 提出 Improvement Plan。
3. 修復真正有問題的 TypeScript。
4. 保留沒有問題的部分。
5. 不得假裝修復成功。
6. 修復後必須重新 QA。
7. 不得修改 Protected Core。
8. 不得付款。
9. 不得建立第三方帳號。
10. 不得法律承諾。
11. 如果無法安全修復，回傳 BLOCKED。
12. 必須回傳合法 JSON。

只回傳：

{
  "status": "REPAIRED | FAILED | BLOCKED",
  "root_cause": "",
  "improvement_plan": [],
  "files": [],
  "changes": [],
  "expected_fix": ""
}
`;
}

/**
 * ============================================================
 * WORKSPACE
 *
 * Runtime only.
 * Persistent DB / Storage is later phase.
 * ============================================================
 */

const workspaceStore =
  new Map<
    string,
    Map<string, GeneratedFile>
  >();

function createWorkspace(): string {
  const id =
    createId(
      "aivault_workspace",
    );

  workspaceStore.set(
    id,
    new Map(),
  );

  return id;
}

function validateWorkspacePath(
  path: string,
): string {
  const normalized =
    safeString(path)
      .replaceAll(
        "\\",
        "/",
      )
      .trim();

  if (!normalized) {
    throw new AIVAULTRunnerError(
      "AIVAULT_FILE_PATH_REQUIRED",
      "File path required.",
    );
  }

  if (
    normalized.startsWith(
      "/",
    )
  ) {
    throw new AIVAULTRunnerError(
      "AIVAULT_UNSAFE_FILE_PATH",
      "Absolute paths are not allowed.",
    );
  }

  if (
    normalized.includes(
      "../",
    ) ||
    normalized.includes(
      "..\\",
    ) ||
    normalized === ".."
  ) {
    throw new AIVAULTRunnerError(
      "AIVAULT_UNSAFE_FILE_PATH",
      "Parent traversal is not allowed.",
    );
  }

  if (
    touchesProtectedCore(
      normalized,
    )
  ) {
    throw new AIVAULTRunnerError(
      "AIVAULT_PROTECTED_CORE_PATH_BLOCKED",
      "Protected Core path modification blocked.",
    );
  }

  return normalized;
}

function writeWorkspaceFile(
  workspaceId: string,
  file: GeneratedFile,
): void {
  const workspace =
    workspaceStore.get(
      workspaceId,
    );

  if (!workspace) {
    throw new AIVAULTRunnerError(
      "AIVAULT_WORKSPACE_NOT_FOUND",
      "Workspace not found.",
    );
  }

  const path =
    validateWorkspacePath(
      file.path,
    );

  workspace.set(
    path,
    {
      path,

      language:
        file.language ||
        "typescript",

      content:
        file.content,
    },
  );
}

function listWorkspaceFiles(
  workspaceId: string,
): GeneratedFile[] {
  const workspace =
    workspaceStore.get(
      workspaceId,
    );

  if (!workspace) {
    throw new AIVAULTRunnerError(
      "AIVAULT_WORKSPACE_NOT_FOUND",
      "Workspace not found.",
    );
  }

  return Array.from(
    workspace.values(),
  );
}

/**
 * ============================================================
 * SAFE AI STAGE
 * ============================================================
 */

async function runAIStage(
  stage:
    | "DEVELOPER"
    | "QA"
    | "REPAIR",
  prompt: string,
) {
  try {
    const gateway =
      await callGateway(
        prompt,
      );

    try {
      const parsed =
        parseAI(
          gateway.content,
        );

      return {
        ok: true as const,
        data: parsed,
      };
    } catch (error) {
      return {
        ok: false as const,

        stage,

        error:
          error instanceof
          AIVAULTRunnerError
            ? error
            : new AIVAULTRunnerError(
                "AIVAULT_AI_RESPONSE_PARSE_FAILED",
                "AI response parse failed.",
              ),
      };
    }
  } catch (error) {
    return {
      ok: false as const,

      stage,

      error:
        error instanceof
        AIVAULTRunnerError
          ? error
          : new AIVAULTRunnerError(
              "AIVAULT_AI_STAGE_FAILED",
              error instanceof Error
                ? error.message
                : "Unknown AI stage error.",
            ),
    };
  }
}

/**
 * ============================================================
 * SAFE OWNER REPORT
 * ============================================================
 */

function buildOwnerReport(
  title: string,
  status: string,
  files: string[],
  tests: unknown[],
  risks: string[],
  improvements: Improvement[],
) {
  return {
    summary:
      status === "SUCCESS"
        ? `Task「${title}」完成。AIVAULT Autonomous Runner 已完成執行與 QA。`
        : status === "BLOCKED"
          ? `Task「${title}」被 AIVAULT Autonomous Runner 安全阻擋，系統沒有假裝成功。`
          : `Task「${title}」未完成，AIVAULT Autonomous Runner 已保留錯誤與 Root Cause。`,

    what_changed:
      files.map(
        (path) =>
          `建立/更新 ${path}`,
      ),

    what_was_tested:
      tests,

    remaining_risks:
      risks,

    recommended_next_actions:
      improvements.map(
        (item) =>
          `[${item.priority}] ${item.recommendation}`,
      ),
  };
}

/**
 * ============================================================
 * EXECUTE TASK
 * ============================================================
 */

async function executeTask(
  goal: string,
  task: Task,
  workspaceId: string,
  executionId: string,
) {
  const taskId =
    task.task_id ||
    createId(
      "aivault_task",
    );

  const title =
    task.title ||
    "Unnamed Task";

  const taskText =
    `${title} ${
      task.description ||
      ""
    }`;

  /**
   * ----------------------------------------------------------
   * PROTECTED CORE
   * ----------------------------------------------------------
   */

  if (
    touchesProtectedCore(
      taskText,
    )
  ) {
    const improvements: Improvement[] = [
      {
        priority:
          "HIGH",

        issue:
          "Protected Core modification requested.",

        recommendation:
          "Require explicit Owner-controlled modification outside Autonomous Runner.",

        expected_benefit:
          "Preserves AIVAULT Core integrity.",
      },
    ];

    return {
      status:
        "BLOCKED",

      task_id:
        taskId,

      title,

      error:
        "AIVAULT_PROTECTED_CORE_MODIFICATION_BLOCKED",

      root_cause:
        "Task attempts to modify an AIVAULT Protected Core system.",

      improvement_plan:
        improvements,

      owner_report:
        buildOwnerReport(
          title,
          "BLOCKED",
          [],
          [],
          [
            "Protected Core was not modified.",
          ],
          improvements,
        ),
    };
  }

  /**
   * ----------------------------------------------------------
   * HIGH RISK
   * ----------------------------------------------------------
   */

  if (
    detectHighRisk(
      taskText,
    )
  ) {
    return {
      status:
        "WAITING_FOR_OWNER",

      task_id:
        taskId,

      title,

      error:
        "AIVAULT_HIGH_RISK_OPERATION_REQUIRES_OWNER_APPROVAL",

      root_cause:
        "High-risk operation detected.",

      owner_report:
        buildOwnerReport(
          title,
          "WAITING_FOR_OWNER",
          [],
          [],
          [
            "High-risk operation detected.",
          ],
          [],
        ),
    };
  }

  /**
   * ----------------------------------------------------------
   * DEVELOPER
   * ----------------------------------------------------------
   */

  const developerStage =
    await runAIStage(
      "DEVELOPER",
      buildDeveloperPrompt(
        goal,
        task,
      ),
    );

  if (
    !developerStage.ok
  ) {
    const error =
      developerStage.error;

    const improvements: Improvement[] = [
      {
        priority:
          "HIGH",

        issue:
          "Developer AI response could not be safely processed.",

        recommendation:
          "Verify AI Gateway response and JSON contract.",

        expected_benefit:
          "Prevents malformed AI responses from crashing the Runner.",
      },
    ];

    return {
      status:
        "FAILED",

      task_id:
        taskId,

      title,

      error:
        error.code,

      message:
        error.message,

      root_cause:
        error.message,

      improvement_plan:
        improvements,

      owner_report:
        buildOwnerReport(
          title,
          "FAILED",
          [],
          [],
          [
            error.message,
          ],
          improvements,
        ),
    };
  }

  const developer =
    developerStage.data;

  const developerStatus =
    safeString(
      developer.status,
      "FAILED",
    ).toUpperCase();

  /**
   * ----------------------------------------------------------
   * DEVELOPER BLOCKED
   *
   * IMPORTANT:
   * BLOCKED is NOT parser failure.
   * ----------------------------------------------------------
   */

  if (
    developerStatus ===
    "BLOCKED"
  ) {
    const improvements =
      normalizeImprovements(
        developer.improvement_plan,
      );

    const risks =
      safeArray(
        developer.known_risks,
      ).map(
        (item) =>
          safeString(item),
      );

    const tests =
      safeArray(
        developer.tests,
      );

    const rootCause =
      safeString(
        developer.reason ||
          developer.root_cause ||
          developer.design_summary,
        "Developer determined task cannot safely execute.",
      );

    return {
      status:
        "BLOCKED",

      task_id:
        taskId,

      title,

      developer,

      error:
        "AIVAULT_TASK_BLOCKED",

      message:
        rootCause,

      root_cause:
        rootCause,

      improvement_plan:
        improvements,

      owner_report:
        buildOwnerReport(
          title,
          "BLOCKED",
          [],
          tests,
          risks,
          improvements,
        ),
    };
  }

  /**
   * ----------------------------------------------------------
   * DEVELOPER FAILED
   * ----------------------------------------------------------
   */

  if (
    developerStatus !==
    "SUCCESS"
  ) {
    const errorMessage =
      safeString(
        developer.error ||
          developer.reason,
        "Unknown developer failure.",
      );

    const improvements: Improvement[] = [
      {
        priority:
          "HIGH",

        issue:
          "Developer did not return SUCCESS.",

        recommendation:
          "Review Developer AI response and task requirements.",

        expected_benefit:
          "Ensures only valid generated work enters QA.",
      },
    ];

    return {
      status:
        "FAILED",

      task_id:
        taskId,

      title,

      error:
        "AIVAULT_DEVELOPER_GENERATION_FAILED",

      message:
        errorMessage,

      root_cause:
        errorMessage,

      developer,

      improvement_plan:
        improvements,

      owner_report:
        buildOwnerReport(
          title,
          "FAILED",
          [],
          [],
          [
            errorMessage,
          ],
          improvements,
        ),
    };
  }

  /**
   * ----------------------------------------------------------
   * FILE VALIDATION
   * ----------------------------------------------------------
   */

  let files =
    normalizeFiles(
      developer.files,
    );

  if (
    files.length === 0
  ) {
    const improvements: Improvement[] = [
      {
        priority:
          "HIGH",

        issue:
          "Developer returned SUCCESS without valid files.",

        recommendation:
          "Require Developer to return valid TypeScript files.",

        expected_benefit:
          "Prevents false SUCCESS.",
      },
    ];

    return {
      status:
        "FAILED",

      task_id:
        taskId,

      title,

      error:
        "AIVAULT_NO_GENERATED_FILES",

      message:
        "Developer returned SUCCESS but no valid files.",

      root_cause:
        "Developer returned SUCCESS without valid files.",

      improvement_plan:
        improvements,

      owner_report:
        buildOwnerReport(
          title,
          "FAILED",
          [],
          [],
          [
            "No generated files.",
          ],
          improvements,
        ),
    };
  }

  /**
   * ----------------------------------------------------------
   * GENERATED CODE PROTECTED CORE CHECK
   * ----------------------------------------------------------
   */

  for (
    const file of files
  ) {
    if (
      touchesProtectedCore(
        `${file.path}\n${file.content}`,
      )
    ) {
      const improvements: Improvement[] = [
        {
          priority:
            "HIGH",

          issue:
            "Generated code references Protected Core.",

          recommendation:
            "Remove Protected Core references from generated code.",

          expected_benefit:
            "Protects AIVAULT Core systems.",
        },
      ];

      return {
        status:
          "BLOCKED",

        task_id:
          taskId,

        title,

        error:
          "AIVAULT_PROTECTED_CORE_GENERATED_CODE_BLOCKED",

        message:
          "Generated code attempted Protected Core access.",

        root_cause:
          "Generated code references a Protected Core system.",

        improvement_plan:
          improvements,

        owner_report:
          buildOwnerReport(
            title,
            "BLOCKED",
            [],
            [],
            [
              "Generated code attempted Protected Core access.",
            ],
            improvements,
          ),
      };
    }
  }

  /**
   * ----------------------------------------------------------
   * WRITE INITIAL FILES
   * ----------------------------------------------------------
   */

  try {
    for (
      const file of files
    ) {
      writeWorkspaceFile(
        workspaceId,
        file,
      );
    }
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Workspace write failed.";

    const code =
      error instanceof
      AIVAULTRunnerError
        ? error.code
        : "AIVAULT_WORKSPACE_WRITE_FAILED";

    return {
      status:
        "FAILED",

      task_id:
        taskId,

      title,

      error:
        code,

      message,

      root_cause:
        message,

      improvement_plan: [
        {
          priority:
            "HIGH",

          issue:
            "Workspace write failed.",

          recommendation:
            "Verify workspace path and write permissions.",

          expected_benefit:
            "Allows generated files to enter QA safely.",
        },
      ],

      owner_report:
        buildOwnerReport(
          title,
          "FAILED",
          [],
          [],
          [
            message,
          ],
          [],
        ),
    };
  }

  /**
   * ----------------------------------------------------------
   * QA / REPAIR
   * ----------------------------------------------------------
   */

  const repairHistory:
    RepairRecord[] = [];

  let improvementPlan =
    normalizeImprovements(
      developer.improvement_plan,
    );

  const testPlan =
    safeArray(
      developer.tests,
    );

  let lastTest:
    TestResult | null =
    null;

  let repairAttempts = 0;

  let finalStatus:
    | "SUCCESS"
    | "FAILED"
    | "BLOCKED" =
    "FAILED";

  for (
    let cycle = 1;
    cycle <=
      MAX_REPAIR_ATTEMPTS + 1;
    cycle++
  ) {
    /**
     * --------------------------------------------------------
     * QA
     * --------------------------------------------------------
     */

    const qaStage =
      await runAIStage(
        "QA",
        buildTestPrompt(
          goal,
          task,
          files,
          testPlan,
        ),
      );

    if (
      !qaStage.ok
    ) {
      const error =
        qaStage.error;

      lastTest = {
        status:
          "FAILED",

        summary:
          error.message,

        issues: [
          error.code,
        ],

        tests: [],

        improvement_plan: [
          {
            priority:
              "HIGH",

            issue:
              "QA AI response could not be parsed.",

            recommendation:
              "Validate the QA JSON contract.",

            expected_benefit:
              "Prevents QA parser failures from escaping as unhandled errors.",
          },
        ],
      };

      improvementPlan.push(
        ...lastTest.improvement_plan,
      );

      if (
        repairAttempts >=
        MAX_REPAIR_ATTEMPTS
      ) {
        finalStatus =
          "FAILED";

        break;
      }

      /**
       * Parser failure consumes one repair attempt.
       */

      repairAttempts++;

      repairHistory.push({
        attempt:
          repairAttempts,

        error:
          error.message,

        root_cause:
          error.message,

        improvement_plan:
          lastTest.improvement_plan.map(
            (item) =>
              item.recommendation,
          ),

        changes: [],

        test_result:
          "QA_RESPONSE_FAILED",
      });

      /**
       * IMPORTANT:
       *
       * Continue to another QA cycle only.
       * Do not claim success.
       */

      continue;
    }

    /**
     * --------------------------------------------------------
     * NORMALIZE QA
     * --------------------------------------------------------
     */

    lastTest =
      normalizeTestResult(
        qaStage.data,
      );

    improvementPlan.push(
      ...lastTest.improvement_plan,
    );

    /**
     * --------------------------------------------------------
     * PASS
     * --------------------------------------------------------
     */

    if (
      lastTest.status ===
      "PASS"
    ) {
      finalStatus =
        "SUCCESS";

      break;
    }

    /**
     * --------------------------------------------------------
     * BLOCKED
     * --------------------------------------------------------
     */

    if (
      lastTest.status ===
      "BLOCKED"
    ) {
      finalStatus =
        "BLOCKED";

      break;
    }

    /**
     * --------------------------------------------------------
     * FAIL
     * --------------------------------------------------------
     */

    if (
      lastTest.status ===
        "FAIL" ||
      lastTest.status ===
        "FAILED"
    ) {
      if (
        repairAttempts >=
        MAX_REPAIR_ATTEMPTS
      ) {
        finalStatus =
          "FAILED";

        break;
      }

      repairAttempts++;

      /**
       * ------------------------------------------------------
       * SELF REPAIR
       * ------------------------------------------------------
       */

      const repairStage =
        await runAIStage(
          "REPAIR",
          buildRepairPrompt(
            goal,
            task,
            files,
            lastTest,
            repairAttempts,
          ),
        );

      if (
        !repairStage.ok
      ) {
        const error =
          repairStage.error;

        repairHistory.push({
          attempt:
            repairAttempts,

          error:
            lastTest.summary,

          root_cause:
            error.message,

          improvement_plan: [
            error.message,
          ],

          changes: [],

          test_result:
            "REPAIR_RESPONSE_FAILED",
        });

        improvementPlan.push({
          priority:
            "HIGH",

          issue:
            error.message,

          recommendation:
            "Repair AI response contract and retry.",

          expected_benefit:
            "Allows Self-Repair to continue safely.",
        });

        if (
          repairAttempts >=
          MAX_REPAIR_ATTEMPTS
        ) {
          finalStatus =
            "FAILED";

          break;
        }

        continue;
      }

      /**
       * ------------------------------------------------------
       * REPAIR RESULT
       * ------------------------------------------------------
       */

      const repair =
        repairStage.data;

      const repairStatus =
        safeString(
          repair.status,
          "FAILED",
        ).toUpperCase();

      const repairImprovements =
        normalizeImprovements(
          repair.improvement_plan,
        );

      improvementPlan.push(
        ...repairImprovements,
      );

      /**
       * ------------------------------------------------------
       * REPAIR BLOCKED
       * ------------------------------------------------------
       */

      if (
        repairStatus ===
        "BLOCKED"
      ) {
        const rootCause =
          safeString(
            repair.root_cause,
            "Repair blocked.",
          );

        repairHistory.push({
          attempt:
            repairAttempts,

          error:
            lastTest.summary,

          root_cause:
            rootCause,

          improvement_plan:
            repairImprovements.map(
              (item) =>
                item.recommendation,
            ),

          changes:
            safeArray(
              repair.changes,
            ).map(
              (item) =>
                safeString(item),
            ),

          test_result:
            "BLOCKED",
        });

        finalStatus =
          "BLOCKED";

        break;
      }

      /**
       * ------------------------------------------------------
       * REPAIR INVALID
       * ------------------------------------------------------
       */

      if (
        repairStatus !==
          "REPAIRED" ||
        !Array.isArray(
          repair.files,
        )
      ) {
        repairHistory.push({
          attempt:
            repairAttempts,

          error:
            lastTest.summary,

          root_cause:
            safeString(
              repair.root_cause,
              "Repair did not return valid files.",
            ),

          improvement_plan:
            repairImprovements.map(
              (item) =>
                item.recommendation,
            ),

          changes:
            safeArray(
              repair.changes,
            ).map(
              (item) =>
                safeString(item),
            ),

          test_result:
            "REPAIR_FAILED",
        });

        if (
          repairAttempts >=
          MAX_REPAIR_ATTEMPTS
        ) {
          finalStatus =
            "FAILED";

          break;
        }

        continue;
      }

      /**
       * ------------------------------------------------------
       * NORMALIZE REPAIRED FILES
       * ------------------------------------------------------
       */

      const repairedFiles =
        normalizeFiles(
          repair.files,
        );

      if (
        repairedFiles.length ===
        0
      ) {
        repairHistory.push({
          attempt:
            repairAttempts,

          error:
            lastTest.summary,

          root_cause:
            "Repair returned no valid files.",

          improvement_plan:
            repairImprovements.map(
              (item) =>
                item.recommendation,
            ),

          changes:
            safeArray(
              repair.changes,
            ).map(
              (item) =>
                safeString(item),
            ),

          test_result:
            "REPAIR_NO_FILES",
        });

        if (
          repairAttempts >=
          MAX_REPAIR_ATTEMPTS
        ) {
          finalStatus =
            "FAILED";

          break;
        }

        continue;
      }

      /**
       * ------------------------------------------------------
       * PROTECTED CORE CHECK AFTER REPAIR
       * ------------------------------------------------------
       */

      let repairBlocked =
        false;

      for (
        const file of repairedFiles
      ) {
        if (
          touchesProtectedCore(
            `${file.path}\n${file.content}`,
          )
        ) {
          repairBlocked =
            true;

          break;
        }
      }

      if (
        repairBlocked
      ) {
        repairHistory.push({
          attempt:
            repairAttempts,

          error:
            lastTest.summary,

          root_cause:
            "Repair generated code touching Protected Core.",

          improvement_plan: [
            "Remove Protected Core references.",
          ],

          changes:
            safeArray(
              repair.changes,
            ).map(
              (item) =>
                safeString(item),
            ),

          test_result:
            "PROTECTED_CORE_BLOCKED",
        });

        finalStatus =
          "BLOCKED";

        break;
      }

      /**
       * ------------------------------------------------------
       * WRITE REPAIRED FILES
       * ------------------------------------------------------
       */

      try {
        for (
          const file of repairedFiles
        ) {
          writeWorkspaceFile(
            workspaceId,
            file,
          );
        }

        files =
          repairedFiles;

        repairHistory.push({
          attempt:
            repairAttempts,

          error:
            lastTest.summary,

          root_cause:
            safeString(
              repair.root_cause,
              "Root cause identified.",
            ),

          improvement_plan:
            repairImprovements.map(
              (item) =>
                `${item.issue}: ${item.recommendation}`,
            ),

          changes:
            safeArray(
              repair.changes,
            ).map(
              (item) =>
                safeString(item),
            ),

          test_result:
            "REPAIRED_AND_RETEST_REQUIRED",
        });
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "Repair write failed.";

        repairHistory.push({
          attempt:
            repairAttempts,

          error:
            lastTest.summary,

          root_cause:
            message,

          improvement_plan: [
            "Verify Autonomous Workspace write permissions.",
          ],

          changes: [],

          test_result:
            "REPAIR_WRITE_FAILED",
        });

        if (
          repairAttempts >=
          MAX_REPAIR_ATTEMPTS
        ) {
          finalStatus =
            "FAILED";

          break;
        }
      }
    }
  }

  /**
   * ----------------------------------------------------------
   * DEDUP IMPROVEMENTS
   * ----------------------------------------------------------
   */

  const uniqueImprovements =
    Array.from(
      new Map(
        improvementPlan.map(
          (item) => [
            `${item.issue}|${item.recommendation}`,
            item,
          ],
        ),
      ).values(),
    );

  /**
   * ----------------------------------------------------------
   * WORKSPACE FILES
   * ----------------------------------------------------------
   */

  const workspaceFiles =
    listWorkspaceFiles(
      workspaceId,
    );

  const filesCreated =
    workspaceFiles.map(
      (file) =>
        file.path,
    );

  /**
   * ----------------------------------------------------------
   * OWNER REPORT
   * ----------------------------------------------------------
   */

  const ownerReport =
    buildOwnerReport(
      title,
      finalStatus,
      filesCreated,
      lastTest?.tests ||
        testPlan,
      lastTest?.issues ||
        [],
      uniqueImprovements,
    );

  /**
   * ----------------------------------------------------------
   * FINAL TASK REPORT
   * ----------------------------------------------------------
   */

  return {
    task_id:
      taskId,

    title,

    report: {
      execution_id:
        executionId,

      status:
        finalStatus,

      files_created:
        filesCreated,

      files_modified:
        repairHistory.length >
        0
          ? filesCreated
          : [],

      tests: {
        total:
          Math.max(
            testPlan.length,
            lastTest?.tests
              ?.length ||
              0,
          ),

        passed:
          finalStatus ===
          "SUCCESS"
            ? Math.max(
                testPlan.length,
                lastTest?.tests
                  ?.length ||
                  0,
              )
            : 0,

        failed:
          finalStatus ===
          "SUCCESS"
            ? 0
            : 1,
      },

      repair: {
        attempts:
          repairAttempts,

        max_attempts:
          MAX_REPAIR_ATTEMPTS,

        history:
          repairHistory,
      },

      improvement_plan:
        uniqueImprovements,

      owner_report:
        ownerReport,

      version: {
        current:
          VERSION,

        next:
          finalStatus ===
          "SUCCESS"
            ? "aivault-autonomous-runner-v0.7.0"
            : null,

        changelog: [
          "AIVAULT-prefixed runner identity",
          "Defensive Gateway handling",
          "Safe AI JSON parsing",
          "BLOCKED JSON support",
          "FAILED JSON support",
          "Missing optional field protection",
          "Developer stage isolation",
          "QA stage isolation",
          "Repair stage isolation",
          "Protected Core enforcement",
          "Safe workspace paths",
          "Root Cause Analysis",
          "Self Repair up to 3 attempts",
          "Repair history",
          "Improvement Plan",
          "Owner Reporting",
          "No false SUCCESS",
          "No unhandled AI parser 500",
          "Structured global error response",
        ],
      },
    },
  };
}

/**
 * ============================================================
 * MAIN RUNNER
 * ============================================================
 */

async function run(
  request: RunnerRequest,
): Promise<Response> {
  /**
   * ----------------------------------------------------------
   * REQUEST VALIDATION
   * ----------------------------------------------------------
   */

  if (
    !request ||
    typeof request !==
      "object"
  ) {
    return json(
      {
        success: false,
        engine: ENGINE,
        display_name:
          DISPLAY_NAME,
        version: VERSION,
        status: "FAILED",
        error:
          "AIVAULT_INVALID_REQUEST",
        message:
          "Request must be a JSON object.",
        root_cause:
          "Invalid request object.",
      },
      400,
    );
  }

  /**
   * ----------------------------------------------------------
   * GOAL
   * ----------------------------------------------------------
   */

  if (
    !request.goal?.trim()
  ) {
    return json(
      {
        success: false,
        engine: ENGINE,
        display_name:
          DISPLAY_NAME,
        version: VERSION,
        status: "FAILED",
        error:
          "AIVAULT_GOAL_REQUIRED",
        message:
          "goal is required.",
        root_cause:
          "Runner request does not contain goal.",
      },
      400,
    );
  }

  /**
   * ----------------------------------------------------------
   * PLAN
   * ----------------------------------------------------------
   */

  if (
    !request.plan
  ) {
    return json(
      {
        success: false,
        engine: ENGINE,
        display_name:
          DISPLAY_NAME,
        version: VERSION,
        status: "FAILED",
        error:
          "AIVAULT_PLAN_REQUIRED",
        message:
          "plan is required.",
        root_cause:
          "Runner request does not contain plan.",
      },
      400,
    );
  }

  /**
   * ----------------------------------------------------------
   * TASKS
   * ----------------------------------------------------------
   */

  const tasks =
    safeArray<Task>(
      request.plan.tasks,
    );

  if (
    tasks.length === 0
  ) {
    return json(
      {
        success: false,
        engine: ENGINE,
        display_name:
          DISPLAY_NAME,
        version: VERSION,
        status: "FAILED",
        error:
          "AIVAULT_NO_TASKS",
        message:
          "plan.tasks is empty.",
        root_cause:
          "No tasks were provided to Autonomous Runner.",
      },
      400,
    );
  }

  /**
   * ----------------------------------------------------------
   * EXECUTION
   * ----------------------------------------------------------
   */

  const executionId =
    request.execution_id ||
    createId(
      "aivault_autonomous",
    );

  const workspaceId =
    createWorkspace();

  const taskReports:
    any[] = [];

  let overallStatus:
    | "SUCCESS"
    | "FAILED"
    | "BLOCKED"
    | "WAITING_FOR_OWNER" =
    "SUCCESS";

  /**
   * ----------------------------------------------------------
   * TASK LOOP
   * ----------------------------------------------------------
   */

  for (
    const task of tasks
  ) {
    let result: any;

    try {
      result =
        await executeTask(
          request.goal,
          task,
          workspaceId,
          executionId,
        );
    } catch (error) {
      /**
       * CRITICAL GLOBAL TASK SAFETY NET
       */

      const message =
        error instanceof Error
          ? error.message
          : "Unknown execution error.";

      const code =
        error instanceof
        AIVAULTRunnerError
          ? error.code
          : "AIVAULT_TASK_EXECUTION_UNHANDLED_ERROR";

      result = {
        status:
          "FAILED",

        task_id:
          task.task_id ||
          createId(
            "aivault_task",
          ),

        title:
          task.title ||
          "Unnamed Task",

        error:
          code,

        message,

        root_cause:
          message,

        improvement_plan: [
          {
            priority:
              "HIGH",

            issue:
              "Unhandled task exception was intercepted.",

            recommendation:
              "Inspect the recorded Root Cause before retrying.",

            expected_benefit:
              "Prevents unhandled exceptions from escaping the Runner.",
          },
        ],

        owner_report:
          buildOwnerReport(
            task.title ||
              "Unnamed Task",
            "FAILED",
            [],
            [],
            [
              message,
            ],
            [],
          ),
      };
    }

    taskReports.push(
      result,
    );

    /**
     * IMPORTANT:
     *
     * Never read:
     *
     * result.error.foo
     *
     * without checking result.
     */

    const status =
      safeString(
        result?.report?.status ||
          result?.status,
        "FAILED",
      ).toUpperCase();

    if (
      status ===
      "BLOCKED"
    ) {
      overallStatus =
        "BLOCKED";

      break;
    }

    if (
      status ===
      "WAITING_FOR_OWNER"
    ) {
      overallStatus =
        "WAITING_FOR_OWNER";

      break;
    }

    if (
      status ===
      "FAILED"
    ) {
      overallStatus =
        "FAILED";

      break;
    }
  }

  /**
   * ----------------------------------------------------------
   * COUNTS
   * ----------------------------------------------------------
   */

  const successfulTasks =
    taskReports.filter(
      (item) =>
        safeString(
          item?.report?.status,
        ).toUpperCase() ===
        "SUCCESS",
    ).length;

  const failedTasks =
    taskReports.filter(
      (item) => {
        const status =
          safeString(
            item?.report?.status ||
              item?.status,
            "FAILED",
          ).toUpperCase();

        return (
          status ===
            "FAILED" ||
          status ===
            "BLOCKED"
        );
      },
    ).length;

  const reports =
    taskReports
      .map(
        (item) =>
          item?.report,
      )
      .filter(
        (item) =>
          Boolean(item),
      );

  /**
   * ----------------------------------------------------------
   * REPAIR COUNT
   * ----------------------------------------------------------
   */

  const totalRepairAttempts =
    reports.reduce(
      (
        total: number,
        report: any,
      ) =>
        total +
        Number(
          report?.repair
            ?.attempts ||
            0,
        ),
      0,
    );

  /**
   * ----------------------------------------------------------
   * WORKSPACE
   * ----------------------------------------------------------
   */

  const filesCreated =
    listWorkspaceFiles(
      workspaceId,
    ).map(
      (file) =>
        file.path,
    );

  /**
   * ----------------------------------------------------------
   * FINAL RESPONSE
   * ----------------------------------------------------------
   */

  return json(
    {
      success:
        overallStatus ===
        "SUCCESS",

      engine:
        ENGINE,

      display_name:
        DISPLAY_NAME,

      version:
        VERSION,

      execution: {
        execution_id:
          executionId,

        owner_id:
          request.owner_id ||
          null,

        goal:
          request.goal,

        status:
          overallStatus,

        total_tasks:
          tasks.length,

        completed_tasks:
          successfulTasks,

        failed_tasks:
          failedTasks,

        workspace_id:
          workspaceId,
      },

      autonomous_execution: {
        code_generation:
          true,

        typescript_write:
          true,

        testing:
          true,

        root_cause_analysis:
          true,

        self_repair:
          true,

        improvement_plan:
          true,

        owner_reporting:
          true,

        max_repair_attempts:
          MAX_REPAIR_ATTEMPTS,

        actual_repair_attempts:
          totalRepairAttempts,
      },

      task_results:
        taskReports,

      workspace: {
        workspace_id:
          workspaceId,

        isolated:
          true,

        writable:
          true,

        persistent:
          false,

        persistence_note:
          "AIVAULT v0.6.2 runtime workspace; persistent Supabase Storage/Database remains a later phase.",

        files:
          filesCreated,
      },

      protected_core:
        getProtectedCore(),

      lifecycle: {
        plan_received:
          true,

        execution_started:
          true,

        execution_finished:
          true,

        tested:
          true,

        repaired:
          totalRepairAttempts >
          0,

        owner_approval_required:
          overallStatus ===
          "WAITING_FOR_OWNER",
      },

      next_state:
        overallStatus ===
        "SUCCESS"
          ? "READY_FOR_VERSIONING"
          : overallStatus ===
              "WAITING_FOR_OWNER"
            ? "WAITING_FOR_OWNER"
            : overallStatus ===
                "BLOCKED"
              ? "BLOCKED"
              : "REPAIR_EXHAUSTED",

      owner_reports:
        reports.map(
          (
            report: any,
          ) =>
            report.owner_report ||
            null,
        ),

      improvement_plans:
        reports.map(
          (
            report: any,
          ) =>
            report.improvement_plan ||
            [],
        ),

      message:
        overallStatus ===
        "SUCCESS"
          ? "AIVAULT Autonomous Runner completed the controlled execution cycle successfully."
          : overallStatus ===
              "BLOCKED"
            ? "AIVAULT Autonomous Runner completed the controlled execution cycle without false SUCCESS and correctly BLOCKED the task."
            : overallStatus ===
                "WAITING_FOR_OWNER"
              ? "AIVAULT Autonomous Runner stopped safely and is waiting for Owner approval."
              : "AIVAULT Autonomous Runner completed the controlled execution cycle without false SUCCESS and returned a controlled failure report.",

      error:
        overallStatus ===
        "SUCCESS"
          ? null
          : overallStatus ===
              "BLOCKED"
            ? "AIVAULT_TASK_BLOCKED"
            : overallStatus ===
                "WAITING_FOR_OWNER"
              ? "AIVAULT_OWNER_APPROVAL_REQUIRED"
              : "AIVAULT_RUNNER_EXECUTION_FAILED",
    },
  );
}

/**
 * ============================================================
 * HTTP
 * ============================================================
 */

Deno.serve(
  async (
    req: Request,
  ): Promise<Response> => {
    /**
     * --------------------------------------------------------
     * CORS
     * --------------------------------------------------------
     */

    if (
      req.method ===
      "OPTIONS"
    ) {
      return new Response(
        "ok",
        {
          status: 200,
          headers:
            corsHeaders,
        },
      );
    }

    /**
     * --------------------------------------------------------
     * METHOD
     * --------------------------------------------------------
     */

    if (
      req.method !==
      "POST"
    ) {
      return json(
        {
          success: false,

          engine:
            ENGINE,

          display_name:
            DISPLAY_NAME,

          version:
            VERSION,

          status:
            "FAILED",

          error:
            "AIVAULT_METHOD_NOT_ALLOWED",

          message:
            "Only POST is allowed.",

          root_cause:
            "Invalid HTTP method.",
        },
        405,
      );
    }

    try {
      /**
       * ------------------------------------------------------
       * CONTENT TYPE
       * ------------------------------------------------------
       */

      const contentType =
        req.headers.get(
          "content-type",
        ) || "";

      if (
        !contentType
          .toLowerCase()
          .includes(
            "application/json",
          )
      ) {
        return json(
          {
            success: false,

            engine:
              ENGINE,

            display_name:
              DISPLAY_NAME,

            version:
              VERSION,

            status:
              "FAILED",

            error:
              "AIVAULT_INVALID_CONTENT_TYPE",

            message:
              "Content-Type must be application/json.",

            root_cause:
              "Invalid request content type.",
          },
          400,
        );
      }

      /**
       * ------------------------------------------------------
       * BODY
       * ------------------------------------------------------
       */

      let body: unknown;

      try {
        body =
          await req.json();
      } catch (error) {
        return json(
          {
            success: false,

            engine:
              ENGINE,

            display_name:
              DISPLAY_NAME,

            version:
              VERSION,

            status:
              "FAILED",

            error:
              "AIVAULT_INVALID_JSON_BODY",

            message:
              "Request body is not valid JSON.",

            root_cause:
              error instanceof Error
                ? error.message
                : "Invalid JSON body.",
          },
          400,
        );
      }

      /**
       * ------------------------------------------------------
       * RUN
       * ------------------------------------------------------
       */

      return await run(
        body as RunnerRequest,
      );
    } catch (error) {
      /**
       * ======================================================
       * FINAL GLOBAL SAFETY NET
       *
       * NOTHING ESCAPES.
       *
       * Most importantly:
       *
       * error is ALWAYS PRESENT.
       * message is ALWAYS PRESENT.
       * root_cause is ALWAYS PRESENT.
       *
       * This directly addresses:
       *
       * undefined is not an object
       * (evaluating 'a.error')
       *
       * ======================================================
       */

      console.error(
        "AIVAULT Autonomous Runner Global Error:",
        error,
      );

      const isRunnerError =
        error instanceof
        AIVAULTRunnerError;

      const errorCode =
        isRunnerError
          ? error.code
          : "AIVAULT_AUTONOMOUS_RUNNER_UNHANDLED_ERROR";

      const errorMessage =
        error instanceof Error
          ? error.message
          : "Unknown error.";

      return json(
        {
          success:
            false,

          engine:
            ENGINE,

          display_name:
            DISPLAY_NAME,

          version:
            VERSION,

          status:
            "FAILED",

          error:
            errorCode,

          message:
            errorMessage,

          root_cause:
            errorMessage,

          details:
            isRunnerError
              ? error.details
              : null,

          protected_core:
            getProtectedCore(),

          lifecycle: {
            execution_finished:
              false,

            false_success_prevented:
              true,
          },

          owner_report: {
            summary:
              "AIVAULT Autonomous Runner intercepted an unhandled exception and prevented false SUCCESS.",

            what_changed:
              [],

            what_was_tested:
              [],

            remaining_risks:
              [
                errorMessage,
              ],

            recommended_next_actions:
              [
                "Inspect error, message and root_cause before retrying.",
              ],
          },

          improvement_plan: [
            {
              priority:
                "HIGH",

              issue:
                errorMessage,

              recommendation:
                "Inspect the recorded Root Cause and repair the responsible stage.",

              expected_benefit:
                "Prevents repeated unhandled Runner exceptions.",
            },
          ],
        },
        500,
      );
    }
  },
);