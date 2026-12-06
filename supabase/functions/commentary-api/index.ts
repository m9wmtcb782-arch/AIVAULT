/**
 * Supabase Edge Function adapter for the commentary API.
 *
 * This file is source-only until explicitly deployed. The service-role client
 * stays server-side and every repository method filters by the verified owner.
 * All multi-row writes go through SECURITY INVOKER RPCs proposed separately.
 */
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.117.2";
import {
  createCommentaryApi,
  type AuthenticatedPrincipal,
  type CommentaryRepository,
} from "../commentary-api-core/commentary-api-core.ts";

type JsonRecord = Record<string, unknown>;

function requiredEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`MISSING_ENV_${name}`);
  return value;
}

function unwrap<T>(result: { data: T; error: { message: string; code?: string } | null }): T {
  if (result.error) {
    const message = result.error.message || "DATABASE_ERROR";
    if (message.includes("VERSION_CONFLICT")) throw new Error("VERSION_CONFLICT");
    if (message.includes("IDEMPOTENCY_CONFLICT")) throw new Error("IDEMPOTENCY_CONFLICT");
    if (message.includes("NOT_FOUND")) throw new Error("NOT_FOUND");
    throw new Error("DATABASE_OPERATION_FAILED");
  }
  return result.data;
}

function asRecord(value: unknown): JsonRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("DATABASE_RESPONSE_INVALID");
  }
  return value as JsonRecord;
}

function createRepository(admin: SupabaseClient): CommentaryRepository {
  return {
    async createCase(ownerId, input) {
      const result = await admin.rpc("commentary_create_case", {
        p_owner_id: ownerId,
        p_idempotency_key: input.idempotencyKey,
        p_mode: input.mode,
        p_topic: input.topic,
        p_title: input.title,
        p_instruction: input.instruction,
        p_source_urls: input.sourceUrls,
      });
      const payload = asRecord(unwrap(result));
      return asRecord(payload.case);
    },

    async listCases(ownerId) {
      const result = await admin
        .from("commentary_cases")
        .select("*")
        .eq("owner_id", ownerId)
        .order("created_at", { ascending: false })
        .limit(100);
      return unwrap(result) as JsonRecord[];
    },

    async getCase(ownerId, caseId) {
      const result = await admin
        .from("commentary_cases")
        .select("*")
        .eq("id", caseId)
        .eq("owner_id", ownerId)
        .maybeSingle();
      const row = unwrap(result);
      return row ? asRecord(row) : null;
    },

    async addSources(ownerId, caseId, urls) {
      const result = await admin.rpc("commentary_add_sources", {
        p_owner_id: ownerId,
        p_case_id: caseId,
        p_urls: urls,
      });
      return unwrap(result) as JsonRecord[];
    },

    async createDraft(ownerId, caseId, input) {
      const result = await admin.rpc("commentary_create_draft", {
        p_owner_id: ownerId,
        p_case_id: caseId,
        p_expected_version: input.expectedVersion,
        p_content: input.content,
        p_content_sha256: input.sha256,
      });
      const payload = asRecord(unwrap(result));
      return {
        ...asRecord(payload.draft),
        version: payload.version,
      };
    },

    async createApproval(ownerId, caseId, input) {
      const result = await admin.rpc("commentary_create_approval", {
        p_owner_id: ownerId,
        p_case_id: caseId,
        p_version: input.version,
        p_content_sha256: input.sha256,
      });
      return asRecord(unwrap(result));
    },

    async recordBlockedPublication(ownerId, caseId, input) {
      const result = await admin.rpc("commentary_record_blocked_publication", {
        p_owner_id: ownerId,
        p_case_id: caseId,
        p_version: input.version,
        p_content_sha256: input.sha256,
        p_platform: input.platform,
        p_target: input.target,
        p_reason: input.reason,
      });
      unwrap(result);
    },
  };
}

const allowedOrigins = new Set([
  "https://m9wmtcb782-arch.github.io",
]);

function withCors(request: Request, response: Response): Response {
  const origin = request.headers.get("origin");
  const headers = new Headers(response.headers);
  if (origin && allowedOrigins.has(origin)) {
    headers.set("access-control-allow-origin", origin);
    headers.set("vary", "Origin");
    headers.set("access-control-allow-headers", "authorization, apikey, content-type, idempotency-key, if-match");
    headers.set("access-control-allow-methods", "GET, POST, OPTIONS");
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function buildHandler() {
  const url = requiredEnv("SUPABASE_URL");
  const anonKey = requiredEnv("SUPABASE_ANON_KEY");
  const serviceRoleKey = requiredEnv("SUPABASE_SERVICE_ROLE_KEY");

  // User-scoped client is used only to verify the presented JWT with Auth.
  const authClient = createClient(url, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  // This key is never returned to the browser. Repository methods still apply
  // owner_id filters; multi-row writes are transactionally constrained in SQL.
  const adminClient = createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const repository = createRepository(adminClient);
  const api = createCommentaryApi({
    async authenticate(request): Promise<AuthenticatedPrincipal | null> {
      const authorization = request.headers.get("authorization") ?? "";
      const match = authorization.match(/^Bearer\s+(.+)$/i);
      if (!match) return null;
      const { data, error } = await authClient.auth.getUser(match[1]);
      if (error || !data.user?.id) return null;
      return { userId: data.user.id };
    },
    repository,
  });

  return async (request: Request): Promise<Response> => {
    if (request.method === "OPTIONS") {
      return withCors(request, new Response(null, { status: 204 }));
    }
    const incomingUrl = new URL(request.url);
    const prefixes = ["/functions/v1/commentary-api", "/commentary-api"];
    const prefix = prefixes.find((candidate) =>
      incomingUrl.pathname === candidate || incomingUrl.pathname.startsWith(candidate + "/")
    );
    if (prefix) {
      incomingUrl.pathname = incomingUrl.pathname.slice(prefix.length) || "/";
    }
    const rewritten = new Request(incomingUrl, request);
    return withCors(request, await api.fetch(rewritten));
  };
}

let handler: ((request: Request) => Promise<Response>) | null = null;
Deno.serve(async (request: Request) => {
  try {
    handler ??= buildHandler();
    return await handler(request);
  } catch {
    return new Response(JSON.stringify({ error: "COMMENTARY_API_NOT_CONFIGURED" }), {
      status: 503,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    });
  }
});
