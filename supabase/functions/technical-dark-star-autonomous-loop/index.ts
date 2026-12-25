import "jsr:@supabase/functions-js/edge-runtime.d.ts";

/**
 * AIVAULT Technical Dark Star Autonomous Loop
 *
 * Version: 3.2.2
 *
 * Autonomous flow:
 *
 * Identity
 *   ↓
 * Learning Retrieval
 *   ↓
 * Task Creation
 *   ↓
 * Run Initialization
 *   ↓
 * AI Gateway
 *   ↓
 * Artifact
 *   ↓
 * Sandbox Verification
 *   ↓
 * Failure Learning
 *   ↓
 * Repair / Retry
 *   ↓
 * Success Learning
 *   ↓
 * Completed
 *
 * IMPORTANT:
 * - Does not modify Technical Dark Star
 * - Does not modify existing Sandbox
 * - Does not use x-aivault-internal
 * - Uses SUPABASE_SERVICE_ROLE_KEY for internal Supabase calls
 */

const VERSION = "3.2.2";
const SERVICE = "technical-dark-star-autonomous-loop";

const FUNCTION_BASE = "/functions/v1";

const TECHNICAL_DARK_STAR =
  "technical-dark-star";

const SANDBOX_FUNCTION =
  "technical-dark-star-sandbox";

const MAX_RETRIES = 3;

const MEMORY_TABLE =
  "dark_star_learning_memory";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods":
    "GET, POST, OPTIONS",
  "Content-Type":
    "application/json; charset=utf-8",
};


/* =========================================================
   JSON
========================================================= */

function json(
  data: unknown,
  status = 200,
): Response {
  return new Response(
    JSON.stringify(data, null, 2),
    {
      status,
      headers: CORS_HEADERS,
    },
  );
}


/* =========================================================
   SUPABASE CONFIG
========================================================= */

function getSupabaseUrl(): string {
  return (
    Deno.env.get("SUPABASE_URL") ?? ""
  ).replace(/\/+$/, "");
}


function getServiceRoleKey(): string {
  return (
    Deno.env.get(
      "SUPABASE_SERVICE_ROLE_KEY",
    ) ?? ""
  );
}


function databaseConfigured(): boolean {
  return Boolean(
    getSupabaseUrl() &&
    getServiceRoleKey(),
  );
}


/* =========================================================
   SUPABASE INTERNAL HEADERS
========================================================= */

function supabaseFunctionHeaders(): Headers {
  const key =
    getServiceRoleKey();

  if (!key) {
    throw new Error(
      "SUPABASE_SERVICE_ROLE_KEY is missing.",
    );
  }

  const headers =
    new Headers();

  headers.set(
    "Content-Type",
    "application/json",
  );

  headers.set(
    "apikey",
    key,
  );

  headers.set(
    "Authorization",
    `Bearer ${key}`,
  );

  return headers;
}


/* =========================================================
   ERROR HANDLING
========================================================= */

function errorMessage(
  error: unknown,
): string {

  if (
    error &&
    typeof error === "object"
  ) {
    const obj =
      error as Record<string, unknown>;

    if (
      typeof obj.message === "string"
    ) {
      return obj.message;
    }

    if (
      typeof obj.error === "string"
    ) {
      return obj.error;
    }
  }

  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}


async function readResponseBody(
  response: Response,
): Promise<unknown> {

  const text =
    await response.text();

  if (!text) {
    return null;
  }

  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}


function extractRemoteError(
  body: unknown,
): string {

  if (
    body &&
    typeof body === "object"
  ) {
    const obj =
      body as Record<string, unknown>;

    if (
      typeof obj.error === "string"
    ) {
      return obj.error;
    }

    if (
      typeof obj.message === "string"
    ) {
      return obj.message;
    }

    if (
      typeof obj.details === "string"
    ) {
      return obj.details;
    }
  }

  if (
    typeof body === "string"
  ) {
    return body;
  }

  return "Remote function returned an unknown error.";
}


/* =========================================================
   CALL SUPABASE FUNCTION
========================================================= */

