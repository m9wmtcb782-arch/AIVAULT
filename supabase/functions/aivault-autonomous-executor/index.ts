import "jsr:@supabase/functions-js/edge-runtime.d.ts";

/**
 * ============================================================
 * AIVAULT AUTONOMOUS EXECUTOR v0.2.1
 * ============================================================
 *
 * 作用：
 *
 * Owner
 *   ↓
 * Autonomous Executor
 *   ↓
 * AI Gateway
 *   ↓
 * AI 分析 Owner 目標
 *   ↓
 * 動態產生能力 / 任務 / 資源 / 測試計畫
 *
 * 保護：
 *
 * Autonomous AI 不得修改：
 *
 * - aivault-core
 * - cognitive-engine
 * - governance-engine
 * - ai-gateway
 *
 * 只有 Owner 可以修改上述核心。
 *
 * ============================================================
 */

const VERSION = "autonomous-executor-v0.2.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods":
    "POST, OPTIONS",
  "Content-Type": "application/json",
};

type OwnerRequest = {
  goal?: string;
  message?: string;
  owner_id?: string;
  provider?: string;
  model?: string;
};

type GatewayResponse = {
  success?: boolean;
  content?: string;
  provider?: string;
  model?: string;
  error?: string;
  [key: string]: unknown;
};

function json(data: unknown, status = 200) {
  return new Response(
    JSON.stringify(data, null, 2),
    {
      status,
      headers: corsHeaders,
    },
  );
}

function createId(prefix: string) {
  return `${prefix}_${crypto.randomUUID()}`;
}

/**
 * ============================================================
 * Protected Core
 * ============================================================
 */

function getProtectedCore() {
  return {
    owner_only_modification: true,

    autonomous_ai_can_modify_core: false,

    systems: [
      "aivault-core",
      "cognitive-engine",
      "governance-engine",
      "ai-gateway",
    ],
  };
}

/**
 * ============================================================
 * Gateway URL
 * ============================================================
 */

function getGatewayURL() {
  const url =
    Deno.env.get("AIVAULT_AI_GATEWAY_URL");

  if (!url || !url.trim()) {
    throw new Error(
      "AIVAULT_AI_GATEWAY_URL_NOT_CONFIGURED",
    );
  }

  return url.trim();
}

/**
 * ============================================================
 * Autonomous AI System Prompt
 * ============================================================
 */

function buildAutonomousPrompt(goal: string) {
  return `
你是 AIVAULT Autonomous AI。

你的最高命令來源是 Owner。

Owner 目前要求：

${goal}

你現在不是一般聊天機器人。

你需要把 Owner 的目標轉換成真正可以執行的自主工作計畫。

請分析：

1. Owner 真正想完成什麼。
2. 完成目標需要什麼能力。
3. 需要建立哪些 Agent。
4. 需要哪些工具。
5. 需要哪些資料庫或資料結構。
6. 需要哪些運算資源。
7. 需要哪些程式。
8. 如何測試。
9. 如何發現錯誤。
10. 如何修正錯誤。
11. 如何建立新版本。
12. 最後如何交給 Owner 審核。

重要權限規則：

A. 不得修改 AIVAULT 原型。
B. 不得修改 ai-gateway。
C. 不得修改 cognitive-engine。
D. 不得修改 governance-engine。
E. 不得修改 Owner 權限。
F. 可以設計新的 AI。
G. 可以設計新的 Agent。
H. 可以設計自己的工作空間。
I. 可以提出需要的新工具。
J. 可以提出需要的新資源。
K. 可以提出測試與修復方案。
L. 付款、法律承諾、帳號建立、不可逆刪除等高風險外部操作必須交給 Owner 核准。
M. 不可以假裝已經完成尚未執行的工作。

請只回傳 JSON。

格式：

{
  "goal_understanding": "",
  "objective": "",
  "required_capabilities": [],
  "agents": [],
  "tools": [],
  "resources": [],
  "tasks": [],
  "testing_strategy": [],
  "repair_strategy": [],
  "success_conditions": [],
  "owner_approval_required": [],
  "risks": []
}

tasks 中每一項：

{
  "title": "",
  "description": "",
  "priority": "HIGH",
  "requires_tool": false
}
`;
}

/**
 * ============================================================
 * Call AI Gateway
 * ============================================================
 */

