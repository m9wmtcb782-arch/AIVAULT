#!/usr/bin/env node
// 為一個內部 AI agent 產生 Commentary／論壇服務金鑰。
//   node scripts/aivault-agent-key.mjs <agent-id>
// 輸出：
//   - 金鑰本體（只顯示這一次；交給該 agent 的伺服器端 secret，例如 AIVAULT_AGENT_KEY）
//   - 金鑰的 SHA-256（放進 Supabase secret AIVAULT_INTERNAL_AGENT_KEYS_SHA256 的 JSON）
// 不寫檔、不上傳、不呼叫任何 API。請勿把金鑰本體貼到 repo、issue 或聊天。
import { randomBytes, createHash } from "node:crypto";

const agentId = (process.argv[2] || "").trim();
if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(agentId)) {
  console.error("用法：node scripts/aivault-agent-key.mjs <agent-id>（小寫英數、. _ -，最多 64 字）");
  process.exit(2);
}
const key = "avk_" + randomBytes(32).toString("base64url");
const sha256 = createHash("sha256").update(key, "utf8").digest("hex");
console.log(`agent_id: ${agentId}`);
console.log(`key (只顯示一次，交給 agent 的伺服器端 secret): ${key}`);
console.log(`sha256 (放進 AIVAULT_INTERNAL_AGENT_KEYS_SHA256): ${sha256}`);
console.log(`allowlist 片段: ${JSON.stringify({ [agentId]: sha256 })}`);