async function callSupabaseFunction(
  functionName: string,
  path = "/",
  method = "GET",
  body?: unknown,
): Promise<{
  ok: boolean;
  status: number;
  data: unknown;
  error?: string;
}> {

  const base =
    getSupabaseUrl();

  if (!base) {
    return {
      ok: false,
      status: 500,
      data: null,
      error:
        "SUPABASE_URL is missing.",
    };
  }

  try {

    const headers =
      supabaseFunctionHeaders();

    const url =
      `${base}${FUNCTION_BASE}/${functionName}${path}`;

    const options: RequestInit = {
      method,
      headers,
    };

    if (
      body !== undefined &&
      method !== "GET" &&
      method !== "HEAD"
    ) {
      options.body =
        JSON.stringify(body);
    }

    const response =
      await fetch(
        url,
        options,
      );

    const data =
      await readResponseBody(
        response,
      );

    if (!response.ok) {
      return {
        ok: false,
        status:
          response.status,
        data,
        error:
          extractRemoteError(
            data,
          ),
      };
    }

    return {
      ok: true,
      status:
        response.status,
      data,
    };

  } catch (error) {

    return {
      ok: false,
      status: 500,
      data: null,
      error:
        errorMessage(error),
    };
  }
}


/* =========================================================
   TITLE GENERATOR
========================================================= */

function generateTaskTitle(
  task: string,
): string {

  const normalized =
    task
      .replace(/\s+/g, " ")
      .trim();

  if (!normalized) {
    return "Technical Dark Star 工程任務";
  }

  if (
    normalized.length <= 80
  ) {
    return normalized;
  }

  return (
    normalized.slice(0, 77) +
    "..."
  );
}


/* =========================================================
   IDENTITY
========================================================= */

async function verifyIdentity() {

  const result =
    await callSupabaseFunction(
      TECHNICAL_DARK_STAR,
      "/identity",
      "GET",
    );

  if (!result.ok) {

    return {
      success: false,

      error:
        `Technical Dark Star identity verification failed: ${result.error}`,

      raw:
        result.data,

      status:
        result.status,
    };
  }

  const data =
    result.data as
      | Record<string, unknown>
      | null;

  const identity =
    data?.identity as
      | Record<string, unknown>
      | undefined;

  const agentId =
    identity?.agent_id;

  if (
    agentId !==
    TECHNICAL_DARK_STAR
  ) {

    return {
      success: false,

      error:
        "Identity verification failed: unexpected agent_id.",

      received:
        agentId ?? null,
    };
  }

  return {
    success: true,

    identity,

    identity_layer:
      data?.identity_layer ??
      null,

    model_policy:
      data?.model_policy ??
      null,

    learning_policy:
      data?.learning_policy ??
      null,
  };
}


/* =========================================================
   LEARNING RETRIEVAL
========================================================= */

async function createLearningRun(task:string){const r=await callSupabaseFunction(TECHNICAL_DARK_STAR,"/learning/run","POST",{trigger_type:"autonomous",status:"running",summary:{task,service:SERVICE,version:VERSION,started_at:new Date().toISOString()}});const d=r.data as Record<string,unknown>|null;const run=d?.learning_run as Record<string,unknown>|undefined;return {success:r.ok,run_id:typeof run?.id==="string"?run.id:null,error:r.error||null,raw:r.data}}
async function updateLearningRun(runId:string,patch:Record<string,unknown>){return await callSupabaseFunction(TECHNICAL_DARK_STAR,"/learning/run/"+encodeURIComponent(runId),"PATCH",patch)}
async function retrieveLearning(
  task: string,
) {

  const result =
    await callSupabaseFunction(
      TECHNICAL_DARK_STAR,
      "/learning/retrieve",
      "POST",
      {
        query: task,
        limit: 10,
      },
    );

  if (!result.ok) {

    return {
      success: false,

      memories: [],

      error:
        result.error,

      status:
        result.status,
    };
  }

  const data =
    result.data as
      | Record<string, unknown>
      | null;

  const memories =
    Array.isArray(
      data?.memories,
    )
      ? data.memories
      : [];

  return {
    success: true,

    memories,
  };
}


/* =========================================================
   TASK CREATION
========================================================= */

