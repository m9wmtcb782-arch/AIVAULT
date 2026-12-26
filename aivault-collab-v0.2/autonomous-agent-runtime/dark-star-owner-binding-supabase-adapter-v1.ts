/**
 * Supabase REST adapters for Dark Star owner binding v1.
 * Prototype only / NOT DEPLOYED. Instantiate only inside a server-side Edge Function.
 * The service-role key is injected at runtime and must never be returned or logged.
 */
import type {
  DarkStarOwnerBinding,
  DarkStarOwnerBindingDependencies,
} from "./dark-star-owner-binding-resolver-v1.ts";

export type DarkStarSupabaseOwnerConfig = {
  supabaseUrl: string;
  serviceRoleKey: string;
};

export type DarkStarFetch = (input: string, init: RequestInit) => Promise<Response>;

export function createDarkStarSupabaseOwnerDependencies(
  config: DarkStarSupabaseOwnerConfig,
  fetcher: DarkStarFetch = fetch,
): DarkStarOwnerBindingDependencies {
  const base = config.supabaseUrl.replace(/\/+$/, "");
  const serviceKey = config.serviceRoleKey;
  if (!/^https:\/\//i.test(base) || !serviceKey.trim()) throw new Error("SUPABASE_SERVER_CONFIG_INVALID");

  return {
    auth: {
      async getUser(token: string) {
        if (!token.trim()) return null;
        const response = await fetcher(`${base}/auth/v1/user`, {
          method: "GET",
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${token}`,
            Accept: "application/json",
            "Cache-Control": "no-store",
          },
        });
        if (response.status === 401 || response.status === 403) return null;
        if (!response.ok) throw new Error("SUPABASE_AUTH_LOOKUP_FAILED");
        const data = await response.json() as { id?: unknown };
        if (typeof data?.id !== "string" || !data.id.trim()) return null;
        return { id: data.id };
      },
    },
    bindings: {
      async find(userId: string, agentId: "technical-dark-star"): Promise<DarkStarOwnerBinding | null> {
        const query = new URLSearchParams({
          select: "owner_user_id,agent_id,status,granted_scopes,approved_at,approved_by",
          owner_user_id: `eq.${userId}`,
          agent_id: `eq.${agentId}`,
          limit: "2",
        });
        const response = await fetcher(`${base}/rest/v1/dark_star_runtime_owner_bindings?${query.toString()}`, {
          method: "GET",
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            Accept: "application/json",
            "Cache-Control": "no-store",
          },
        });
        if (!response.ok) throw new Error("OWNER_BINDING_LOOKUP_FAILED");
        const rows = await response.json() as unknown;
        if (!Array.isArray(rows) || rows.length === 0) return null;
        if (rows.length !== 1) throw new Error("OWNER_BINDING_LOOKUP_AMBIGUOUS");
        const row = rows[0] as Record<string, unknown>;
        const validStatus = row.status === "pending" || row.status === "active" || row.status === "revoked";
        if (
          typeof row.owner_user_id !== "string" ||
          row.agent_id !== "technical-dark-star" ||
          !validStatus ||
          !Array.isArray(row.granted_scopes) ||
          !row.granted_scopes.every((scope: unknown) => typeof scope === "string") ||
          (row.approved_at !== null && typeof row.approved_at !== "string") ||
          (row.approved_by !== null && typeof row.approved_by !== "string")
        ) throw new Error("OWNER_BINDING_RECORD_INVALID");

        return {
          ownerUserId: row.owner_user_id,
          agentId: "technical-dark-star",
          status: row.status,
          grantedScopes: row.granted_scopes,
          approvedAt: row.approved_at,
          approvedBy: row.approved_by,
        };
      },
    },
  };
}
