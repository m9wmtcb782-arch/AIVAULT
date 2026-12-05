// 社群論壇／Commentary Domain 的伺服器端進入防護（預設拒絕）。
//
// 只有兩種呼叫者可以通過：
//   1. 一般使用者：Authorization: Bearer <Supabase Auth access token>，由 Supabase Auth 驗證。
//   2. 我們自己的內部 AI（暗星、曙光等）：同時帶
//        X-AIVAULT-Agent-Id:  <agent id，例如 technical-dark-star、dawn-light>
//        X-AIVAULT-Agent-Key: <該 agent 專屬的服務金鑰>
//      伺服器只保存金鑰的 SHA-256（Supabase secret AIVAULT_INTERNAL_AGENT_KEYS_SHA256），
//      每個 agent 一把，可個別撤銷（移除雜湊，或列入 AIVAULT_REVOKED_AGENT_IDS）。
//
// 不以名稱、User-Agent、body 欄位或任何前端旗標辨識 AI：只帶 agent id 沒有正確金鑰一律拒絕。
// 不綁定任何 AI provider；金鑰與 provider 無關。
// 內部 agent 以 AIVAULT_AGENT_OWNER_USER_ID 的擁有者範圍存取資料（沿用既有 owner-scoped 資料模型）；
// 未設定時 agent 通道關閉（fail closed）。

export const AGENT_ID_HEADER = "x-aivault-agent-id";
export const AGENT_KEY_HEADER = "x-aivault-agent-key";
export const COMMENTARY_ACCESS_CORS_HEADERS = `authorization, apikey, content-type, ${AGENT_ID_HEADER}, ${AGENT_KEY_HEADER}`;

export interface CommentaryPrincipal {
  /** 資料存取所用的擁有者 user id（使用者本人，或 agent 代表的擁有者）。 */
  userId: string;
  kind: "user" | "agent";
  /** 只有 kind === "agent" 時存在，用於稽核紀錄。 */
  agentId?: string;
}

export interface CommentaryAccessConfig {
  /** 驗證 Supabase Auth access token，成功回傳 user id，失敗回傳 null。 */
  verifyUserJwt(token: string): Promise<string | null>;
  /** agent id → 允許的金鑰 SHA-256（hex）。 */
  agentKeyHashes: Record<string, string[]>;
  revokedAgentIds?: Iterable<string>;
  agentOwnerUserId?: string | null;
}

const AGENT_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIN_AGENT_KEY_LENGTH = 32;
const MAX_AGENT_KEY_LENGTH = 256;

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}

/**
 * 解析 AIVAULT_INTERNAL_AGENT_KEYS_SHA256，例如
 *   {"technical-dark-star":"<64 hex>","dawn-light":["<新 hex>","<輪替中的舊 hex>"]}
 * 任何格式錯誤都回傳空清單（agent 通道關閉），不拋出、不記錄內容。
 */
export function parseAgentKeyAllowlist(raw: string | undefined | null): Record<string, string[]> {
  if (!raw || !raw.trim()) return {};
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return {}; }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
  const out: Record<string, string[]> = {};
  for (const [agentId, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!AGENT_ID_RE.test(agentId)) continue;
    const list = (Array.isArray(value) ? value : [value])
      .filter((h): h is string => typeof h === "string")
      .map((h) => h.trim().toLowerCase())
      .filter((h) => SHA256_HEX_RE.test(h));
    if (list.length) out[agentId] = list;
  }
  return out;
}

export function parseRevokedAgentIds(raw: string | undefined | null): Set<string> {
  return new Set((raw ?? "").split(",").map((s) => s.trim()).filter(Boolean));
}

function bearerToken(request: Request): string | null {
  const match = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "");
  return match ? match[1] : null;
}

