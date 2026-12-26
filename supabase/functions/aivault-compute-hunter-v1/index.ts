import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
if (!SUPABASE_URL || !SERVICE_ROLE_KEY) throw new Error("SERVER_CONFIG_MISSING");

const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const MAX_QUERY_LENGTH = 120;
const MAX_RESULTS = 10;
const AUTONOMOUS_QUERY_SET = [
  "large language model inference",
  "text generation chatbot",
  "image generation diffusion",
  "speech recognition text to speech",
  "video generation AI",
];
const HF_API = "https://huggingface.co/api/spaces";
const ALLOWED_ORIGINS = new Set((Deno.env.get("AIVAULT_COMPUTE_ALLOWED_ORIGINS") ?? "")
  .split(",").map((value) => value.trim()).filter(Boolean));
const BASE_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
  "vary": "Origin",
};

function json(body: unknown, status = 200, origin?: string) {
  const headers = new Headers(BASE_HEADERS);
  if (origin && ALLOWED_ORIGINS.has(origin)) headers.set("access-control-allow-origin", origin);
  return new Response(JSON.stringify(body), { status, headers });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

async function requireUser(request: Request) {
  const match = (request.headers.get("Authorization") ?? "").match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const { data, error } = await admin.auth.getUser(match[1]);
  if (error || !data.user || data.user.is_anonymous === true) return null;
  return data.user;
}

async function readLimitedJson(response: Response): Promise<unknown> {
  if (!response.ok || !response.body) throw new Error("UPSTREAM_UNAVAILABLE");
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > 512_000) throw new Error("UPSTREAM_TOO_LARGE");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > 512_000) throw new Error("UPSTREAM_TOO_LARGE");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

Deno.serve(async (request: Request) => {
  const origin = request.headers.get("Origin") ?? undefined;
  if (origin && !ALLOWED_ORIGINS.has(origin)) return json({ success: false, error: "ORIGIN_NOT_ALLOWED" }, 403);
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: {
      ...BASE_HEADERS,
      ...(origin ? { "access-control-allow-origin": origin } : {}),
    } });
  }
  if (request.method !== "POST") return json({ success: false, error: "METHOD_NOT_ALLOWED" }, 405, origin);
  const user = await requireUser(request);
  if (!user) return json({ success: false, error: "AUTH_REQUIRED" }, 401, origin);

  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (declaredLength > 2048) return json({ success: false, error: "REQUEST_TOO_LARGE" }, 413, origin);
  let rawBody = "";
  try {
    const reader = request.body?.getReader();
    if (!reader) return json({ success: false, error: "INVALID_JSON" }, 400, origin);
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > 2048) return json({ success: false, error: "REQUEST_TOO_LARGE" }, 413, origin);
        rawBody += decoder.decode(value, { stream: true });
      }
      rawBody += decoder.decode();
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  } catch { return json({ success: false, error: "INVALID_JSON" }, 400, origin); }
  let body: unknown;
  try { body = JSON.parse(rawBody); } catch { return json({ success: false, error: "INVALID_JSON" }, 400, origin); }
  if (!isRecord(body)) return json({ success: false, error: "INVALID_BODY" }, 400, origin);
  const query = typeof body.query === "string" ? body.query.trim() : "";
  if (query && (query.length < 2 || query.length > MAX_QUERY_LENGTH)) {
    return json({ success: false, error: "QUERY_LENGTH_INVALID" }, 400, origin);
  }
  const queries = query ? [query] : AUTONOMOUS_QUERY_SET;
  const limit = typeof body.limit === "number" && Number.isInteger(body.limit)
    ? Math.min(Math.max(body.limit, 1), MAX_RESULTS) : 5;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  try {
    const batches = await Promise.all(queries.map(async (term) => {
      const url = new URL(HF_API);
      url.searchParams.set("search", term);
      url.searchParams.set("limit", String(limit));
      url.searchParams.set("sort", "lastModified");
      const upstream = await fetch(url, {
        method: "GET",
        headers: { "accept": "application/json" },
        redirect: "error",
        signal: controller.signal,
      });
      const payload = await readLimitedJson(upstream);
      if (!Array.isArray(payload)) throw new Error("UPSTREAM_SCHEMA_INVALID");
      return payload.slice(0, limit).flatMap((item: unknown) => {
        if (!isRecord(item) || typeof item.id !== "string" ||
            !/^[A-Za-z0-9_.-]+\\/[A-Za-z0-9_.-]+$/.test(item.id)) return [];
        const tags = Array.isArray(item.tags)
          ? item.tags.filter((tag): tag is string => typeof tag === "string").slice(0, 30)
          : [];
        return [{
          provider: "Hugging Face Spaces",
          resource_id: item.id,
          source_url: "https://huggingface.co/spaces/" + item.id,
          matched_query: term,
          sdk: typeof item.sdk === "string" ? item.sdk : null,
          likes: typeof item.likes === "number" ? item.likes : null,
          last_modified: typeof item.lastModified === "string" ? item.lastModified : null,
          tags,
          cost_class: "unknown",
          availability: "NOT_VERIFIED",
          dispatch_eligible: false,
          reason: "Public listing only; runtime, free eligibility, terms, and usable capacity are not verified.",
        }];
      });
    }));
    const unique = new Map<string, (typeof batches)[number][number]>();
    for (const batch of batches) for (const candidate of batch) {
      if (!unique.has(candidate.resource_id)) unique.set(candidate.resource_id, candidate);
    }
    const candidates = [...unique.values()].slice(0, 30);

    return json({
      success: true,
      mode: query ? "targeted_search" : "autonomous_scan",
      queries,
      source: "Hugging Face public Spaces API",
      source_url: "https://huggingface.co/docs/huggingface_hub/en/guides/manage-spaces",
      fetched_at: new Date().toISOString(),
      result_count: candidates.length,
      candidates,
      policy: {
        registration_performed: false,
        credentials_requested: false,
        paid_resources_started: false,
        external_code_executed: false,
        dispatch_enabled: false,
      },
      next_stage: "Independent runtime, terms, cost, and workload-compatibility verification is required before any node can be enrolled or dispatched.",
    }, 200, origin);
  } catch {
    return json({ success: false, error: "DISCOVERY_SOURCE_UNAVAILABLE" }, 503, origin);
  } finally {
    clearTimeout(timeout);
  }
});