async function createDarkStarTask(
  task: string,
) {

  const title =
    generateTaskTitle(
      task,
    );

  /**
   * Technical Dark Star 1.2.0
   * 的 /task 已確認要求 title。
   *
   * 因此這裡同時送：
   *
   * title
   * task
   */

  const result =
    await callSupabaseFunction(
      TECHNICAL_DARK_STAR,
      "/task",
      "POST",
      {
        title,

        task,

        source:
          "autonomous-loop",

        requested_by:
          "aivault-autonomous-runner",
      },
    );

  if (!result.ok) {

    return {
      success: false,

      title,

      error:
        result.error,

      raw:
        result.data,

      status:
        result.status,
    };
  }

  return {
    success: true,

    title,

    data:
      result.data,
  };
}


/* =========================================================
   RUN INITIALIZATION
========================================================= */

async function initializeDarkStarRun(
  taskId?: string,
) {

  const result =
    await callSupabaseFunction(
      TECHNICAL_DARK_STAR,
      "/run",
      "POST",
      {
        task_id:
          taskId ?? "",
      },
    );

  if (!result.ok) {

    return {
      success: false,

      error:
        result.error,

      raw:
        result.data,

      status:
        result.status,
    };
  }

  return {
    success: true,

    data:
      result.data,
  };
}


/* =========================================================
   AI GATEWAY URL
========================================================= */

function getGatewayUrl(): string {

  const configured =
    Deno.env.get(
      "AI_GATEWAY_URL",
    );

  if (configured) {
    return configured.replace(
      /\/+$/,
      "",
    );
  }

  return (
    `${getSupabaseUrl()}${FUNCTION_BASE}/ai-gateway`
  );
}


/* =========================================================
   AI GATEWAY HEADERS
========================================================= */

function gatewayHeaders(): Headers {

  const headers =
    new Headers();

  headers.set(
    "Content-Type",
    "application/json",
  );

  /**
   * 不使用：
   *
   * x-aivault-internal
   *
   * 如果目前 Gateway 有內部 Secret，
   * 使用 Authorization Bearer。
   */

  const secret =
    Deno.env.get(
      "AI_GATEWAY_INTERNAL_SECRET",
    ) ??
    Deno.env.get(
      "GATEWAY_INTERNAL_SECRET",
    ) ??
    "";

  if (secret) {

    headers.set(
      "Authorization",
      `Bearer ${secret}`,
    );
  }

  return headers;
}


/* =========================================================
   AI GATEWAY
========================================================= */

async function callAIGateway(
  task: string,
  learning: unknown[],
  attempt: number,
  previousFailure?: string,
) {

  const url =
    getGatewayUrl();

  const prompt = `
你現在是 AIVAULT 的技術工程推理提供者。

你不是 Technical Dark Star 本身。

Technical Dark Star 的 Agent 身份由 AIVAULT Runtime 管理。

請協助暗星完成以下工程任務：

${task}

目前嘗試次數：

${attempt}

AIVAULT 已保存的相關學習：

${JSON.stringify(
  learning,
  null,
  2,
)}

${
  previousFailure
    ? `
上一輪失敗原因：

${previousFailure}

請針對上一輪失敗原因提出具體修復方案。
`
    : ""
}

請產生可以交給技術執行流程的工程方案。

至少包含：

1. implementation
2. files
3. tests
4. expected_result
5. failure_recovery

如果任務需要建立網頁，
請提供完整 HTML、CSS、JavaScript。

不要宣稱已經執行任何尚未真正執行的程式。
`;

  try {

    const response =
      await fetch(
        url,
        {
          method: "POST",

          headers:
            gatewayHeaders(),

          body:
            JSON.stringify({
              task,

              prompt,

              source:
                "technical-dark-star",

              agent_id:
                TECHNICAL_DARK_STAR,

              attempt,

              learning,
            }),
        },
      );

    const data =
      await readResponseBody(
        response,
      );

    if (!response.ok) {

      return {
        success: false,

        status:
          response.status,

        error:
          extractRemoteError(
            data,
          ),

        raw:
          data,
      };
    }

    return {
      success: true,

      data,
    };

  } catch (error) {

    return {
      success: false,

      status: 500,

      error:
        errorMessage(
          error,
        ),
    };
  }
}


/* =========================================================
   ARTIFACT EXTRACTION
========================================================= */