/** 建立 authenticate(request)：通過回傳 principal，否則回傳 null（呼叫端回 401）。 */
export function createCommentaryAuthenticator(config: CommentaryAccessConfig) {
  const revoked = new Set(config.revokedAgentIds ?? []);
  const owner = config.agentOwnerUserId && UUID_RE.test(config.agentOwnerUserId) ? config.agentOwnerUserId : null;

  return async function authenticate(request: Request): Promise<CommentaryPrincipal | null> {
    const agentIdHeader = request.headers.get(AGENT_ID_HEADER);
    const agentKeyHeader = request.headers.get(AGENT_KEY_HEADER);

    // 只要出現任何 agent 標頭，就只走 agent 驗證；失敗不退回使用者驗證。
    if (agentIdHeader !== null || agentKeyHeader !== null) {
      const agentId = (agentIdHeader ?? "").trim();
      const key = agentKeyHeader ?? "";
      if (!owner || !AGENT_ID_RE.test(agentId) || revoked.has(agentId)) return null;
      if (key.length < MIN_AGENT_KEY_LENGTH || key.length > MAX_AGENT_KEY_LENGTH) return null;
      const allowed = config.agentKeyHashes[agentId];
      if (!allowed || !allowed.length) return null;
      const presented = await sha256Hex(key);
      let ok = false;
      for (const h of allowed) ok = timingSafeEqualHex(presented, h) || ok;
      return ok ? { userId: owner, kind: "agent", agentId } : null;
    }

    const token = bearerToken(request);
    if (!token) return null;
    const userId = await config.verifyUserJwt(token).catch(() => null);
    return userId && UUID_RE.test(userId) ? { userId, kind: "user" } : null;
  };
}

/** 以 Supabase Auth REST 端點驗證使用者 token（伺服器端；不需要 service role）。 */
export function supabaseUserJwtVerifier(supabaseUrl: string, anonKey: string, fetchImpl: typeof fetch = fetch) {
  return async (token: string): Promise<string | null> => {
    if (!supabaseUrl || !anonKey) return null;
    const res = await fetchImpl(`${supabaseUrl.replace(/\/+$/, "")}/auth/v1/user`, {
      headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const user = await res.json().catch(() => null) as { id?: unknown } | null;
    return typeof user?.id === "string" ? user.id : null;
  };
}

type EnvGetter = (name: string) => string | undefined;

/** 從 Edge Function 環境變數（Supabase secrets）建立 authenticator。 */
export function commentaryAuthenticatorFromEnv(
  env: EnvGetter = (n) => Deno.env.get(n),
  verifyUserJwt?: (token: string) => Promise<string | null>,
) {
  return createCommentaryAuthenticator({
    verifyUserJwt: verifyUserJwt ?? supabaseUserJwtVerifier(env("SUPABASE_URL") ?? "", env("SUPABASE_ANON_KEY") ?? ""),
    agentKeyHashes: parseAgentKeyAllowlist(env("AIVAULT_INTERNAL_AGENT_KEYS_SHA256")),
    revokedAgentIds: parseRevokedAgentIds(env("AIVAULT_REVOKED_AGENT_IDS")),
    agentOwnerUserId: env("AIVAULT_AGENT_OWNER_USER_ID") ?? null,
  });
}

/**
 * 包住任何論壇／Commentary 端點：未通過驗證時直接回 401，handler 不會被呼叫。
 * OPTIONS（CORS preflight）交給 handler 並傳入 principal = null，handler 只應回 CORS 標頭。
 */
export function withCommentaryAccessGuard(
  authenticate: (request: Request) => Promise<CommentaryPrincipal | null>,
  handler: (request: Request, principal: CommentaryPrincipal | null) => Promise<Response> | Response,
) {
  return async (request: Request): Promise<Response> => {
    if (request.method === "OPTIONS") return await handler(request, null);
    const principal = await authenticate(request).catch(() => null);
    if (!principal) {
      return new Response(JSON.stringify({ error: "UNAUTHENTICATED" }), {
        status: 401,
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
      });
    }
    return await handler(request, principal);
  };
}