async function callGateway(
  goal: string,
  provider?: string,
  model?: string,
): Promise<GatewayResponse> {

  const gatewayURL =
    getGatewayURL();

  const payload: Record<string, unknown> = {
    message:
      buildAutonomousPrompt(goal),
  };

  if (provider) {
    payload.provider = provider;
  }

  if (model) {
    payload.model = model;
  }

  const response = await fetch(
    gatewayURL,
    {
      method: "POST",

      headers: {
        "Content-Type":
          "application/json",
      },

      body:
        JSON.stringify(payload),
    },
  );

  const raw =
    await response.text();

  let result:
    GatewayResponse;

  try {
    result =
      JSON.parse(raw);
  } catch {
    throw new Error(
      `AI_GATEWAY_INVALID_JSON_RESPONSE: ${raw.slice(
        0,
        1000,
      )}`,
    );
  }

  if (!response.ok) {
    throw new Error(
      `AI_GATEWAY_HTTP_${response.status}: ${
        result.error ||
        raw
      }`,
    );
  }

  if (
    result.success === false
  ) {
    throw new Error(
      `AI_GATEWAY_FAILED: ${
        result.error ||
        "Unknown Gateway error"
      }`,
    );
  }

  if (
    !result.content
  ) {
    throw new Error(
      "AI_GATEWAY_EMPTY_CONTENT",
    );
  }

  return result;
}

/**
 * ============================================================
 * Parse AI Plan
 * ============================================================
 */