function extractArtifact(
  gatewayData: unknown,
): string {

  if (
    typeof gatewayData === "string"
  ) {
    return gatewayData;
  }

  if (
    !gatewayData ||
    typeof gatewayData !== "object"
  ) {
    return "";
  }

  const obj =
    gatewayData as
      Record<string, unknown>;

  const candidates = [
    obj.artifact,
    obj.code,
    obj.content,
    obj.output,
    obj.result,
    obj.response,
    obj.text,
  ];

  for (
    const candidate of candidates
  ) {

    if (
      typeof candidate === "string" &&
      candidate.trim()
    ) {
      return candidate;
    }
  }

  const nestedKeys = [
    "data",
    "message",
    "completion",
  ];

  for (
    const key of nestedKeys
  ) {

    const nested =
      obj[key];

    if (
      typeof nested === "string" &&
      nested.trim()
    ) {
      return nested;
    }

    if (
      nested &&
      typeof nested === "object"
    ) {

      const nestedObj =
        nested as
          Record<string, unknown>;

      const nestedCandidates = [
        nestedObj.artifact,
        nestedObj.code,
        nestedObj.content,
        nestedObj.text,
        nestedObj.output,
      ];

      for (
        const value of nestedCandidates
      ) {

        if (
          typeof value === "string" &&
          value.trim()
        ) {
          return value;
        }
      }
    }
  }

  return "";
}


/* =========================================================
   SANDBOX VERIFICATION
========================================================= */

async function verifySandbox(
  task: string,
  artifact: string,
) {

  const result =
    await callSupabaseFunction(
      SANDBOX_FUNCTION,
      "/",
      "POST",
      {
        task,

        artifact,

        source:
          TECHNICAL_DARK_STAR,
      },
    );

  if (!result.ok) {

    return {
      success: false,

      verified: false,

      error:
        result.error,

      raw:
        result.data,

      status:
        result.status,
    };
  }

  const data =
    result.data as
      | Record<string, unknown>
      | null;

  const verified =
    data?.verified === true ||
    data?.success === true ||
    data?.valid === true;

  return {
    success: true,

    verified,

    data,
  };
}


/* =========================================================
   LEARNING PROMOTION
========================================================= */

async function promoteLearning(
  payload: {
    title: string;
    content: string;
    confidence: number;
    source_task_id?: string;
    success?: boolean;
  },
) {

  const result =
    await callSupabaseFunction(
      TECHNICAL_DARK_STAR,
      "/learning/promote",
      "POST",
      {
        memory_type:
          "autonomous_execution",

        title:
          payload.title,

        content:
          payload.content,

        confidence:
          payload.confidence,

        source_task_id:
          payload.source_task_id ??
          null,

        success:
          payload.success ??
          true,

        active:
          true,
      },
    );

  if (!result.ok) {

    return {
      success: false,

      error:
        result.error,

      raw:
        result.data,

      status:
        result.status,
    };
  }

  return {
    success: true,

    data:
      result.data,
  };
}


/* =========================================================
   FAILURE LEARNING
========================================================= */

async function saveFailureLearning(
  task: string,
  failure: string,
  attempt: number,
  taskId?: string,
) {

  return await promoteLearning({
    title:
      `失敗修復：${task.slice(0, 100)}`,

    content:
      JSON.stringify(
        {
          task,

          failure,

          attempt,

          learned_from:
            "autonomous_execution",

          recovery_required:
            true,
        },
        null,
        2,
      ),

    confidence:
      0.75,

    source_task_id:
      taskId,

    success:
      false,
  });
}


/* =========================================================
   SUCCESS LEARNING
========================================================= */

async function saveSuccessLearning(
  task: string,
  artifact: string,
  attempt: number,
  taskId?: string,
) {

  return await promoteLearning({
    title:
      `成功方案：${task.slice(0, 100)}`,

    content:
      JSON.stringify(
        {
          task,

          attempt,

          artifact,

          learned_from:
            "autonomous_execution",

          verified:
            true,
        },
        null,
        2,
      ),

    confidence:
      0.95,

    source_task_id:
      taskId,

    success:
      true,
  });
}


/* =========================================================
   AUTONOMOUS RUN
========================================================= */

