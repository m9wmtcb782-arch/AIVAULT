/**
 * Dark Star owner binding resolver v1 — isolated prototype / NOT DEPLOYED.
 *
 * The binding store adapter must query public.dark_star_runtime_owner_bindings
 * with the verified Supabase Auth user ID and fixed agent ID. It must not accept
 * owner IDs, scopes, approval state, or agent identity from request JSON.
 *
 * No task grant is produced here. Task authorization remains a separate gate.
 */
export type DarkStarOwnerBinding = {
  ownerUserId: string;
  agentId: "technical-dark-star";
  status: "pending" | "active" | "revoked";
  grantedScopes: readonly string[];
  approvedAt: string | null;
  approvedBy: string | null;
};

export type DarkStarOwnerContext = {
  principalUserId: string;
  ownerUserId: string;
  agentId: "technical-dark-star";
  grantedScopes: readonly string[];
};

export type DarkStarOwnerBindingDependencies = {
  auth: { getUser(token: string): Promise<{ id: string } | null> };
  bindings: {
    find(userId: string, agentId: "technical-dark-star"): Promise<DarkStarOwnerBinding | null>;
  };
};

const ALLOWED_SCOPES = new Set(["tool:status.read", "tool:memory.read"]);

export function extractDarkStarOwnerBearer(request: Request): string {
  const match = /^Bearer\s+([^\s]+)$/i.exec((request.headers.get("authorization") ?? "").trim());
  if (!match) throw new Error("AUTH_REQUIRED");
  return match[1];
}

export async function resolveDarkStarOwnerContext(
  request: Request,
  dependencies: DarkStarOwnerBindingDependencies,
): Promise<DarkStarOwnerContext> {
  const token = extractDarkStarOwnerBearer(request);
  const user = await dependencies.auth.getUser(token);
  if (!user?.id?.trim()) throw new Error("INVALID_AUTH");

  const binding = await dependencies.bindings.find(user.id, "technical-dark-star");
  if (!binding) throw new Error("OWNER_BINDING_NOT_FOUND");
  if (binding.ownerUserId !== user.id || binding.agentId !== "technical-dark-star") {
    throw new Error("OWNER_BINDING_MISMATCH");
  }
  if (binding.status !== "active") throw new Error("OWNER_BINDING_NOT_ACTIVE");
  if (!binding.approvedAt || !binding.approvedBy) throw new Error("OWNER_BINDING_APPROVAL_MISSING");

  const scopes = [...new Set(binding.grantedScopes ?? [])];
  if (scopes.length < 1 || scopes.length > ALLOWED_SCOPES.size || scopes.some(scope => !ALLOWED_SCOPES.has(scope))) {
    throw new Error("OWNER_BINDING_SCOPE_INVALID");
  }

  return Object.freeze({
    principalUserId: user.id,
    ownerUserId: binding.ownerUserId,
    agentId: "technical-dark-star",
    grantedScopes: Object.freeze(scopes),
  });
}
