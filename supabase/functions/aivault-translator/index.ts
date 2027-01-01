import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const GATEWAY_URL = SUPABASE_URL + "/functions/v1/ai-gateway";
const CORS = {
  "Access-Control-Allow-Origin": "https://m9wmtcb782-arch.github.io",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Vary": "Origin",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
  });
}
function bearer(req: Request) {
  const value = req.headers.get("authorization") || "";
  return value.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() || "";
}
async function authenticatedUser(req: Request) {
  const token = bearer(req);
  if (!token || !SUPABASE_URL || !SERVICE_KEY) return null;
  const response = await fetch(SUPABASE_URL + "/auth/v1/user", {
    headers: { apikey: SERVICE_KEY, Authorization: "Bearer " + token },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) return null;
  const user = await response.json();
  return typeof user?.id === "string" ? { id: user.id, token } : null;
}
async function rest(path: string, init: RequestInit = {}) {
  const response = await fetch(SUPABASE_URL + "/rest/v1/" + path, {
    ...init,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: "Bearer " + SERVICE_KEY,
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
    signal: AbortSignal.timeout(10000),
  });
  const body = await response.text();
  if (!response.ok) throw new Error("DATABASE_HTTP_" + response.status + ":" + body.slice(0, 500));
  return body ? JSON.parse(body) : null;
}
function languageCode(value: unknown) {
  return typeof value === "string" && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(value) ? value : "";
}
async function listLanguages(userId: string) {
  const [catalog, downloads] = await Promise.all([
    rest("translation_language_catalog?select=code,name,storage_path,package_size_bytes,package_sha256,package_version,runtime_compatible,enabled&enabled=eq.true&order=name.asc"),
    rest("translation_language_downloads?select=language_code,package_version,downloaded_at&user_id=eq." + encodeURIComponent(userId)),
  ]);
  const byCode = new Map((downloads || []).map((x: any) => [x.language_code, x]));
  return (catalog || []).map((item: any) => {
    const download: any = byCode.get(item.code);
    const available = Boolean(item.storage_path && item.package_version);
    return {
      code: item.code, name: item.name,
      downloaded: Boolean(download && download.package_version === item.package_version),
      available, runtime_compatible: Boolean(item.runtime_compatible), size_bytes: item.package_size_bytes,
      version: item.package_version,
      sha256: item.package_sha256,
    };
  });
}
async function downloadLanguagePack(userId: string, code: string) {
  const rows = await rest("translation_language_catalog?select=code,name,storage_path,package_size_bytes,package_sha256,package_version&code=eq." + encodeURIComponent(code) + "&enabled=eq.true&limit=1");
  const item = rows?.[0];
  if (!item) return json({ success: false, error: "LANGUAGE_NOT_FOUND" }, 404);
  if (!item.storage_path || !item.package_version) {
    return json({
      success: false, error: "LANGUAGE_PACK_NOT_PUBLISHED",
      message: "此語言目前只有語言目錄，尚未發布真實離線翻譯模型檔；不會以假下載標記完成。",
      code, downloaded: false,
    }, 409);
  }
  const safePath = String(item.storage_path);
  if (safePath.startsWith("/") || safePath.includes("..") || !safePath.startsWith(code + "/")) {
    return json({ success: false, error: "INVALID_PACK_PATH" }, 500);
  }
  const signed = await fetch(SUPABASE_URL + "/storage/v1/object/sign/translator-language-packs/" + safePath.split("/").map(encodeURIComponent).join("/"), {
    method: "POST",
    headers: { apikey: SERVICE_KEY, Authorization: "Bearer " + SERVICE_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ expiresIn: 900 }),
    signal: AbortSignal.timeout(10000),
  });
  if (!signed.ok) return json({ success: false, error: "PACK_STORAGE_UNAVAILABLE" }, 503);
  const signedData = await signed.json();
  const relative = signedData.signedURL || signedData.signedUrl;
  if (!relative) return json({ success: false, error: "SIGNED_URL_MISSING" }, 503);
  const downloadUrl = new URL("/storage/v1" + (String(relative).startsWith("/") ? relative : "/" + relative), SUPABASE_URL).toString();
  return json({
    success: true, code, name: item.name, version: item.package_version,
    size_bytes: item.package_size_bytes, sha256: item.package_sha256,
    download_url: downloadUrl, expires_in: 900, download_recorded: false,
  });
}
async function completeLanguagePack(userId: string, code: string, version: string) {
  const rows = await rest("translation_language_catalog?select=code,storage_path,package_version&code=eq." + encodeURIComponent(code) + "&enabled=eq.true&limit=1");
  const item = rows?.[0];
  if (!item || !item.storage_path || item.package_version !== version) {
    return json({ success: false, error: "PACK_VERSION_MISMATCH" }, 409);
  }
  const safePath = String(item.storage_path);
  if (safePath.startsWith("/") || safePath.includes("..") || !safePath.startsWith(code + "/")) return json({ success: false, error: "INVALID_PACK_PATH" }, 500);
  const head = await fetch(SUPABASE_URL + "/storage/v1/object/authenticated/translator-language-packs/" + safePath.split("/").map(encodeURIComponent).join("/"), {
    method: "HEAD",
    headers: { apikey: SERVICE_KEY, Authorization: "Bearer " + SERVICE_KEY },
    signal: AbortSignal.timeout(10000),
  });
  if (!head.ok) return json({ success: false, error: "PACK_NOT_FOUND" }, 404);
  await rest("translation_language_downloads?on_conflict=user_id,language_code", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ user_id: userId, language_code: code, package_version: version, downloaded_at: new Date().toISOString() }),
  });
  return json({ success: true, code, version, downloaded: true });
}
async function listTranslationHistory(userId: string, url: URL) {
  const rawLimit = Number(url.searchParams.get("limit") || "30");
  const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.floor(rawLimit))) : 30;
  const before = url.searchParams.get("before");
  let query = "translation_history?select=id,source_text,translated_text,source_language,target_language,requested_model,actual_provider,actual_model,fallback_used,created_at&user_id=eq." +
    encodeURIComponent(userId) + "&order=created_at.desc&limit=" + limit;
  if (before) {
    const timestamp = Date.parse(before);
    if (!Number.isFinite(timestamp)) return json({ success: false, error: "INVALID_HISTORY_CURSOR" }, 400);
    query += "&created_at=lt." + encodeURIComponent(new Date(timestamp).toISOString());
  }
  const rows = await rest(query);
  return json({
    success: true,
    history: rows || [],
    next_before: rows?.length === limit ? rows[rows.length - 1]?.created_at || null : null,
  });
}

