import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const SUPABASE_URL = (Deno.env.get("SUPABASE_URL") || "").replace(/\/$/, "");
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const RUNTIME_URL = SUPABASE_URL + "/functions/v1/aivault-independent-agent-runtime";

const headers = {
  "Content-Type": "application/json; charset=utf-8",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers });
}

function bearerToken(req: Request): string | null {
  const match = /^Bearer\s+(\S+)$/i.exec(req.headers.get("authorization") || "");
  return match?.[1] || null;
}

async function getUser(token: string): Promise<{ id: string } | null> {
  const response = await fetch(SUPABASE_URL + "/auth/v1/user", {
    headers: { apikey: SERVICE_ROLE, Authorization: "Bearer " + token },
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) return null;
  const user = await response.json();
  return typeof user?.id === "string" ? { id: user.id } : null;
}

async function serviceRest(path: string, init: RequestInit = {}) {
  return fetch(SUPABASE_URL + "/rest/v1/" + path, {
    ...init,
    headers: {
      apikey: SERVICE_ROLE,
      Authorization: "Bearer " + SERVICE_ROLE,
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
    signal: init.signal || AbortSignal.timeout(15000),
  });
}

async function canExecute(agentId: string, userId: string): Promise<boolean> {
  const response = await serviceRest("rpc/aivault_check_agent_execute_access", {
    method: "POST",
    body: JSON.stringify({ p_agent_id: agentId, p_user_id: userId }),
  });
  if (!response.ok) throw new Error("AGENT_AUTHORIZATION_UNAVAILABLE");
  return (await response.json()) === true;
}

async function boundedMap<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const output = new Array<R>(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      output[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return output;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return reply({ success: false, error: "METHOD_NOT_ALLOWED" }, 405);
  if (!SUPABASE_URL || !SERVICE_ROLE) return reply({ success: false, error: "SERVER_CONFIG_MISSING" }, 503);

  const token = bearerToken(req);
  if (!token || token === SERVICE_ROLE) return reply({ success: false, error: "AUTH_REQUIRED" }, 401);

  try {
    // Authenticate before parsing task content or touching task tables.
    const user = await getUser(token);
    if (!user) return reply({ success: false, error: "AUTH_INVALID" }, 401);

    let body: any;
    try { body = await req.json(); }
    catch { return reply({ success: false, error: "INVALID_JSON" }, 400); }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return reply({ success: false, error: "INVALID_BODY" }, 400);
    }

    const task = typeof body.task === "string" ? body.task.trim() : "";
    const title = typeof body.title === "string" ? body.title.trim().slice(0, 160) : "AIVAULT 協作研究任務";
    const idempotencyKey = typeof body.idempotency_key === "string" ? body.idempotency_key.trim() : "";
    if (!task || task.length > 12000) return reply({ success: false, error: "TASK_REQUIRED_OR_TOO_LONG" }, 400);
    if (idempotencyKey.length < 8 || idempotencyKey.length > 160) {
      return reply({ success: false, error: "IDEMPOTENCY_KEY_REQUIRED", task_created: false }, 400);
    }

    const requestedMax = Number.isInteger(body.max_agents) ? body.max_agents : 3;
    const maxAgents = Math.max(1, Math.min(requestedMax, 10));
    const poolResponse = await serviceRest(
      "aivault_collaboration_pool_members?enabled=eq.true&select=agent_id&order=joined_at.asc&limit=1008",
    );
    if (!poolResponse.ok) return reply({ success: false, error: "POOL_LOOKUP_FAILED" }, 503);
    const pool = await poolResponse.json();
    const poolIds: string[] = Array.isArray(pool)
      ? [...new Set<string>(pool.map((row: any) => String(row.agent_id || "")).filter(Boolean))]
      : [];

    const requestedIds: string[] = Array.isArray(body.agent_ids)
      ? [...new Set<string>(
        body.agent_ids.map((id: unknown) => String(id)).filter((id: string) => poolIds.includes(id)),
      )]
      : poolIds;
    const candidates: string[] = requestedIds.slice(0, Math.min(maxAgents, 10));
    if (!candidates.length) return reply({ success: false, error: "NO_ELIGIBLE_POOL_AGENTS" }, 409);

    // Verify every selected agent for this exact authenticated user before any writes.
    const checks = await Promise.all(candidates.map(async (agentId: string) => ({
      agentId,
      allowed: await canExecute(agentId, user.id),
    })));
    const authorizedIds = checks.filter((item) => item.allowed).map((item) => item.agentId);
    if (!authorizedIds.length) return reply({
      success: false,
      error: "NO_AUTHORIZED_AGENTS",
      checked: checks.length,
      task_created: false,
    }, 403);

    const taskId = "collab-v2-" + crypto.randomUUID();
    const payloadBytes = new TextEncoder().encode(JSON.stringify({
      title,
      task,
      agent_ids: authorizedIds,
    }));
    const payloadDigest = await crypto.subtle.digest("SHA-256", payloadBytes);
    const payloadHash = Array.from(new Uint8Array(payloadDigest))
      .map((byte) => byte.toString(16).padStart(2, "0")).join("");

    // Parent task, subtasks, membership, and idempotency record are created in one DB transaction.
    const atomicCreate = await serviceRest("rpc/ancn_v2_create_task_atomic", {
      method: "POST",
      body: JSON.stringify({
        p_owner_id: user.id,
        p_idempotency_key: idempotencyKey,
        p_payload_hash: payloadHash,
        p_task_id: taskId,
        p_title: title,
        p_description: task,
        p_agent_ids: authorizedIds,
      }),
    });
    if (!atomicCreate.ok) {
      return reply({
        success: false,
        error: "ATOMIC_TASK_CREATE_FAILED",
        detail: (await atomicCreate.text()).slice(0, 2000),
        task_created: false,
      }, 500);
    }
    const atomicResult = await atomicCreate.json();
    if (atomicResult?.created !== true) {
      return reply({
        success: true,
        version: "ANCN_V2",
        idempotent_replay: true,
        task_id: atomicResult?.task_id,
        task_created: false,
        message: "此冪等鍵已建立過任務；為避免重複執行，本次不會再次派發模型。",
      }, 200);
    }

    // Concurrency is deliberately bounded. The user JWT is forwarded so the existing
    // runtime independently re-authenticates and re-authorizes each worker execution.
    const results = await boundedMap(authorizedIds, 3, async (agentId: string) => {
      const executionId = taskId + ":" + agentId;
      try {
        const response = await fetch(RUNTIME_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
          body: JSON.stringify({
            agent_id: agentId,
            task: "[AIVAULT ANCN V2 協作任務]\n" + task,
            source: "aivault-collaboration-dispatch-v2",
            execution_id: executionId,
            capability: "chat",
          }),
          signal: AbortSignal.timeout(90000),
        });
        const raw = await response.text();
        let result: any;
        try { result = JSON.parse(raw); } catch { result = { raw: raw.slice(0, 4000) }; }
        const ok = response.ok && result?.success === true && result?.evidence === "MODEL_INFERENCE_CONNECTED";
        return { agent_id: agentId, ok, status: response.status, evidence: result?.evidence || null, result };
      } catch (error) {
        return { agent_id: agentId, ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    });

    const completed = results.filter((result) => result.ok).length;
    // The RPC creates deterministic subtask IDs: <task_id>-<1-based ordinal>.
    // Use the same authorizedIds order passed to the RPC; no undefined lookup.
    const subtaskUpdates = await boundedMap(authorizedIds, 3, async (agentId: string, index: number) => {
      const result = results[index];
      const subtaskId = taskId + "-" + (index + 1);
      const response = await serviceRest("agent_subtasks?subtask_id=eq." + encodeURIComponent(subtaskId), {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          status: result.ok ? "DONE" : "READY",
          result_status: result.ok ? "success" : "failed",
          result: JSON.stringify(result).slice(0, 12000),
          updated_at: new Date().toISOString(),
        }),
      });
      return { agent_id: agentId, ok: response.ok, status: response.status };
    });

    const taskUpdate = await serviceRest("agent_tasks?task_id=eq." + encodeURIComponent(taskId), {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        status: completed === authorizedIds.length && subtaskUpdates.every((item) => item.ok) ? "COMPLETED" : "BLOCKED",
        progress: Math.round(completed / authorizedIds.length * 100) + "%",
        progress_note: "V2 模型推論完成 " + completed + " / " + authorizedIds.length,
        updated_at: new Date().toISOString(),
        last_activity_at: new Date().toISOString(),
      }),
    });

    if (!taskUpdate.ok || subtaskUpdates.some((item) => !item.ok)) {
      return reply({
        success: false,
        error: "TASK_RESULT_PERSISTENCE_FAILED",
        task_id: taskId,
        completed_model_inference: completed,
        subtask_updates: subtaskUpdates,
        task_update_status: taskUpdate.status,
      }, 503);
    }

    return reply({
      success: true,
      version: "ANCN_V2",
      task_id: taskId,
      authenticated_user_id: user.id,
      pool_candidates: poolIds.length,
      permission_checked: checks.length,
      authorized_workers: authorizedIds.length,
      completed_model_inference: completed,
      failed: authorizedIds.length - completed,
      results,
    });
  } catch (error) {
    return reply({
      success: false,
      error: "DISPATCH_V2_ERROR",
      message: error instanceof Error ? error.message : String(error),
    }, 500);
  }
});
