import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  generateOpaqueToken,
  isPlainObject,
  isValidOpaqueToken,
  sha256Hex,
  validateConsent,
} from "../_shared/compute-core-v1.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
  throw new Error("Missing required Supabase server configuration");
}

const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const MAX_BODY_BYTES = 16 * 1024;
const ALLOWED_ORIGINS = new Set(
  (Deno.env.get("AIVAULT_COMPUTE_ALLOWED_ORIGINS") ?? "")
    .split(",").map((value) => value.trim()).filter(Boolean),
);
const BASE_HEADERS = {
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-aivault-node-token",
  "Vary": "Origin",
};

class ApiError extends Error {
  constructor(public code: string, public status: number) { super(code); }
}

function response(body: unknown, status = 200, origin?: string) {
  const headers = new Headers({ ...BASE_HEADERS, "Content-Type": "application/json; charset=utf-8" });
  if (origin && ALLOWED_ORIGINS.has(origin)) headers.set("Access-Control-Allow-Origin", origin);
  return new Response(JSON.stringify(body), { status, headers });
}

function assertOrigin(request: Request) {
  const origin = request.headers.get("Origin");
  if (origin && !ALLOWED_ORIGINS.has(origin)) throw new ApiError("ORIGIN_NOT_ALLOWED", 403);
  return origin ?? undefined;
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  const declared = Number(request.headers.get("Content-Length") ?? "0");
  if (declared > MAX_BODY_BYTES) throw new ApiError("BODY_TOO_LARGE", 413);
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) throw new ApiError("BODY_TOO_LARGE", 413);
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new ApiError("INVALID_JSON", 400); }
  if (!isPlainObject(value)) throw new ApiError("INVALID_BODY", 400);
  return value;
}

async function authenticatedUser(request: Request) {
  const header = request.headers.get("Authorization") ?? "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) throw new ApiError("AUTH_REQUIRED", 401);
  const { data, error } = await admin.auth.getUser(match[1]);
  if (error || !data.user || data.user.is_anonymous === true) {
    throw new ApiError("AUTH_INVALID", 401);
  }
  return data.user;
}

async function createConsentedNode(userId: string, body: Record<string, unknown>) {
  let consent;
  try { consent = validateConsent(body); }
  catch (error) { throw new ApiError(error instanceof Error ? error.message : "INVALID_CONSENT", 400); }

  const nodeId = crypto.randomUUID();
  const { error: nodeError } = await admin.from("compute_mesh_nodes").insert({
    node_id: nodeId,
    status: "OFFLINE",
    available: false,
    accelerator: {},
    capability: { enrollment_state: "consented_pending_enrollment" },
  });
  if (nodeError) throw new ApiError("NODE_PLACEHOLDER_CREATE_FAILED", 500);

  const now = new Date().toISOString();
  const { error: ownershipError } = await admin.from("compute_node_ownership").insert({
    node_id: nodeId,
    owner_user_id: userId,
    authorization_status: "consented",
    consented_at: now,
    consent_version: consent.consent_version,
    authorized_task_classes: consent.authorized_task_classes,
    max_cpu_percent: consent.max_cpu_percent,
    max_gpu_percent: consent.max_gpu_percent,
    max_runtime_seconds: consent.max_runtime_seconds,
    max_storage_gb: consent.max_storage_gb,
    allow_public_network: consent.allow_public_network,
  });
  if (ownershipError) {
    await admin.from("compute_mesh_nodes").delete().eq("node_id", nodeId);
    throw new ApiError("NODE_CONSENT_CREATE_FAILED", 500);
  }
  return { node_id: nodeId, authorization_status: "consented", available: false };
}

