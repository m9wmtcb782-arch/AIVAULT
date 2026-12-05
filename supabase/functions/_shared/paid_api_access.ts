// 付費／計費 API 的「僅限開發者」閘門（預設全關、預設拒絕）。
//
// 一次呼叫要通過，必須依序全部成立：
//   1. 全域開關已開：環境變數 AIVAULT_PAID_API_ENABLED 為 "1" 或 "true"（未設定＝關閉，任何人都不行）。
//   2. 呼叫者身分只有兩種：
//        a. 開發者使用者：Supabase Auth 驗證過的 access token，且 user id 在伺服器端名單
//           AIVAULT_DEVELOPER_USER_IDS（逗號分隔 UUID）內。名單為空＝沒有人可進。
//           只看伺服器端驗證出的 user id；不看 user_metadata、app_metadata 或任何前端宣告。
//        b. 內部 agent：PR #123 的 X-AIVAULT-Agent-Id + X-AIVAULT-Agent-Key（雜湊 allowlist、可個別撤銷）。
//   3. 沒超過每位呼叫者每日上限 AIVAULT_PAID_API_DAILY_CAP（預設 50；0＝全部拒絕）。
// 匿名與一般登入使用者一律 403。不綁任何 AI provider。
//
// 每日上限是「每個 Edge Function 實例」的記憶體計數（盡力而為，冷啟動會歸零、多實例各自計算），
// 不能取代各 provider 後台的花費上限。

import {
  commentaryAuthenticatorFromEnv,
  type CommentaryPrincipal,
} from "./commentary_access_guard.ts";

export const PAID_API_ENABLED_ENV = "AIVAULT_PAID_API_ENABLED";
export const DEVELOPER_IDS_ENV = "AIVAULT_DEVELOPER_USER_IDS";
export const DAILY_CAP_ENV = "AIVAULT_PAID_API_DAILY_CAP";
export const DEFAULT_DAILY_CAP = 50;

export const PAID_API_DISABLED = "PAID_API_DISABLED";
export const PAID_API_FORBIDDEN = "PAID_API_FORBIDDEN";
export const PAID_API_DAILY_CAP_REACHED = "PAID_API_DAILY_CAP_REACHED";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type EnvGetter = (name: string) => string | undefined;
const denoEnv: EnvGetter = (n) => { try { return Deno.env.get(n); } catch { return undefined; } };

export function paidApiEnabled(env: EnvGetter = denoEnv): boolean {
  const v = (env(PAID_API_ENABLED_ENV) ?? "").trim().toLowerCase();
  return v === "1" || v === "true";
}

export function parseDeveloperUserIds(raw: string | undefined | null): Set<string> {
  return new Set(
    (raw ?? "").split(",").map((s) => s.trim().toLowerCase()).filter((s) => UUID_RE.test(s)),
  );
}

export function parseDailyCap(raw: string | undefined | null): number {
  if (raw === undefined || raw === null || raw.trim() === "") return DEFAULT_DAILY_CAP;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_DAILY_CAP;
}

export interface UsageCounter {
  /** 這次呼叫後的今日次數（已含本次）。 */
  hit(callerKey: string, day: string): number;
}

export function createMemoryUsageCounter(): UsageCounter {
  const counts = new Map<string, number>();
  return {
    hit(callerKey, day) {
      for (const k of counts.keys()) if (!k.startsWith(day + "|")) counts.delete(k);
      const key = day + "|" + callerKey;
      const n = (counts.get(key) ?? 0) + 1;
      counts.set(key, n);
      return n;
    },
  };
}
const sharedCounter = createMemoryUsageCounter();

export interface PaidApiGuardConfig {
  enabled: boolean;
  authenticate(request: Request): Promise<CommentaryPrincipal | null>;
  developerUserIds: Set<string>;
  dailyCap: number;
  counter?: UsageCounter;
  now?: () => Date;
}

export type PaidApiDecision =
  | { ok: true; principal: CommentaryPrincipal; caller: string }
  | { ok: false; status: 403 | 429; code: string };

export async function decidePaidApiAccess(request: Request, cfg: PaidApiGuardConfig): Promise<PaidApiDecision> {
  if (!cfg.enabled) return { ok: false, status: 403, code: PAID_API_DISABLED };
  const principal = await cfg.authenticate(request).catch(() => null);
  if (!principal) return { ok: false, status: 403, code: PAID_API_FORBIDDEN };
  let caller: string;
  if (principal.kind === "agent") {
    if (!principal.agentId) return { ok: false, status: 403, code: PAID_API_FORBIDDEN };
    caller = "agent:" + principal.agentId;
  } else {
    if (!cfg.developerUserIds.has(principal.userId.toLowerCase())) {
      return { ok: false, status: 403, code: PAID_API_FORBIDDEN };
    }
    caller = "user:" + principal.userId.toLowerCase();
  }
  const day = (cfg.now?.() ?? new Date()).toISOString().slice(0, 10);
  const n = (cfg.counter ?? sharedCounter).hit(caller, day);
  if (n > cfg.dailyCap) return { ok: false, status: 429, code: PAID_API_DAILY_CAP_REACHED };
  return { ok: true, principal, caller };
}

export function paidApiDeniedResponse(code: string, status: number, headers: Record<string, string> = {}): Response {
  const message = code === PAID_API_DISABLED
    ? "Paid API calls are disabled (AIVAULT_PAID_API_ENABLED is not set)."
    : code === PAID_API_DAILY_CAP_REACHED
    ? "Daily paid API cap reached for this caller."
    : "Paid API calls are restricted to developers and authorized internal agents.";
  return new Response(JSON.stringify({ success: false, error: code, message }), {
    status,
    headers: { ...headers, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

/**
 * 在任何會呼叫付費 provider 的處理程式前呼叫：回傳 Response 表示拒絕（直接 return 它），
 * 回傳 null 表示放行。`feature` 只用於呼叫端自己的稽核紀錄。
 */
export async function paidApiGate(
  request: Request,
  _feature: string,
  opts: { env?: EnvGetter; headers?: Record<string, string>; authenticate?: PaidApiGuardConfig["authenticate"] } = {},
): Promise<Response | null> {
  const env = opts.env ?? denoEnv;
  const decision = await decidePaidApiAccess(request, {
    enabled: paidApiEnabled(env),
    authenticate: opts.authenticate ?? commentaryAuthenticatorFromEnv(env),
    developerUserIds: parseDeveloperUserIds(env(DEVELOPER_IDS_ENV)),
    dailyCap: parseDailyCap(env(DAILY_CAP_ENV)),
  });
  return decision.ok ? null : paidApiDeniedResponse(decision.code, decision.status, opts.headers);
}

/**
 * 沒有 HTTP 請求可檢查的內部呼叫點（排程、背景工作迴圈）用：全域開關沒開就丟錯，不呼叫 provider。
 */
export function assertPaidApiEnabled(env: EnvGetter = denoEnv): void {
  if (!paidApiEnabled(env)) throw new Error(PAID_API_DISABLED);
}
