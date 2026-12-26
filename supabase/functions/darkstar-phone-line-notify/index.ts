// AIVAULT 電話秘書 — LINE @799exfwh 推播 Edge Function 進入點（獨立部署用）
// 密鑰只從環境變數讀取。尚未部署：NOT VERIFIED。
// 若要避免超過 Base 1 的 100 個 Edge Function 上限，可改把 handler.mjs 的
// handleLineNotifyRequest 掛載到既有 Edge Function 的子路由（見 README.md）。
import { handleLineNotifyRequest } from "./handler.mjs";

Deno.serve((req: Request) => handleLineNotifyRequest(req, Deno.env.toObject()));
