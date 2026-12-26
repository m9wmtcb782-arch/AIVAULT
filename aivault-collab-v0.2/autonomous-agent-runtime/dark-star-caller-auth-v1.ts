/**
 * Dark Star caller authentication adapter v1 — isolated prototype / NOT DEPLOYED.
 * Requires server-only Supabase Auth getUser(token) and a private task-access resolver.
 * Never trusts body-supplied identity, tenant, scopes, agent, cost, or risk.
 * Does not accept query-string or WebSocket-subprotocol credentials.
 */
import type { DarkStarTrustedCaller } from "./dark-star-tool-policy-v1.ts";

export type DarkStarCallerAuthDependencies = {
  auth: { getUser(token: string): Promise<{ id: string } | null> };
  taskAccess: {
    resolve(userId: string, taskId: string): Promise<{
      ownerUserId: string;
      tenantId: string;
      authorizedTaskIds: readonly string[];
      grantedScopes: readonly string[];
    } | null>;
  };
};

export function extractDarkStarBearerToken(request: Request): string {
  const match = /^Bearer\s+([^\s]+)$/i.exec((request.headers.get("authorization") ?? "").trim());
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
  if (!user?.id?.trim()) throw new Error("INVALID_AUTH");
  if (typeof requestedTaskId !== "string" || !requestedTaskId.trim()) throw new Error("TASK_ID_REQUIRED");

  const taskId = requestedTaskId.trim();
  const grant = await dependencies.taskAccess.resolve(user.id, taskId);
  if (!grant) throw new Error("TASK_NOT_AUTHORIZED");
  if (grant.ownerUserId !== user.id) throw new Error("OWNER_MISMATCH");
  if (!grant.tenantId || !grant.authorizedTaskIds.includes(taskId)) throw new Error("TASK_GRANT_INVALID");

  const readScopes = [...new Set(grant.grantedScopes.filter(
    scope => typeof scope === "string" && /^tool:[a-z0-9._-]+\.read$/.test(scope),
  ))];

  return Object.freeze({
    principalUserId: user.id,
    ownerUserId: grant.ownerUserId,
    tenantId: grant.tenantId,
    agentId: "technical-dark-star",
    taskId,
    authorizedTaskIds: Object.freeze([taskId]),
    grantedScopes: Object.freeze(readScopes),
  });
}