async function autonomousRun(
  task: string,
) {

  const startedAt =
    new Date().toISOString();

  const trace: unknown[] = [];

  let previousFailure =
    "";

  let lastArtifact =
    "";

  let lastSandbox:
    unknown = null;

  let learningRunId = "";
  const learningRun = await createLearningRun(task);
  learningRunId = learningRun.run_id ?? "";
  trace.push({stage:"learning_run",result:learningRun});


  /* =======================================================
     1. IDENTITY
  ======================================================= */

  const identity =
    await verifyIdentity();

  trace.push({
    stage:
      "identity",

    result:
      identity,
  });

  if (!identity.success) {

    return {
      success: false,

      status:
        "blocked",

      service:
        SERVICE,

      version:
        VERSION,

      failed_stage:
        "identity",

      error:
        identity.error,

      trace,
    };
  }


  /* =======================================================
     2. LEARNING RETRIEVAL
  ======================================================= */

  const learning =
    await retrieveLearning(
      task,
    );

  trace.push({
    stage:
      "learning_retrieval",

    result:
      learning,
  });

  const memories =
    learning.memories ??
    [];


  /* =======================================================
     3. TASK CREATION
  ======================================================= */

  const createdTask =
    await createDarkStarTask(
      task,
    );

  trace.push({
    stage:
      "task_creation",

    result:
      createdTask,
  });

  if (!createdTask.success) {

    return {
      success: false,

      status:
        "failed",

      service:
        SERVICE,

      version:
        VERSION,

      failed_stage:
        "task_creation",

      error:
        createdTask.error,

      trace,
    };
  }


  if(learningRunId){const createdData=createdTask.data as Record<string,unknown>|null;await updateLearningRun(learningRunId,{observed_count:1,summary:{task,compute_task_id:createdData?.task_id??null,task_created:true}})}

  /* =======================================================
     取得 TASK ID
  ======================================================= */

  const taskData =
    createdTask.data as
      | Record<string, unknown>
      | null;

  const taskObject =
    taskData?.task as
      | Record<string, unknown>
      | undefined;

  let taskId:
    | string
    | undefined;

  if (
    typeof taskObject?.id === "string"
  ) {

    taskId =
      taskObject.id;

  } else if (
    typeof taskData?.task_id === "string"
  ) {

    taskId =
      taskData.task_id;
  }


  /* =======================================================
     4. RUN INITIALIZATION
  ======================================================= */

  const run =
    await initializeDarkStarRun(
      taskId,
    );

  trace.push({
    stage:
      "run_initialization",

    result:
      run,
  });

  if (!run.success) {

    return {
      success: false,

      status:
        "failed",

      service:
        SERVICE,

      version:
        VERSION,

      failed_stage:
        "run_initialization",

      error:
        run.error,

      task_id:
        taskId ??
        null,

      trace,
    };
  }


  /* =======================================================
     5. AUTONOMOUS RETRY LOOP
  ======================================================= */

  for (
    let attempt = 1;
    attempt <= MAX_RETRIES;
    attempt++
  ) {

    /* =====================================================
       AI GATEWAY
    ===================================================== */

    const gateway =
      await callAIGateway(
        task,

        memories,

        attempt,

        previousFailure,
      );

    trace.push({
      stage:
        "ai_gateway",

      attempt,

      result:
        gateway,
    });

    if (!gateway.success) {

      previousFailure =
        gateway.error ??
        "AI Gateway failed.";

      await saveFailureLearning(
        task,

        previousFailure,

        attempt,

        taskId,
      );

      continue;
    }


    /* =====================================================
       ARTIFACT
    ===================================================== */

    const artifact =
      extractArtifact(
        gateway.data,
      );

    lastArtifact =
      artifact;

    if (!artifact) {

      previousFailure =
        "AI Gateway did not return a usable artifact.";

      trace.push({
        stage:
          "artifact",

        attempt,

        success:
          false,

        error:
          previousFailure,
      });

      await saveFailureLearning(
        task,

        previousFailure,

        attempt,

        taskId,
      );

      continue;
    }

    trace.push({
      stage:
        "artifact",

      attempt,

      success:
        true,

      artifact_length:
        artifact.length,
    });


    /* =====================================================
       SANDBOX
    ===================================================== */

    const sandbox =
      await verifySandbox(
        task,

        artifact,
      );

    lastSandbox =
      sandbox;

    trace.push({
      stage:
        "sandbox_verification",

      attempt,

      result:
        sandbox,
    });

    if (
      sandbox.success &&
      sandbox.verified
    ) {

      /* ===================================================
         SUCCESS LEARNING
      =================================================== */

      const learningResult =
        await saveSuccessLearning(
          task,

          artifact,

          attempt,

          taskId,
        );

      trace.push({
        stage:
          "success_learning",

        result:
          learningResult,
      });


      if(learningRunId){await updateLearningRun(learningRunId,{status:"completed",candidates_promoted:learningResult.success?1:0,summary:{task,task_id:taskId,attempt,status:"completed",learning_saved:learningResult.success,completed_at:new Date().toISOString()}})}

      return {
        success:
          true,

        status:
          "completed",

        service:
          SERVICE,

        version:
          VERSION,

        agent_id:
          TECHNICAL_DARK_STAR,

        task_id:
          taskId ??
          null,

        title:
          createdTask.title,

        attempt,

        pipeline: [
          "identity",

          "learning_retrieval",

          "task_creation",

          "run_initialization",

          "ai_reasoning",

          "artifact_generation",

          "sandbox_verification",

          "learning",

          "completed",
        ],

        artifact,

        sandbox:
          sandbox.data ??
          sandbox,

        learning_saved:
          learningResult.success,

        started_at:
          startedAt,

        completed_at:
          new Date().toISOString(),

        trace,
      };
    }


    /* =====================================================
       SANDBOX FAILURE
    ===================================================== */

    previousFailure =
      sandbox.error ??
      "Sandbox verification failed.";

    await saveFailureLearning(
      task,

      previousFailure,

      attempt,

      taskId,
    );
  }


  /* =======================================================
     FINAL FAILURE
  ======================================================= */

  if(learningRunId){await updateLearningRun(learningRunId,{status:"failed",summary:{task,task_id:taskId,error:previousFailure,retries:MAX_RETRIES,completed_at:new Date().toISOString()}})}

  return {
    success:
      false,

    status:
      "failed",

    service:
      SERVICE,

    version:
      VERSION,

    agent_id:
      TECHNICAL_DARK_STAR,

    task_id:
      taskId ??
      null,

    title:
      createdTask.title,

    error:
      "Autonomous execution failed after maximum retries.",

    last_failure:
      previousFailure,

    last_artifact:
      lastArtifact,

    last_sandbox:
      lastSandbox,

    retries:
      MAX_RETRIES,

    started_at:
      startedAt,

    completed_at:
      new Date().toISOString(),

    trace,
  };
}


