import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const VERSION = "dark-star-compute-v1.0.2";
const SERVICE = "dark-star-compute";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY =
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const COMPUTE_COORDINATOR_URL =
  Deno.env.get("COMPUTE_COORDINATOR_URL") ?? "";

const COMPUTE_COORDINATOR_SECRET =
  Deno.env.get("COMPUTE_COORDINATOR_SECRET") ?? "";

const supabase = createClient(
  SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY,
);

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-aivault-internal",
  "Access-Control-Allow-Methods":
    "GET, POST, OPTIONS",
  "Content-Type":
    "application/json; charset=utf-8",
};

function json(
  data: unknown,
  status = 200,
) {
  return new Response(
    JSON.stringify(data, null, 2),
    {
      status,
      headers: CORS_HEADERS,
    },
  );
}

function now() {
  return new Date().toISOString();
}

function makeTaskId() {
  return `dark-star-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
}

/* =========================================================
   呼叫 AIVAULT Compute Coordinator
   ========================================================= */

async function coordinatorRequest(
  payload: unknown,
) {
  if (!COMPUTE_COORDINATOR_URL) {
    return {
      success: false,
      error:
        "COMPUTE_COORDINATOR_URL_NOT_CONFIGURED",
    };
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };

  if (COMPUTE_COORDINATOR_SECRET) {
    headers["x-aivault-internal"] =
      COMPUTE_COORDINATOR_SECRET;

    headers["Authorization"] =
      `Bearer ${COMPUTE_COORDINATOR_SECRET}`;
  }

  try {
    const response = await fetch(
      COMPUTE_COORDINATOR_URL,
      {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      },
    );

    const text = await response.text();

    let data: unknown = null;

    try {
      data = text
        ? JSON.parse(text)
        : null;
    } catch {
      data = text;
    }

    return {
      success: response.ok,
      status: response.status,
      data,
    };
  } catch (error) {
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : String(error),
    };
  }
}

/* =========================================================
   建立 Compute Mesh Task
   ========================================================= */

async function createComputeTask(
  body: any,
) {
  const incomingTask =
    body?.task ?? {};

  const taskId =
    incomingTask.id ||
    body?.task_id ||
    makeTaskId();

  const title =
    incomingTask.title ||
    body?.title ||
    "Dark Star Compute Test";

  const objective =
    incomingTask.objective ||
    body?.objective ||
    "使用 Compute Mesh 計算 1 到 1,000,000 的總和";

  const taskType =
    incomingTask.task_type ||
    body?.task_type ||
    "numeric_compute";

  const iterations =
    Number(
      incomingTask.iterations ??
        body?.iterations ??
        1,
    );

  const nodes =
    Number(
      incomingTask.nodes ??
        body?.nodes ??
        1,
    );

  /*
   * Compute Mesh 資料庫規定：
   *
   * LOW
   * NORMAL
   * HIGH
   * URGENT
   *
   * 不能使用數字。
   */

  const priority =
    incomingTask.priority === "LOW" ||
    incomingTask.priority === "NORMAL" ||
    incomingTask.priority === "HIGH" ||
    incomingTask.priority === "URGENT"
      ? incomingTask.priority
      : "HIGH";

  const computeTask = {
    id: taskId,

    source:
      "technical-dark-star",

    agent_id:
      incomingTask.agent_id ||
      "technical-dark-star",

    title,

    objective,

    task_type: taskType,

    elements:
      incomingTask.elements ??
      body?.elements ??
      1_000_000,

    iterations,

    nodes,

    priority,

    gpu_required:
      incomingTask.gpu_required ??
      body?.gpu_required ??
      false,

    compute: {
      backend:
        incomingTask.compute?.backend ??
        "remote",

      execution:
        "remote",

      source:
        "technical-dark-star",

      require_consent:
        true,
    },

    operation:
      incomingTask.operation ??
      body?.operation ??
      {
        type: "sum_range",
        start: 1,
        end: 1_000_000,
      },

    metadata: {
      created_by:
        SERVICE,

      dark_star_version:
        VERSION,

      requested_at:
        now(),

      test:
        true,
    },
  };

  const result =
    await coordinatorRequest({
      type:
        "task.create",

      task:
        computeTask,
    });

  return {
    success:
      result.success,

    task_id:
      taskId,

    status:
      result.success
        ? "WAITING"
        : "CREATE_FAILED",

    coordinator:
      result,

    task:
      computeTask,

    message:
      result.success
        ? "Compute Mesh 任務已建立，等待 Worker Node 取得任務。"
        : "Compute Mesh 任務建立失敗。",
  };
}

/* =========================================================
   查詢 Compute Mesh 狀態
   ========================================================= */

async function getMeshStatus() {
  if (!COMPUTE_COORDINATOR_URL) {
    return {
      success: false,
      error:
        "COMPUTE_COORDINATOR_URL_NOT_CONFIGURED",
    };
  }

  const base =
    COMPUTE_COORDINATOR_URL.replace(
      /\/+$/,
      "",
    );

  try {
    const headers: Record<string, string> =
      {};

    if (
      COMPUTE_COORDINATOR_SECRET
    ) {
      headers[
        "x-aivault-internal"
      ] =
        COMPUTE_COORDINATOR_SECRET;

      headers[
        "Authorization"
      ] =
        `Bearer ${COMPUTE_COORDINATOR_SECRET}`;
    }

    const response =
      await fetch(
        `${base}/status`,
        {
          method: "GET",
          headers,
        },
      );

    const text =
      await response.text();

    let data: unknown =
      null;

    try {
      data = text
        ? JSON.parse(text)
        : null;
    } catch {
      data = text;
    }

    return {
      success:
        response.ok,

      status:
        response.status,

      data,
    };
  } catch (error) {
    return {
      success: false,

      error:
        error instanceof Error
          ? error.message
          : String(error),
    };
  }
}

/* =========================================================
   查詢 Task
   ========================================================= */

async function getTaskStatus(
  taskId: string,
) {
  if (!taskId) {
    return {
      success: false,
      error:
        "TASK_ID_REQUIRED",
    };
  }

  const {
    data: task,
    error: taskError,
  } =
    await supabase
      .from(
        "compute_mesh_tasks",
      )
      .select("*")
      .eq(
        "task_id",
        taskId,
      )
      .maybeSingle();

  if (taskError) {
    return {
      success: false,
      error:
        taskError.message,
    };
  }

  if (!task) {
    return {
      success: false,

      error:
        "TASK_NOT_FOUND",

      task_id:
        taskId,
    };
  }

  const {
    data: assignments,
    error:
      assignmentError,
  } =
    await supabase
      .from(
        "compute_mesh_assignments",
      )
      .select("*")
      .eq(
        "task_id",
        taskId,
      )
      .order(
        "slice_index",
        {
          ascending:
            true,
        },
      );

  if (assignmentError) {
    return {
      success: false,

      error:
        assignmentError.message,

      task,
    };
  }

  const completed =
    (
      assignments ??
      []
    ).filter(
      (item: any) =>
        item.status ===
        "COMPLETED",
    ).length;

  const running =
    (
      assignments ??
      []
    ).filter(
      (item: any) =>
        item.status ===
          "RUNNING" ||
        item.status ===
          "ASSIGNED",
    ).length;

  const total =
    assignments?.length ??
    0;

  return {
    success:
      true,

    task_id:
      taskId,

    task: {
      task_id:
        task.task_id,

      name:
        task.name,

      type:
        task.type,

      status:
        task.status,

      priority:
        task.priority,

      created_at:
        task.created_at,

      updated_at:
        task.updated_at,
    },

    assignments,

    progress: {
      total,

      completed,

      running,

      percent:
        total > 0
          ? Math.round(
              (completed /
                total) *
                100,
            )
          : 0,
    },

    finished:
      total > 0 &&
      completed ===
        total,
  };
}

/* =========================================================
   第一個固定測試
   ========================================================= */

async function createTestTask() {
  return await createComputeTask(
    {
      task: {
        id:
          makeTaskId(),

        title:
          "Dark Star × Compute Mesh 第一個運算測試",

        objective:
          "使用 Compute Mesh Worker 計算 1 到 1,000,000 的總和",

        task_type:
          "numeric_compute",

        elements:
          1_000_000,

        iterations:
          1,

        nodes:
          1,

        /*
         * 已確認資料庫允許：
         * LOW / NORMAL / HIGH / URGENT
         */

        priority:
          "HIGH",

        gpu_required:
          false,

        operation: {
          type:
            "sum_range",

          start:
            1,

          end:
            1_000_000,
        },

        compute: {
          backend:
            "remote",

          execution:
            "remote",

          require_consent:
            true,
        },
      },
    },
  );
}

/* =========================================================
   Health
   ========================================================= */

async function health() {
  const mesh =
    await getMeshStatus();

  return {
    success:
      true,

    service:
      SERVICE,

    version:
      VERSION,

    time:
      now(),

    coordinator: {
      configured:
        Boolean(
          COMPUTE_COORDINATOR_URL,
        ),

      reachable:
        mesh.success,
    },

    mesh,
  };
}

/* =========================================================
   HTTP Router
   ========================================================= */

Deno.serve(
  async (request) => {
    /* OPTIONS */
    if (
      request.method ===
      "OPTIONS"
    ) {
      return new Response(
        "ok",
        {
          headers:
            CORS_HEADERS,
        },
      );
    }

    const url =
      new URL(
        request.url,
      );

    const path =
      url.pathname;

    try {
      /* =========================
         GET /health
         ========================= */

      if (
        request.method ===
          "GET" &&
        path.endsWith(
          "/health",
        )
      ) {
        return json(
          await health(),
        );
      }

      /* =========================
         GET /status
         ========================= */

      if (
        request.method ===
          "GET" &&
        path.endsWith(
          "/status",
        )
      ) {
        return json(
          await getMeshStatus(),
        );
      }

      /* =========================
         GET /task/:taskId
         ========================= */

      if (
        request.method ===
          "GET" &&
        path.includes(
          "/task/",
        )
      ) {
        const parts =
          path
            .split("/")
            .filter(
              Boolean,
            );

        const taskId =
          parts[
            parts.length -
              1
          ];

        return json(
          await getTaskStatus(
            taskId,
          ),
        );
      }

      /* =========================
         POST only below
         ========================= */

      if (
        request.method !==
        "POST"
      ) {
        return json(
          {
            success:
              false,

            error:
              "METHOD_NOT_ALLOWED",
          },
          405,
        );
      }

      const body =
        await request
          .json()
          .catch(
            () => ({}),
          );

      const action =
        body?.action ||
        body?.type ||
        "test";

      /* =========================
         第一個測試
         ========================= */

      if (
        action ===
          "test" ||
        action ===
          "test.sum"
      ) {
        return json(
          await createTestTask(),
        );
      }

      /* =========================
         建立一般 Task
         ========================= */

      if (
        action ===
          "create" ||
        action ===
          "task.create"
      ) {
        return json(
          await createComputeTask(
            body,
          ),
        );
      }

      /* =========================
         查詢 Task
         ========================= */

      if (
        action ===
          "status" ||
        action ===
          "task.status"
      ) {
        const taskId =
          body?.task_id ||
          body?.taskId;

        if (!taskId) {
          return json(
            {
              success:
                false,

              error:
                "TASK_ID_REQUIRED",
            },
            400,
          );
        }

        return json(
          await getTaskStatus(
            taskId,
          ),
        );
      }

      /* =========================
         Mesh Status
         ========================= */

      if (
        action ===
          "mesh.status" ||
        action ===
          "meshStatus"
      ) {
        return json(
          await getMeshStatus(),
        );
      }

      /* =========================
         Unknown
         ========================= */

      return json(
        {
          success:
            false,

          error:
            "UNKNOWN_ACTION",

          supported_actions: [
            "test",
            "test.sum",
            "create",
            "task.create",
            "status",
            "task.status",
            "mesh.status",
          ],
        },
        400,
      );
    } catch (error) {
      return json(
        {
          success:
            false,

          error:
            error instanceof Error
              ? error.message
              : String(error),

          service:
            SERVICE,

          version:
            VERSION,
        },
        500,
      );
    }
  },
);