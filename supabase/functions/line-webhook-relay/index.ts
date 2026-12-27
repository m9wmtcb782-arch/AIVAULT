// LINE webhook relay — Deno 進入點（verify_jwt=false）。
// 既有合約：POST / 寫入 line_inbox；/pull 以 x-relay-secret 取件。
// 新增：免費 Reply API 即時回覆、/intake 雲端建檔、/voice-ws 電話秘書語音中繼。
// 尚未部署：NOT VERIFIED。密鑰只從環境變數讀取。
import { handleLineWebhookRelayRequest } from "./handler.mjs";

Deno.serve((req: Request) =>
  handleLineWebhookRelayRequest(req, Deno.env.toObject(), {
    upgradeWebSocket: (r: Request) => Deno.upgradeWebSocket(r),
  })
);
