/**
 * Dark Star caller authentication adapter v1 — isolated prototype / NOT DEPLOYED.
 *
 * Accepts only Authorization: Bearer <Supabase access token>.
 * The auth verifier must call Supabase Auth getUser(token), not decode JWT claims.
 * The task resolver must query trusted server-side data and verify ownership.
 * Request-body task_id is only a lookup key; it never grants access by itself.
 *
 * WebSocket clients must use a short-lived one-time ticket endpoint; this helper
 * intentionally does not accept query-string tokens or WebSocket subprotocols.
 */
import type { DarkStarTrustedCaller } from "./dark-star-tool-policy-v1.ts";

export type VerifiedDarkStarUser = { id: string };

export type DarkStarTaskGrant = {
  ownerUserId: string;
  tenantId: string;
  authorizedTaskIds: readonly string[];
  grantedScopes: readonly string[];
};

export type DarkStarCallerAuthDependencies = {
  auth: {
    getUser(accessToken: string): Promise<VerifiedDarkStarUser | null>;
  };
  taskAccess: {
    resolve(userId: string, taskId: string): Promise<DarkStarTaskGrant | null>;
  };
};

export function extractDarkStarBearerToken(request: Request): string {
  const header = request.headers.get("authorization") || "";
  const match = /^Bearer\s+([^\s]+)$/i.exec(header.trim());
  if (!match) throw new Error("AUTH_REQUIRED");
  return match[1];
}

export async function resolveDarkStarTrustedCaller(
  request: Request,
  requestedTaskId: unknown,
  dependencies: DarkStarCallerAuthDependencies,
): Promise<DarkStarTrustedCaller> {
  const token = extractDarkStarBearerToken(request);
  const user = await dependencies.auth.getUser(token);
  if (!user || typeof user.id !== "string" || !user.id.trim()) throw new Error("INVALID_AUTH");

  if (typeof requestedTaskId !== "string" || !requestedTaskId.trim()) {
    throw new Error("TASK_ID_REQUIRED");
  }
  const taskId = requestedTaskId.trim();
  const grant = await dependencies.taskAccess.resolve(user.id, taskId);
  if (!grant) throw new Error("TASK_NOT_AUTHORIZED");
  if (grant.ownerUserId !== user.id) throw new Error("OWNER_MISMATCH");
  if (!grant.tenantId || !grant.authorizedTaskIds.includes(taskId)) {
    throw new Error("TASK_GRANT_INVALID");
  }

  return Object.freeze({
    principalUserId: user.id,
    ownerUserId: grant.ownerUserId,
    tenantId: grant.tenantId,
    agentId: "technical-dark-star",
    taskId,
    authorizedTaskIds: Object.freeze([...grant.authorizedTaskIds]),
    grantedScopes: Object.freeze([...grant.grantedScopes]),
  });
}
