/**
 * Dark Star trusted caller context builder v1 — isolated prototype / NOT DEPLOYED.
 *
 * The verifier must call Supabase Auth getUser(accessToken) using a server-side
 * Supabase client. The task resolver must read authoritative owner/tenant/task
 * and tool-scope records from a private server-side repository.
 *
 * Do not construct either dependency from request-body values. Do not expose
 * the Service Role key or these dependencies to OpenClaw tools or model code.
 */
import type { DarkStarTrustedCaller } from "./dark-star-tool-policy-v1.ts";

export type VerifiedAuthUser = { id: string };

export type DarkStarTaskAuthority = {
  taskId: string;
  ownerUserId: string;
  tenantId: string;
  status: "ACTIVE" | "QUEUED" | "RUNNING";
  allowedToolScopes: readonly string[];
};

export type DarkStarAuthVerifier = {
  getUser(accessToken: string): Promise<VerifiedAuthUser | null>;
};

export type DarkStarTaskAuthorityResolver = {
  resolveTask(taskId: string): Promise<DarkStarTaskAuthority | null>;
};

export type DarkStarAuthContextInput = {
  authorizationHeader: string | null;
  requestedTaskId: string;
};

export class DarkStarTrustedContextBuilderV1 {
  constructor(
    private readonly auth: DarkStarAuthVerifier,
    private readonly tasks: DarkStarTaskAuthorityResolver,
  ) {}

  async build(input: DarkStarAuthContextInput): Promise<DarkStarTrustedCaller> {
    const header = input.authorizationHeader;
    if (typeof header !== "string" || !/^Bearer\s+\S+$/i.test(header.trim())) {
      throw new Error("CALLER_UNAUTHENTICATED");
    }

    const token = header.trim().replace(/^Bearer\s+/i, "");
    const user = await this.auth.getUser(token);
    if (!user || typeof user.id !== "string" || !user.id.trim()) {
      throw new Error("CALLER_UNAUTHENTICATED");
    }

    const taskId = typeof input.requestedTaskId === "string" ? input.requestedTaskId.trim() : "";
    if (!taskId) throw new Error("TASK_CONTEXT_MISSING");

    const authority = await this.tasks.resolveTask(taskId);
    if (!authority || authority.taskId !== taskId) throw new Error("TASK_NOT_AUTHORIZED");
    if (authority.ownerUserId !== user.id) throw new Error("OWNER_MISMATCH");
    if (!authority.tenantId || !["ACTIVE", "QUEUED", "RUNNING"].includes(authority.status)) {
      throw new Error("TASK_NOT_AUTHORIZED");
    }

    const scopes = [...new Set(authority.allowedToolScopes.filter(
      scope => typeof scope === "string" && /^tool:[a-z0-9._-]+\.read$/.test(scope),
    ))];

    return Object.freeze({
      principalUserId: user.id,
      ownerUserId: authority.ownerUserId,
      tenantId: authority.tenantId,
      agentId: "technical-dark-star",
      taskId: authority.taskId,
      authorizedTaskIds: Object.freeze([authority.taskId]),
      grantedScopes: Object.freeze(scopes),
    });
  }
}
