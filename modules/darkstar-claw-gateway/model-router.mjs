// Free-first model router with ZERO_SPEND_POLICY. No network calls are made here;
// providers are injected adapters so tests stay offline.

export const DEFAULT_OLLAMA_THREADS = 2;
export const FREE_MEMORY_RATIO_MIN = 0.25;
export const SWAP_USED_MB_MAX = 500;

const PAID_PROVIDERS = new Set(["openai", "anthropic", "paid", "azure", "bedrock"]);

export function localResourceBackoff(telemetry = {}) {
  const ratio = telemetry.freeMemoryRatio;
  const swap = telemetry.swapUsedMb;
  if (typeof ratio === "number" && ratio < FREE_MEMORY_RATIO_MIN) {
    return { backoff: true, reason: "LOCAL_RESOURCE_BACKOFF", detail: "freeMemoryRatio < 0.25" };
  }
  if (typeof swap === "number" && swap > SWAP_USED_MB_MAX) {
    return { backoff: true, reason: "LOCAL_RESOURCE_BACKOFF", detail: "swapUsedMb > 500" };
  }
  return { backoff: false };
}

function isPaid(p) {
  if (!p) return false;
  if (p.paid === true || p.paidModel === true) return true;
  return PAID_PROVIDERS.has(String(p.id ?? p.provider ?? "").toLowerCase());
}

/**
 * providers: {
 *   ollama?: { enabled?, threads?, infer? },
 *   computeMesh?: { enabled?, nodes?: [{ id, liveness }], infer? },
 *   groq?: { enabled?, freeTier?, quotaRemaining?, paid?, infer? },
 *   gemini?: { enabled?, freeTier?, quotaRemaining?, paid?, infer? },
 * }
 */
export async function routeModel(request = {}, providers = {}, telemetry = {}) {
  const trace = [];
  if (request.paid === true || request.paidModel === true || isPaid({ id: request.provider, paid: request.paid })) {
    return { ok: false, code: "ZERO_SPEND_POLICY_BLOCKED", trace: [{ provider: request.provider ?? "requested", result: "ZERO_SPEND_POLICY_BLOCKED" }] };
  }

  // 1. ollama
  const ollama = providers.ollama;
  if (ollama && ollama.enabled !== false) {
    if (isPaid(ollama)) {
      trace.push({ provider: "ollama", result: "ZERO_SPEND_POLICY_BLOCKED" });
    } else {
      const guard = localResourceBackoff(telemetry);
      if (guard.backoff) {
        trace.push({ provider: "ollama", result: "LOCAL_RESOURCE_BACKOFF", detail: guard.detail, threads: ollama.threads ?? DEFAULT_OLLAMA_THREADS });
      } else if (typeof ollama.infer === "function") {
        const out = await ollama.infer({ ...request, threads: ollama.threads ?? DEFAULT_OLLAMA_THREADS });
        if (out?.ok) return { ok: true, provider: "ollama", threads: ollama.threads ?? DEFAULT_OLLAMA_THREADS, output: out.output, trace: [...trace, { provider: "ollama", result: "OK" }] };
        trace.push({ provider: "ollama", result: out?.code ?? "UNAVAILABLE" });
      } else {
        trace.push({ provider: "ollama", result: "UNAVAILABLE" });
      }
    }
  } else {
    trace.push({ provider: "ollama", result: "DISABLED" });
  }

  // 2. compute-mesh: only ONLINE_VERIFIED nodes
  const mesh = providers.computeMesh;
  if (mesh && mesh.enabled !== false) {
    const nodes = Array.isArray(mesh.nodes) ? mesh.nodes : [];
    const verified = nodes.filter((n) => n && n.liveness === "ONLINE_VERIFIED");
    if (verified.length === 0) {
      trace.push({ provider: "compute-mesh", result: "NO_VERIFIED_ONLINE_NODE", skipped: nodes.map((n) => ({ id: n?.id, liveness: n?.liveness ?? null })) });
    } else if (typeof mesh.infer === "function") {
      const out = await mesh.infer({ ...request, node: verified[0] });
      if (out?.ok) return { ok: true, provider: "compute-mesh", nodeId: verified[0].id, output: out.output, trace: [...trace, { provider: "compute-mesh", result: "OK" }] };
      trace.push({ provider: "compute-mesh", result: out?.code ?? "UNAVAILABLE" });
    } else {
      trace.push({ provider: "compute-mesh", result: "UNAVAILABLE" });
    }
  } else {
    trace.push({ provider: "compute-mesh", result: "DISABLED" });
  }

  // 3. free-tier groq / gemini only when explicitly enabled and within free quota
  for (const id of ["groq", "gemini"]) {
    const p = providers[id];
    if (!p || p.enabled !== true) {
      trace.push({ provider: id, result: "DISABLED" });
      continue;
    }
    if (isPaid(p) || p.freeTier === false) {
      trace.push({ provider: id, result: "ZERO_SPEND_POLICY_BLOCKED" });
      continue;
    }
    if (!(typeof p.quotaRemaining === "number" && p.quotaRemaining > 0)) {
      trace.push({ provider: id, result: "FREE_QUOTA_EXHAUSTED" });
      continue;
    }
    if (typeof p.infer === "function") {
      const out = await p.infer(request);
      if (out?.ok) return { ok: true, provider: id, model: out.model ?? p.model ?? null, output: out.output, trace: [...trace, { provider: id, result: "OK" }] };
      trace.push({ provider: id, result: out?.code ?? "UNAVAILABLE", model: out?.model ?? p.model ?? null, httpStatus: out?.httpStatus ?? null });
    } else {
      trace.push({ provider: id, result: "UNAVAILABLE" });
    }
  }

  const missing = trace.filter((t) => t.result === "MODEL_NOT_FOUND");
  const quotaHit = trace.some((t) => t.result === "QUOTA_EXHAUSTED");
  if (missing.length && !quotaHit) {
    return {
      ok: false,
      code: "MODEL_NOT_FOUND",
      status: "MODEL_NOT_FOUND",
      paid_fallback: false,
      models: missing.map((t) => ({ provider: t.provider, model: t.model ?? null })),
      trace,
    };
  }
  return { ok: false, code: "QUOTA_EXHAUSTED", status: "PAUSED_QUOTA", paid_fallback: false, trace };
}