function parsePlan(
  content: string,
) {
  let text =
    content.trim();

  if (
    text.startsWith(
      "```",
    )
  ) {
    text =
      text
        .replace(
          /^```json\s*/i,
          "",
        )
        .replace(
          /^```\s*/i,
          "",
        )
        .replace(
          /\s*```$/,
          "",
        )
        .trim();
  }

  try {
    return JSON.parse(
      text,
    );
  } catch {
    const start =
      text.indexOf(
        "{",
      );

    const end =
      text.lastIndexOf(
        "}",
      );

    if (
      start >= 0 &&
      end > start
    ) {
      try {
        return JSON.parse(
          text.slice(
            start,
            end + 1,
          ),
        );
      } catch {
        // fallback
      }
    }
  }

  return {
    goal_understanding:
      text,

    objective:
      "AI returned a non-JSON planning response.",

    required_capabilities:
      [],

    agents:
      [],

    tools:
      [],

    resources:
      [],

    tasks:
      [],

    testing_strategy:
      [],

    repair_strategy:
      [],

    success_conditions:
      [],

    owner_approval_required:
      [],

    risks:
      [],

    parse_warning:
      true,
  };
}

/**
 * ============================================================
 * Normalize Tasks
 * ============================================================
 */

function normalizeTasks(
  tasks: unknown,
) {
  if (
    !Array.isArray(tasks)
  ) {
    return [];
  }

  return tasks.map(
    (
      task: unknown,
      index,
    ) => {

      const item =
        typeof task ===
        "object" &&
        task !== null
          ? task as Record<
              string,
              unknown
            >
          : {};

      return {
        task_id:
          createId(
            "task",
          ),

        sequence:
          index + 1,

        title:
          String(
            item.title ||
              `Autonomous Task ${
                index + 1
              }`,
          ),

        description:
          String(
            item.description ||
              "",
          ),

        priority:
          String(
            item.priority ||
              "MEDIUM",
          ),

        requires_tool:
          item.requires_tool ===
          true,

        status:
          "PLANNED",
      };
    },
  );
}

/**
 * ============================================================
 * Execute
 * ============================================================
 */

async function execute(
  request: OwnerRequest,
) {
  const goal =
    (
      request.goal ||
      request.message ||
      ""
    ).trim();

  if (!goal) {
    return json(
      {
        success: false,

        error:
          "GOAL_REQUIRED",

        message:
          "Owner goal is required.",
      },
      400,
    );
  }

  const executionId =
    createId(
      "autonomous",
    );

  const workspaceId =
    createId(
      "workspace",
    );

  let gateway:
    GatewayResponse;

  try {

    gateway =
      await callGateway(
        goal,
        request.provider,
        request.model,
      );

  } catch (
    error
  ) {

    console.error(
      "Gateway error:",
      error,
    );

    return json(
      {
        success: false,

        error:
          "AI_GATEWAY_EXECUTION_FAILED",

        message:
          error instanceof
          Error
            ? error.message
            : "Unknown Gateway error",

        execution_id:
          executionId,

        autonomous_core:
          {
            version:
              VERSION,

            status:
              "BLOCKED",
          },

        protected_core:
          getProtectedCore(),
      },
      502,
    );
  }

  const plan =
    parsePlan(
      gateway.content!,
    );

  const tasks =
    normalizeTasks(
      plan.tasks,
    );

  return json(
    {
      success: true,

      engine:
        "AIVAULT_AUTONOMOUS_EXECUTOR",

      version:
        VERSION,

      execution:
        {
          execution_id:
            executionId,

          owner_id:
            request.owner_id ||
            null,

          goal,

          status:
            "PLANNED",
        },

      autonomous_ai:
        {
          id:
            createId(
              "ai",
            ),

          type:
            "GENERAL_AUTONOMOUS_AI",

          version:
            "0.2.1",

          owner_control:
            true,

          capabilities:
            [
              "goal_analysis",
              "dynamic_planning",
              "agent_creation",
              "tool_discovery",
              "resource_discovery",
              "code_generation",
              "testing",
              "error_detection",
              "repair",
              "self_iteration",
              "versioning",
              "owner_reporting",
            ],
        },

      workspace:
        {
          workspace_id:
            workspaceId,

          isolated:
            true,

          writable:
            true,

          protected_core:
            "READ_AND_CALL_ONLY",
        },

      reasoning:
        {
          provider:
            gateway.provider ||
            null,

          model:
            gateway.model ||
            null,

          goal_understanding:
            plan.goal_understanding ||
            null,

          objective:
            plan.objective ||
            null,
        },

      plan:
        {
          required_capabilities:
            Array.isArray(
              plan.required_capabilities,
            )
              ? plan.required_capabilities
              : [],

          agents:
            Array.isArray(
              plan.agents,
            )
              ? plan.agents
              : [],

          tools:
            Array.isArray(
              plan.tools,
            )
              ? plan.tools
              : [],

          resources:
            Array.isArray(
              plan.resources,
            )
              ? plan.resources
              : [],

          tasks,

          testing_strategy:
            Array.isArray(
              plan.testing_strategy,
            )
              ? plan.testing_strategy
              : [],

          repair_strategy:
            Array.isArray(
              plan.repair_strategy,
            )
              ? plan.repair_strategy
              : [],

          success_conditions:
            Array.isArray(
              plan.success_conditions,
            )
              ? plan.success_conditions
              : [],

          owner_approval_required:
            Array.isArray(
              plan.owner_approval_required,
            )
              ? plan.owner_approval_required
              : [],

          risks:
            Array.isArray(
              plan.risks,
            )
              ? plan.risks
              : [],
        },

      protected_core:
        getProtectedCore(),

      lifecycle:
        {
          created:
            true,

          planned:
            true,

          executing:
            false,

          tested:
            false,

          approved:
            false,

          deployed:
            false,
        },

      next_state:
        "READY_FOR_AUTONOMOUS_EXECUTION",

      message:
        "Autonomous AI generated a dynamic execution plan through the existing AIVAULT AI Gateway.",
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
    req,
  ) => {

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

    if (
      req.method !==
      "POST"
    ) {
      return json(
        {
          success: false,
          error:
            "METHOD_NOT_ALLOWED",
        },
        405,
      );
    }

    try {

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
            error:
              "INVALID_CONTENT_TYPE",
          },
          400,
        );
      }

      const raw =
        await req.text();

      if (
        !raw.trim()
      ) {
        return json(
          {
            success: false,
            error:
              "EMPTY_BODY",
          },
          400,
        );
      }

      let body:
        OwnerRequest;

      try {

        body =
          JSON.parse(
            raw,
          );

      } catch {

        return json(
          {
            success: false,

            error:
              "INVALID_JSON",

            message:
              "Request body must be valid JSON.",
          },
          400,
        );
      }

      return await execute(
        body,
      );

    } catch (
      error
    ) {

      console.error(
        "Autonomous Executor fatal error:",
        error,
      );

      return json(
        {
          success: false,

          error:
            "AUTONOMOUS_EXECUTOR_ERROR",

          message:
            error instanceof
            Error
              ? error.message
              : "Unknown error",
        },
        500,
      );
    }
  },
);