async function enrollNode(userId: string, body: Record<string, unknown>) {
  const nodeId = body.node_id;
  if (typeof nodeId !== "string" || nodeId.length > 128) throw new ApiError("INVALID_NODE_ID", 400);

  const { data: ownership, error } = await admin.from("compute_node_ownership")
    .select("node_id,authorization_status")
    .eq("node_id", nodeId).eq("owner_user_id", userId).maybeSingle();
  if (error) throw new ApiError("NODE_LOOKUP_FAILED", 500);
  if (!ownership) throw new ApiError("NODE_NOT_FOUND", 404);
  if (ownership.authorization_status !== "consented") {
    throw new ApiError(
      ownership.authorization_status === "enrolled" ? "ALREADY_ENROLLED_ROTATION_NOT_IMPLEMENTED" : "CONSENT_REQUIRED",
      ownership.authorization_status === "enrolled" ? 409 : 403,
    );
  }

  const token = generateOpaqueToken(32);
  const tokenHash = await sha256Hex(token);
  const now = new Date().toISOString();
  const { error: credentialError } = await admin.from("compute_node_credentials")
    .insert({ node_id: nodeId, token_hash: tokenHash, created_at: now, revoked_at: null });
  if (credentialError) throw new ApiError(credentialError.code === "23505" ? "ALREADY_ENROLLED" : "CREDENTIAL_ISSUE_FAILED", credentialError.code === "23505" ? 409 : 500);

  const { error: updateError } = await admin.from("compute_node_ownership")
    .update({ authorization_status: "enrolled", revoked_at: null, updated_at: now })
    .eq("node_id", nodeId).eq("owner_user_id", userId);
  if (updateError) {
    await admin.from("compute_node_credentials").update({ revoked_at: now }).eq("node_id", nodeId);
    throw new ApiError("NODE_ENROLLMENT_FAILED", 500);
  }

  // The raw credential is returned once only. The node stays OFFLINE and unavailable.
  return { node_id: nodeId, authorization_status: "enrolled", node_token: token, token_delivery: "one_time", available: false };
}

async function authenticateNode(request: Request, userId: string) {
  const token = request.headers.get("x-aivault-node-token");
  if (!isValidOpaqueToken(token)) throw new ApiError("NODE_CREDENTIAL_REQUIRED", 401);
  const hash = await sha256Hex(token);
  const { data: credential, error } = await admin.from("compute_node_credentials")
    .select("node_id,revoked_at").eq("token_hash", hash).maybeSingle();
  if (error) throw new ApiError("NODE_AUTH_LOOKUP_FAILED", 500);
  if (!credential || credential.revoked_at) throw new ApiError("NODE_CREDENTIAL_INVALID", 401);

  const { data: ownership, error: ownerError } = await admin.from("compute_node_ownership")
    .select("node_id,owner_user_id,authorization_status").eq("node_id", credential.node_id).maybeSingle();
  if (ownerError) throw new ApiError("NODE_OWNERSHIP_LOOKUP_FAILED", 500);
  if (!ownership || ownership.owner_user_id !== userId) throw new ApiError("NODE_OWNER_MISMATCH", 403);
  if (ownership.authorization_status !== "enrolled") throw new ApiError("NODE_NOT_ENROLLED", 403);
  return credential.node_id as string;
}

async function heartbeat(nodeId: string) {
  const now = new Date().toISOString();
  const { error } = await admin.from("compute_mesh_nodes")
    .update({ last_seen: now, status: "READY", available: false, updated_at: now })
    .eq("node_id", nodeId);
  if (error) throw new ApiError("HEARTBEAT_UPDATE_FAILED", 500);
  return { node_id: nodeId, heartbeat_at: now, status: "READY", available: false,
    note: "Heartbeat verified. Scheduling remains disabled until benchmark and scheduler gates are implemented." };
}