function providerRoute(model: string) {
  // Optional configuration is restricted to the existing zero-cost Gemini/Groq channels.
  try {
    const configured = JSON.parse(Deno.env.get("TRANSLATOR_MODEL_ROUTES") || "{}");
    const builtIn: Record<string, { provider: string; model: string }> = {
      "gemini-3.6-flash": { provider: "gemini", model: "gemini-3.6-flash" },
      "openai/gpt-oss-120b": { provider: "groq", model: "openai/gpt-oss-120b" },
    };
    const route = configured[model] || builtIn[model];
    if (!route || typeof route.provider !== "string" ||
        !["gemini", "groq"].includes(route.provider.trim().toLowerCase()) ||
        typeof route.model !== "string" || !route.model.trim()) return null;
    return { provider: route.provider.trim().toLowerCase(), model: route.model.trim() };
  } catch { return null; }
}
async function myMemory(text: string, from: string, to: string) {
  const url = new URL("https://api.mymemory.translated.net/get");
  url.searchParams.set("q", text);
  url.searchParams.set("langpair", from + "|" + to);
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error("FREE_TRANSLATION_HTTP_" + response.status);
  const data = await response.json();
  const result = data?.responseData?.translatedText;
  if (typeof result !== "string" || !result.trim()) throw new Error("FREE_TRANSLATION_EMPTY");
  return result;
}
async function translate(userId: string, token: string, body: any) {
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  const from = languageCode(body?.from);
  const to = languageCode(body?.to);
  const requestedModel = typeof body?.model === "string" ? body.model.trim().slice(0, 100) : "";
  if (!text || text.length > 20000 || !from || !to) {
    return json({ success: false, error: "INVALID_TRANSLATION_REQUEST", message: "text、有效的 from/to 語言代碼為必要欄位；文字上限 20,000 字元。" }, 400);
  }
  if (from === to) return json({ success: true, translation: text, provider: "identity", model: null, fallback_used: false });
  let translation = "";
  let provider = "mymemory";
  let actualModel: string | null = null;
  let fallbackUsed = true;
  let gatewayError: string | null = null;
  const route = requestedModel ? providerRoute(requestedModel) : null;
  const internalSecret = Deno.env.get("AI_GATEWAY_INTERNAL_SECRET") || Deno.env.get("GATEWAY_INTERNAL_SECRET") || "";
  if (internalSecret) {
    try {
      const gatewayBody: Record<string, unknown> = {
        capability: "chat",
        max_tokens: Math.min(4096, Math.max(256, text.length * 2)),
        messages: [
          { role: "system", content: "You are a professional translator. Translate the user's text from " + from + " to " + to + ". Preserve meaning, tone, names, numbers, formatting and paragraph breaks. Return only the translation; do not explain." },
          { role: "user", content: text },
        ],
        metadata: { feature: "aivault-live-translator", requested_model: requestedModel, route_mode: route ? "explicit" : "gateway-free-default" },
      };
      // If no explicit alias is configured, let the existing Gateway choose its
      // configured free default/failover (Gemini -> Groq). Never guess a model ID.
      if (route) {
        gatewayBody.provider = route.provider;
        gatewayBody.model = route.model;
      }
      const response = await fetch(GATEWAY_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "apikey": SERVICE_KEY,
          "x-aivault-internal": internalSecret,
          Authorization: "Bearer " + token,
        },
        body: JSON.stringify(gatewayBody),
        signal: AbortSignal.timeout(45000),
      });
      const data = await response.json();
      const candidate = data?.content || data?.text || data?.message || data?.choices?.[0]?.message?.content;
      if (response.ok && data?.success !== false && typeof candidate === "string" && candidate.trim()) {
        translation = candidate.trim();
        provider = data?.provider || route?.provider || "ai-gateway";
        actualModel = data?.model || route?.model || null;
        fallbackUsed = false;
      } else gatewayError = String(data?.error || "GATEWAY_TRANSLATION_FAILED").slice(0, 120);
    } catch (error) { gatewayError = error instanceof Error ? error.message.slice(0, 120) : "GATEWAY_ERROR"; }
  } else {
    gatewayError = "GATEWAY_INTERNAL_SECRET_NOT_CONFIGURED";
  }
  if (!translation) {
    translation = await myMemory(text, from, to);
  }
  await rest("translation_history", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      user_id: userId, source_text: text, translated_text: translation,
      source_language: from, target_language: to, requested_model: requestedModel || null,
      actual_provider: provider, actual_model: actualModel, fallback_used: fallbackUsed,
    }),
  });
  return json({
    success: true, translation, provider, model: actualModel,
    requested_model: requestedModel || null, fallback_used: fallbackUsed,
    ...(gatewayError ? { gateway_status: gatewayError } : {}),
  });
}