/* =========================================================
   HEALTH
========================================================= */

function healthResponse() {

  return json({
    success:
      true,

    service:
      SERVICE,

    version:
      VERSION,

    status:
      "healthy",

    agent_id:
      TECHNICAL_DARK_STAR,

    architecture:
      "autonomous_execution_orchestrator",

    max_retries:
      MAX_RETRIES,

    dependencies: {
      technical_dark_star:
        true,

      sandbox:
        true,

      ai_gateway:
        true,

      persistent_learning:
        true,
    },

    authentication: {
      supabase_server_to_server:
        databaseConfigured(),

      x_aivault_internal:
        false,

      uses_service_role:
        databaseConfigured(),
    },

    pipeline: [
      "identity",

      "learning_retrieval",

      "task_creation",

      "run_initialization",

      "ai_reasoning",

      "artifact_generation",

      "sandbox_verification",

      "failure_learning",

      "repair_retry",

      "success_learning",

      "completed",
    ],

    timestamp:
      new Date().toISOString(),
  });
}


/* =========================================================
   ROOT
========================================================= */

function rootResponse() {

  return json({
    success:
      true,

    service:
      SERVICE,

    version:
      VERSION,

    description:
      "AIVAULT Technical Dark Star Autonomous Loop",

    agent_id:
      TECHNICAL_DARK_STAR,

    routes: [
      "GET /",

      "GET /health",

      "POST /",

      "POST /run",
    ],

    pipeline: [
      "identity",

      "learning_retrieval",

      "task_creation",

      "run_initialization",

      "ai_reasoning",

      "artifact_generation",

      "sandbox_verification",

      "failure_learning",

      "repair_retry",

      "success_learning",

      "completed",
    ],

    authentication: {
      x_aivault_internal:
        false,

      supabase_service_role:
        true,
    },

    timestamp:
      new Date().toISOString(),
  });
}


