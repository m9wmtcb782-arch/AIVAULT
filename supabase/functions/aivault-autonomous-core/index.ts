import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const VERSION = "autonomous-v0.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

type OwnerRequest = {
  message?: string;
  goal?: string;
  owner_id?: string | null;
};

type AutonomousTask = {
  id: string;
  title: string;
  status: "PENDING" | "READY";
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: corsHeaders,
  });
}

function createId(prefix: string) {
  return `${prefix}_${crypto.randomUUID()}`;
}

function buildPlan(goal: string): AutonomousTask[] {
  return [
    {
      id: createId("task"),
      title: `分析目標：${goal}`,
      status: "READY",
    },
    {
      id: createId("task"),
      title: "建立 AI 系統需求與能力定義",
      status: "PENDING",
    },
    {
      id: createId("task"),
      title: "建立 AI Agent 架構",
      status: "PENDING",
    },
    {
      id: createId("task"),
      title: "建立工作環境與執行規格",
      status: "PENDING",
    },
    {
      id: createId("task"),
      title: "執行測試與驗證",
      status: "PENDING",
    },
    {
      id: createId("task"),
      title: "產生第一個可運作版本",
      status: "PENDING",
    },
  ];
}

function detectRequestedAI(goal: string) {
  const text = goal.toLowerCase();

  if (
    text.includes("影片") ||
    text.includes("video") ||
    text.includes("影像")
  ) {
    return {
      type: "AI_VIDEO",
      name: "AIVAULT Video AI",
    };
  }

  if (
    text.includes("3d") ||
    text.includes("3d ai") ||
    text.includes("三維")
  ) {
    return {
      type: "AI_3D",
      name: "AIVAULT 3D AI",
    };
  }

  if (
    text.includes("研究") ||
    text.includes("research") ||
    text.includes("分析")
  ) {
    return {
      type: "AI_RESEARCH",
      name: "AIVAULT Research AI",
    };
  }

  return {
    type: "AI_GENERAL",
    name: "AIVAULT Autonomous AI",
  };
}

function buildAIPrototype(goal: string) {
  const ai = detectRequestedAI(goal);

  return {
    ai_id: createId("ai"),
    name: ai.name,
    type: ai.type,
    version: "0.1.0",
    status: "PROTOTYPE",
    owner_control: true,

    permissions: {
      modify_aivault_core: false,
      modify_existing_verified_systems: false,
      create_agents: true,
      modify_own_code: true,
      run_tests: true,
      create_versions: true,
      use_authorized_tools: true,
      external_account_actions_require_owner_approval: true,
      financial_actions_require_owner_approval: true,
      legal_commitments_require_owner_approval: true,
      destructive_actions_require_owner_approval: true,
    },

    goal,

    capabilities: [
      "goal_analysis",
      "task_planning",
      "agent_creation",
      "code_generation",
      "testing",
      "error_detection",
      "self_iteration",
      "versioning",
      "owner_reporting",
    ],

    protected_systems: [
      "ai-gateway",
      "cognitive-engine",
      "governance-engine",
      "aivault-core",
    ],

    workspace: {
      workspace_id: createId("workspace"),
      isolated: true,
      writable: true,
      prototype_only: true,
    },

    lifecycle: {
      created: true,
      tested: false,
      approved: false,
      deployed: false,
    },
  };
}

async function executeAutonomousCore(request: OwnerRequest) {
  const goal = (request.goal || request.message || "").trim();

  if (!goal) {
    return json(
      {
        success: false,
        error: "GOAL_REQUIRED",
        message: "請提供 Owner 要求建立或執行的目標。",
      },
      400,
    );
  }

  const executionId = createId("autonomous");
  const plan = buildPlan(goal);
  const aiPrototype = buildAIPrototype(goal);

  return json({
    success: true,

    engine: "AIVAULT_AUTONOMOUS_CORE",
    version: VERSION,

    execution_id: executionId,

    owner: {
      id: request.owner_id ?? null,
      command: goal,
      owner_first: true,
    },

    autonomous_core: {
      observation: true,
      planning: true,
      execution: true,
      testing: true,
      error_recovery: true,
      self_iteration: true,
      versioning: true,
    },

    protected_core: {
      immutable_to_autonomous_ai: true,
      owner_only_modification: true,
      systems: [
        "aivault-core",
        "cognitive-engine",
        "governance-engine",
        "ai-gateway",
      ],
    },

    created_ai: aiPrototype,

    plan: {
      total_tasks: plan.length,
      tasks: plan,
    },

    current_state: {
      status: "PROTOTYPE_CREATED",
      next_action: "OWNER_APPROVAL_REQUIRED",
    },

    message:
      "Autonomous AI prototype created successfully. Existing verified AIVAULT core systems were not modified.",
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", {
      status: 200,
      headers: corsHeaders,
    });
  }

  if (req.method !== "POST") {
    return json(
      {
        success: false,
        error: "METHOD_NOT_ALLOWED",
        message: "Only POST is supported.",
      },
      405,
    );
  }

  try {
    const contentType = req.headers.get("content-type") || "";

    if (!contentType.toLowerCase().includes("application/json")) {
      return json(
        {
          success: false,
          error: "INVALID_CONTENT_TYPE",
          message: "Content-Type must be application/json.",
        },
        400,
      );
    }

    const rawBody = await req.text();

    if (!rawBody.trim()) {
      return json(
        {
          success: false,
          error: "EMPTY_BODY",
          message: "Request body cannot be empty.",
        },
        400,
      );
    }

    let body: OwnerRequest;

    try {
      body = JSON.parse(rawBody);
    } catch {
      return json(
        {
          success: false,
          error: "INVALID_JSON",
          message: "Request body must be valid JSON.",
        },
        400,
      );
    }

    return await executeAutonomousCore(body);
  } catch (error) {
    console.error("AIVAULT Autonomous Core error:", error);

    return json(
      {
        success: false,
        error: "AUTONOMOUS_CORE_ERROR",
        message:
          error instanceof Error
            ? error.message
            : "Unknown Autonomous Core error.",
      },
      500,
    );
  }
});