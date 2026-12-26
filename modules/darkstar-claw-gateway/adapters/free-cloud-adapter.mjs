// Opt-in free-tier Groq and Gemini adapters. Keys come only from env and are never logged.
export const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
export const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent";

function envValue(env, name) {
  const v = env?.[name];
  return typeof v === "string" ? v.trim() : "";
}

function paused(provider, reason, status = null) {
  return { ok: false, status: "PAUSED_QUOTA", code: reason, provider, httpStatus: status, paid_fallback: false };
}

async function postJson(fetchImpl, url, headers, body, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    return { res, data };
  } finally {
    clearTimeout(timer);
  }
}

export function createFreeCloudProviders(options = {}) {
  const env = options.env ?? process.env;
  const enabled = options.enableFreeCloud === true;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 15000;
  const groqUrl = options.groqBaseUrl ?? GROQ_URL;
  const geminiUrl = options.geminiBaseUrl ?? GEMINI_URL;

  const groq = {
    id: "groq",
    enabled,
    freeTier: true,
    quotaRemaining: enabled ? 1 : 0,
    async infer(request = {}) {
      if (!enabled) return paused("groq", "FREE_CLOUD_DISABLED");
      const key = envValue(env, "GROQ_API_KEY");
      if (!key) return paused("groq", "MISSING_KEY");
      try {
        const { res, data } = await postJson(fetchImpl, groqUrl, { authorization: "Bearer " + key }, {
          model: options.groqModel ?? "llama-3.1-8b-instant",
          messages: [{ role: "user", content: String(request.prompt ?? request.goal ?? "") }],
        }, timeoutMs);
        if (res.status === 429) return paused("groq", "QUOTA_EXHAUSTED", 429);
        if (!res.ok) return paused("groq", "PROVIDER_UNAVAILABLE", res.status);
        const content = data?.choices?.[0]?.message?.content ?? "";
        let output = content;
        try { output = JSON.parse(content); } catch {}
        return { ok: true, output };
      } catch {
        return paused("groq", "PROVIDER_UNREACHABLE");
      }
    },
  };

  const gemini = {
    id: "gemini",
    enabled,
    freeTier: true,
    quotaRemaining: enabled ? 1 : 0,
    async infer(request = {}) {
      if (!enabled) return paused("gemini", "FREE_CLOUD_DISABLED");
      const key = envValue(env, "GEMINI_API_KEY");
      if (!key) return paused("gemini", "MISSING_KEY");
      try {
        const { res, data } = await postJson(fetchImpl, geminiUrl, { "x-goog-api-key": key }, {
          contents: [{ role: "user", parts: [{ text: String(request.prompt ?? request.goal ?? "") }] }],
        }, timeoutMs);
        if (res.status === 429) return paused("gemini", "QUOTA_EXHAUSTED", 429);
        if (!res.ok) return paused("gemini", "PROVIDER_UNAVAILABLE", res.status);
        const content = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
        let output = content;
        try { output = JSON.parse(content); } catch {}
        return { ok: true, output };
      } catch {
        return paused("gemini", "PROVIDER_UNREACHABLE");
      }
    },
  };

  return { groq, gemini };
}
