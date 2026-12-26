// Opt-in free-tier Groq and Gemini adapters. Keys come only from env and are never logged.
export const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
export const DEFAULT_GROQ_MODEL = "openai/gpt-oss-20b";
export const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";
export const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/" + DEFAULT_GEMINI_MODEL + ":generateContent";

function envValue(env, name) {
  const v = env?.[name];
  return typeof v === "string" ? v.trim() : "";
}

function cleanModel(value) {
  return typeof value === "string" ? value.trim() : "";
}

// CLI flag > environment variable > default.
export function resolveFreeCloudModels(options = {}) {
  const env = options.env ?? process.env;
  const groqModel = cleanModel(options.groqModel) || envValue(env, "DARKSTAR_GROQ_MODEL") || DEFAULT_GROQ_MODEL;
  const geminiModel = cleanModel(options.geminiModel) || envValue(env, "DARKSTAR_GEMINI_MODEL") || DEFAULT_GEMINI_MODEL;
  return { groqModel, geminiModel };
}

export function geminiGenerateUrl(model) {
  return "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent";
}

function paused(provider, reason, status = null, model = null) {
  return { ok: false, status: "PAUSED_QUOTA", code: reason, provider, model, httpStatus: status, paid_fallback: false };
}

function modelNotFound(provider, model) {
  return { ok: false, status: "MODEL_NOT_FOUND", code: "MODEL_NOT_FOUND", provider, model, httpStatus: 404, paid_fallback: false };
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
  const models = resolveFreeCloudModels({ ...options, env });
  const geminiUrl = options.geminiBaseUrl ?? geminiGenerateUrl(models.geminiModel);

  const groq = {
    id: "groq",
    enabled,
    freeTier: true,
    quotaRemaining: enabled ? 1 : 0,
    model: models.groqModel,
    async infer(request = {}) {
      if (!enabled) return paused("groq", "FREE_CLOUD_DISABLED", null, models.groqModel);
      const key = envValue(env, "GROQ_API_KEY");
      if (!key) return paused("groq", "MISSING_KEY", null, models.groqModel);
      try {
        const { res, data } = await postJson(fetchImpl, groqUrl, { authorization: "Bearer " + key }, {
          model: models.groqModel,
          messages: [{ role: "user", content: String(request.prompt ?? request.goal ?? "") }],
        }, timeoutMs);
        if (res.status === 429) return paused("groq", "QUOTA_EXHAUSTED", 429, models.groqModel);
        if (res.status === 404) return modelNotFound("groq", models.groqModel);
        if (!res.ok) return paused("groq", "PROVIDER_UNAVAILABLE", res.status, models.groqModel);
        const content = data?.choices?.[0]?.message?.content ?? "";
        let output = content;
        try { output = JSON.parse(content); } catch {}
        return { ok: true, output, model: models.groqModel };
      } catch {
        return paused("groq", "PROVIDER_UNREACHABLE", null, models.groqModel);
      }
    },
  };

  const gemini = {
    id: "gemini",
    enabled,
    freeTier: true,
    quotaRemaining: enabled ? 1 : 0,
    model: models.geminiModel,
    async infer(request = {}) {
      if (!enabled) return paused("gemini", "FREE_CLOUD_DISABLED", null, models.geminiModel);
      const key = envValue(env, "GEMINI_API_KEY");
      if (!key) return paused("gemini", "MISSING_KEY", null, models.geminiModel);
      try {
        const { res, data } = await postJson(fetchImpl, geminiUrl, { "x-goog-api-key": key }, {
          contents: [{ role: "user", parts: [{ text: String(request.prompt ?? request.goal ?? "") }] }],
        }, timeoutMs);
        if (res.status === 429) return paused("gemini", "QUOTA_EXHAUSTED", 429, models.geminiModel);
        if (res.status === 404) return modelNotFound("gemini", models.geminiModel);
        if (!res.ok) return paused("gemini", "PROVIDER_UNAVAILABLE", res.status, models.geminiModel);
        const content = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
        let output = content;
        try { output = JSON.parse(content); } catch {}
        return { ok: true, output, model: models.geminiModel };
      } catch {
        return paused("gemini", "PROVIDER_UNREACHABLE", null, models.geminiModel);
      }
    },
  };

  return { groq, gemini, models };
}
