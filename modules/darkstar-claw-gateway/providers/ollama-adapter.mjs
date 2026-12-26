// Loopback-only local Ollama adapter. Never sends local data to a non-loopback host.
// Callable as a model-router provider via infer().

export const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434/api/chat";
export const DEFAULT_NUM_THREAD = 2;
export const MAX_NUM_THREAD = 2;
export const DEFAULT_TIMEOUT_MS = 15000;

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function checkOllamaUrl(raw) {
  let url;
  try { url = new URL(String(raw ?? DEFAULT_OLLAMA_URL)); } catch { return { ok: false, code: "NON_LOOPBACK_OLLAMA_BLOCKED" }; }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, code: "NON_LOOPBACK_OLLAMA_BLOCKED" };
  const host = url.hostname.toLowerCase();
  if (!LOOPBACK.has(host)) return { ok: false, code: "NON_LOOPBACK_OLLAMA_BLOCKED", host };
  return { ok: true, url };
}

export function createOllamaAdapter(options = {}) {
  const endpoint = options.url ?? DEFAULT_OLLAMA_URL;
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : DEFAULT_TIMEOUT_MS;
  const requested = Number.isFinite(options.numThread) ? options.numThread : DEFAULT_NUM_THREAD;
  const numThread = Math.max(1, Math.min(MAX_NUM_THREAD, requested));
  const model = options.model ?? "qwen3:4b";
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  return {
    id: "ollama",
    enabled: options.enabled !== false,
    threads: numThread,
    async infer(request = {}) {
      const guard = checkOllamaUrl(endpoint);
      if (!guard.ok) return { ok: false, code: guard.code, paid_fallback: false };
      let callThreads = numThread;
      const resourceGuard = request.resourceGuard ?? options.resourceGuard;
      if (resourceGuard && typeof resourceGuard.evaluate === "function") {
        const health = resourceGuard.evaluate();
        if (health?.action === "PAUSE") {
          return { ok: false, status: "HOST_GUARD_PAUSED", code: "HOST_GUARD_PAUSED", paid_fallback: false, host_health: health, error: "HOST_GUARD_PAUSED" };
        }
        if (health?.action === "THROTTLE") {
          callThreads = Math.min(numThread, Math.max(1, Number(health.recommended_threads) || 1));
        }
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const messages = Array.isArray(request.messages)
          ? request.messages
          : [{ role: "user", content: String(request.prompt ?? request.goal ?? "") }];
        const res = await fetchImpl(guard.url.toString(), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            model: request.model ?? model,
            messages,
            stream: false,
            options: { num_thread: callThreads },
          }),
          signal: controller.signal,
        });
        if (!res.ok) return { ok: false, code: "OLLAMA_HTTP_ERROR", status: res.status, paid_fallback: false };
        const data = await res.json();
        const content = data?.message?.content ?? data?.response ?? "";
        let output = content;
        if (typeof content === "string") {
          try { output = JSON.parse(content); } catch { output = content; }
        }
        return { ok: true, output, model: data?.model ?? model, num_thread: callThreads };
      } catch (err) {
        const aborted = err?.name === "AbortError" || controller.signal.aborted;
        return { ok: false, code: aborted ? "OLLAMA_TIMEOUT" : "OLLAMA_UNAVAILABLE", paid_fallback: false };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