/* =========================================================
   REQUEST BODY
========================================================= */

async function readJsonBody(
  req: Request,
): Promise<Record<string, unknown>> {

  try {

    const body =
      await req.json();

    if (
      body &&
      typeof body === "object"
    ) {

      return body as
        Record<string, unknown>;
    }

    return {};

  } catch {

    return {};
  }
}


function stringValue(
  value: unknown,
): string {

  if (
    typeof value === "string"
  ) {

    return value.trim();
  }

  return "";
}


/* =========================================================
   PATH NORMALIZATION
========================================================= */

function normalizePath(
  req: Request,
): string {

  const url =
    new URL(req.url);

  let pathname =
    url.pathname;

  const marker =
    "/technical-dark-star-autonomous-loop";

  const index =
    pathname.indexOf(marker);

  if (index !== -1) {

    pathname =
      pathname.slice(
        index + marker.length,
      );
  }

  pathname =
    pathname.replace(
      /\/+/g,
      "/",
    );

  pathname =
    pathname.replace(
      /\/+$/,
      "",
    );

  return pathname || "/";
}


/* =========================================================
   SERVER
========================================================= */

Deno.serve(
  async (req) => {

    try {

      /* ---------------------------------------------------
         OPTIONS
      --------------------------------------------------- */

      if (
        req.method ===
        "OPTIONS"
      ) {

        return new Response(
          null,
          {
            status: 204,

            headers:
              CORS_HEADERS,
          },
        );
      }


      const path =
        normalizePath(
          req,
        );


      /* ---------------------------------------------------
         GET /
      --------------------------------------------------- */

      if (
        req.method === "GET" &&
        path === "/"
      ) {

        return rootResponse();
      }


      /* ---------------------------------------------------
         GET /health
      --------------------------------------------------- */

      if (
        req.method === "GET" &&
        path === "/health"
      ) {

        return healthResponse();
      }


      /* ---------------------------------------------------
         POST /
      --------------------------------------------------- */

      if (
        req.method === "POST" &&
        path === "/"
      ) {

        const body =
          await readJsonBody(
            req,
          );

        const task =
          stringValue(
            body.task,
          );

        if (!task) {

          return json(
            {
              success:
                false,

              service:
                SERVICE,

              version:
                VERSION,

              error:
                "Missing task.",

              usage: {
                method:
                  "POST",

                path:
                  "/",

                body: {
                  task:
                    "你的工程任務",
                },
              },
            },
            400,
          );
        }

        return json(
          await autonomousRun(
            task,
          ),
        );
      }


      /* ---------------------------------------------------
         POST /run
      --------------------------------------------------- */

      if (
        req.method === "POST" &&
        path === "/run"
      ) {

        const body =
          await readJsonBody(
            req,
          );

        const task =
          stringValue(
            body.task,
          );

        if (!task) {

          return json(
            {
              success:
                false,

              service:
                SERVICE,

              version:
                VERSION,

              error:
                "Missing task.",

              usage: {
                method:
                  "POST",

                path:
                  "/run",

                body: {
                  task:
                    "你的工程任務",
                },
              },
            },
            400,
          );
        }

        return json(
          await autonomousRun(
            task,
          ),
        );
      }


      /* ---------------------------------------------------
         404
      --------------------------------------------------- */

      return json(
        {
          success:
            false,

          service:
            SERVICE,

          version:
            VERSION,

          error:
            "Route not found.",

          path,

          available_routes: [
            "GET /",

            "GET /health",

            "POST /",

            "POST /run",
          ],
        },
        404,
      );

    } catch (error) {

      return json(
        {
          success:
            false,

          service:
            SERVICE,

          version:
            VERSION,

          error:
            errorMessage(
              error,
            ),

          timestamp:
            new Date().toISOString(),
        },
        500,
      );
    }
  },
);