async function assistText(userId: string, token: string, body: any) {
  const action = typeof body?.action === "string" ? body.action : "";
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  const allowed = new Set(["grammar", "rewrite", "synonyms"]);
  if (!allowed.has(action)) return json({ success: false, error: "UNSUPPORTED_TEXT_TOOL" }, 400);
  if (!text || text.length > 8000) {
    return json({ success: false, error: "INVALID_TEXT_TOOL_REQUEST", message: "請輸入 1 至 8,000 字元的文字。" }, 400);
  }
  const requestedModel = typeof body?.model === "string" ? body.model.trim().slice(0, 100) : "";
  const route = requestedModel && requestedModel !== "gateway-auto" ? providerRoute(requestedModel) : null;
  if (requestedModel && requestedModel !== "gateway-auto" && !route) {
    return json({ success: false, error: "UNSUPPORTED_MODEL", message: "所選模型沒有經核准的免費 Gemini／Groq 路由；未呼叫任何模型。" }, 400);
  }
  const internalSecret = Deno.env.get("AI_GATEWAY_INTERNAL_SECRET") || Deno.env.get("GATEWAY_INTERNAL_SECRET") || "";
  if (!internalSecret) {
    return json({ success: false, error: "GATEWAY_NOT_CONFIGURED", message: "AI Gateway 內部授權尚未設定，未執行文字工具。" }, 503);
  }
  const prompts: Record<string, string> = {
    grammar: "你是嚴謹的繁體中文文字校對員。修正文法、錯字、標點及不自然語句，保留原意、語氣、專有名詞與段落。只輸出修正後全文，不要解釋。",
    rewrite: "你是專業編輯。讓文字更清楚、自然、流暢，保留原意、事實、語氣及段落，不添加未提供的資訊。只輸出改寫後全文，不要解釋。",
    synonyms: "你是繁體中文詞彙助手。列出原文中值得替換的關鍵詞，每項提供 2 至 4 個符合上下文的替代詞，簡短標示語氣差異；若沒有合適替代詞就明確說明。不要改寫整篇文章。",
  };
  const response = await fetch(GATEWAY_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: SERVICE_KEY,
      "x-aivault-internal": internalSecret,
      Authorization: "Bearer " + token,
    },
    body: JSON.stringify({
      capability: "chat",
      max_tokens: Math.min(4096, Math.max(512, text.length * 2)),
      messages: [
        { role: "system", content: prompts[action] },
        { role: "user", content: text },
      ],
      allowed_providers: ["gemini", "groq"],
      ...(route ? { provider: route.provider, model: route.model } : {}),
      metadata: { feature: "aivault-translator-text-tools", action, requested_model: requestedModel, route_mode: route ? "explicit" : "gateway-free-default" },
    }),
    signal: AbortSignal.timeout(45000),
  });
  const data = await response.json().catch(() => ({}));
  const result = data?.content || data?.text || data?.message || data?.choices?.[0]?.message?.content;
  if (!response.ok || data?.success === false || typeof result !== "string" || !result.trim()) {
    return json({ success: false, error: String(data?.error || "TEXT_TOOL_FAILED").slice(0, 120) }, response.status >= 400 ? response.status : 502);
  }
  return json({ success: true, action, result: result.trim(), provider: data?.provider || "ai-gateway", model: data?.model || null });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { status: 204, headers: CORS });
  const origin = req.headers.get("origin");
  if (origin && origin !== "https://m9wmtcb782-arch.github.io") {
    return json({ success: false, error: "ORIGIN_NOT_ALLOWED" }, 403);
  }
  const user = await authenticatedUser(req);
  if (!user) return json({ success: false, error: "UNAUTHORIZED" }, 401);
  const url = new URL(req.url);
  try {
    if (req.method === "GET" && url.pathname.endsWith("/languages")) {
      return json({ success: true, languages: await listLanguages(user.id) });
    }
    if (req.method === "POST" && url.pathname.endsWith("/download")) {
      const body = await req.json();
      const code = languageCode(body?.code);
      if (!code) return json({ success: false, error: "INVALID_LANGUAGE_CODE" }, 400);
      return await downloadLanguagePack(user.id, code);
    }
    if (req.method === "POST" && url.pathname.endsWith("/download/complete")) {
      const body = await req.json();
      const code = languageCode(body?.code);
      const version = typeof body?.version === "string" ? body.version : "";
      if (!code || !version) return json({ success: false, error: "INVALID_COMPLETION_REQUEST" }, 400);
      return await completeLanguagePack(user.id, code, version);
    }
    if (req.method === "GET" && url.pathname.endsWith("/history")) {
      return await listTranslationHistory(user.id, url);
    }
    if (req.method === "POST" && url.pathname.endsWith("/assist")) {
      return await assistText(user.id, user.token, await req.json());
    }
    if (req.method === "POST" && url.pathname.endsWith("/translate")) {
      return await translate(user.id, user.token, await req.json());
    }
    return json({ success: false, error: "NOT_FOUND" }, 404);
  } catch (error) {
    console.error("aivault-translator:", error);
    return json({ success: false, error: "TRANSLATOR_INTERNAL_ERROR" }, 500);
  }
});
