# 社群論壇／Commentary Domain 進入防護

**狀態：** 程式與測試已加入；未部署、未設定 secrets、未修改正式資料庫。

## 規則

- 一般使用者：必須帶 Supabase Auth 登入的 `Authorization: Bearer <access token>`，由伺服器向 Supabase Auth 驗證。讀與寫都一樣。
- 內部 AI（暗星、曙光等）：不用登入，但必須同時帶 `X-AIVAULT-Agent-Id` 和 `X-AIVAULT-Agent-Key`。伺服器只存金鑰的 SHA-256，每個 agent 一把。
- 只寫 AI 名稱、User-Agent 或任何前端旗標都不算數，一律 401。
- 沒設定 secrets 時全部拒絕（fail closed）。

程式：`supabase/functions/_shared/commentary_access_guard.ts`。不綁任何 AI provider。

## 發金鑰／撤銷

1. 產生：`node scripts/aivault-agent-key.mjs technical-dark-star`（agent id 沿用既有 id，例如 `technical-dark-star`、`dawn-light`）。
2. 金鑰本體只交給該 agent 的伺服器端 secret（例如 `AIVAULT_AGENT_KEY`），不可放瀏覽器、repo 或聊天。
3. 把 SHA-256 加進 Supabase secret `AIVAULT_INTERNAL_AGENT_KEYS_SHA256`（JSON，見 `.env.example`）。輪替時同一個 agent 可暫時放兩個雜湊（陣列）。
4. 撤銷單一 agent：從 JSON 移除它的雜湊，或把 id 加進 `AIVAULT_REVOKED_AGENT_IDS`。
5. 設定 `AIVAULT_AGENT_OWNER_USER_ID`：agent 代表哪個擁有者帳號存取資料（沿用 owner-scoped 資料模型）。

## 接上 Commentary API（PR #121 合併後）

`supabase/functions/commentary-api/index.ts` 目前的 `authenticate` 只接受使用者 JWT。改成：

```ts
import { commentaryAuthenticatorFromEnv, COMMENTARY_ACCESS_CORS_HEADERS } from "../_shared/commentary_access_guard.ts";
// ...
const api = createCommentaryApi({ authenticate: commentaryAuthenticatorFromEnv(), repository });
// CORS：access-control-allow-headers 改用 COMMENTARY_ACCESS_CORS_HEADERS + ", idempotency-key, if-match"
```

其他論壇端點可用 `withCommentaryAccessGuard(authenticate, handler)` 包起來，未通過就回 401，handler 不會執行。

## 資料庫端

Commentary 資料表（PR #121 的 `supabase/proposals/commentary_schema_v1.sql`）已撤銷 anon 權限，authenticated 只能讀自己的資料，寫入只走伺服器端 RPC。內部 agent 不直接連資料庫，只經過 Edge Function。因此這次不需要新的 migration。