async function revokeNode(userId: string, body: Record<string, unknown>) {
  const nodeId = body.node_id;
  if (typeof nodeId !== "string" || nodeId.length > 128) throw new ApiError("INVALID_NODE_ID", 400);
  const now = new Date().toISOString();
  const { data, error } = await admin.from("compute_node_ownership")
    .update({ authorization_status: "revoked", revoked_at: now, updated_at: now })
    .eq("node_id", nodeId).eq("owner_user_id", userId)
    .select("node_id").maybeSingle();
  if (error) throw new ApiError("NODE_REVOKE_FAILED", 500);
  if (!data) throw new ApiError("NODE_NOT_FOUND", 404);

  const { error: credentialError } = await admin.from("compute_node_credentials")
    .update({ revoked_at: now }).eq("node_id", nodeId);
  if (credentialError) throw new ApiError("CREDENTIAL_REVOKE_FAILED", 500);

  const { error: nodeError } = await admin.from("compute_mesh_nodes")
    .update({ status: "OFFLINE", available: false, updated_at: now }).eq("node_id", nodeId);
  if (nodeError) throw new ApiError("NODE_DISABLE_FAILED", 500);
  return { node_id: nodeId, authorization_status: "revoked", revoked_at: now };
}

Deno.serve(async (request: Request) => {
  let origin: string | undefined;
  try {
    origin = assertOrigin(request);
    if (request.method === "OPTIONS") {
      if (!origin) return new Response(null, { status: 204, headers: BASE_HEADERS });
      return new Response(null, { status: 204, headers: { ...BASE_HEADERS, "Access-Control-Allow-Origin": origin } });
    }
    if (request.method !== "POST") throw new ApiError("METHOD_NOT_ALLOWED", 405);

    const user = await authenticatedUser(request);
    const body = await readBody(request);
    const action = body.action;

    if (action === "consent") {
      return response({ success: true, ...await createConsentedNode(user.id, body) }, 201, origin);
    }
    if (action === "enroll") {
      return response({ success: true, ...await enrollNode(user.id, body) }, 200, origin);
    }
    if (action === "heartbeat") {
      const nodeId = await authenticateNode(request, user.id);
      return response({ success: true, ...await heartbeat(nodeId) }, 200, origin);
    }
    if (action === "lease") {
      const assignmentId = body.assignment_id;
      if (typeof assignmentId !== "string" || assignmentId.length < 1 || assignmentId.length > 128) {
        throw new ApiError("INVALID_ASSIGNMENT_ID", 400);
      }
      const nodeId = await authenticateNode(request, user.id);
      const leaseToken = generateOpaqueToken(32);
      const leaseTokenHash = await sha256Hex(leaseToken);
      const { data: lease, error: leaseError } = await admin.rpc("claim_compute_assignment_lease_v1", {
        p_node_id: nodeId,
        p_assignment_id: assignmentId,
        p_lease_token_hash: leaseTokenHash,
        p_lease_seconds: 60,
      });
      if (leaseError) throw new ApiError("LEASE_ENGINE_UNAVAILABLE", 503);
      if (!isPlainObject(lease) || lease.success !== true) {
        const code = isPlainObject(lease) && typeof lease.error === "string" ? lease.error : "LEASE_REJECTED";
        const status = code === "NODE_SCOPE_NOT_AUTHORIZED" ? 403 :
          code === "ASSIGNMENT_NOT_OWNED" ? 403 :
          code === "NODE_NOT_DISPATCHABLE" || code === "FRESH_BENCHMARK_REQUIRED" ? 409 : 409;
        throw new ApiError(code, status);
      }
      return response({
        success: true,
        lease: { ...lease, lease_token: leaseToken, token_delivery: "one_time" },
      }, 200, origin);
    }
    if (action === "revoke") {
      return response({ success: true, ...await revokeNode(user.id, body) }, 200, origin);
    }
    throw new ApiError("ACTION_NOT_SUPPORTED", 400);
  } catch (error) {
    const apiError = error instanceof ApiError ? error : new ApiError("INTERNAL_ERROR", 500);
    if (apiError.status >= 500) console.error("Compute Core v1 request failed", apiError.code);
    return response({ success: false, error: apiError.code }, apiError.status, origin);
  }
});
