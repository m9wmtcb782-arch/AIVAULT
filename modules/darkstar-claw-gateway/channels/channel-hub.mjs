// Unified channel hub for Telegram, LINE, and Discord. Off unless enableChannels.
import crypto from "node:crypto";

export function verifyLineSignature(rawBody, signature, secret) {
  if (!secret || !signature) return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest();
  let got;
  try { got = Buffer.from(String(signature), "base64"); } catch { return false; }
  if (got.length !== expected.length) return false;
  return crypto.timingSafeEqual(got, expected);
}

function senderOf(platform, payload) {
  if (platform === "telegram") return String(payload?.message?.from?.id ?? payload?.senderId ?? "");
  if (platform === "discord") return String(payload?.author?.id ?? payload?.senderId ?? "");
  if (platform === "line") return String(payload?.events?.[0]?.source?.userId ?? payload?.senderId ?? "");
  return String(payload?.senderId ?? "");
}

function textOf(platform, payload) {
  if (platform === "telegram") return String(payload?.message?.text ?? payload?.text ?? "");
  if (platform === "discord") return String(payload?.content ?? payload?.text ?? "");
  if (platform === "line") return String(payload?.events?.[0]?.message?.text ?? payload?.text ?? "");
  return String(payload?.text ?? "");
}

export class ChannelHub {
  constructor({ enableChannels = false, allowedSenderIds = [], lineSecret = "", autonomyLoop, audit } = {}) {
    this.enableChannels = enableChannels === true;
    this.allowed = new Set((allowedSenderIds ?? []).map(String));
    this.lineSecret = lineSecret;
    this.autonomyLoop = autonomyLoop;
    this.audit = audit;
  }

  #log(entry) {
    this.audit?.recordDecision?.({ agent: "darkstar", tier: "channel", durationMs: 0, ...entry });
  }

  async handle({ platform, payload = {}, rawBody = "", signature = "" } = {}) {
    const plat = String(platform ?? "");
    if (!this.enableChannels) {
      this.#log({ tool: "channel:" + plat, decision: "DENY", outcome: "BLOCKED", code: "CHANNELS_DISABLED" });
      return { ok: false, code: "CHANNELS_DISABLED" };
    }
    if (!["telegram", "line", "discord"].includes(plat)) {
      this.#log({ tool: "channel:" + plat, decision: "DENY", outcome: "BLOCKED", code: "CHANNEL_UNKNOWN" });
      return { ok: false, code: "CHANNEL_UNKNOWN" };
    }
    if (plat === "line") {
      const body = rawBody || JSON.stringify(payload);
      if (!verifyLineSignature(body, signature, this.lineSecret)) {
        this.#log({ tool: "channel:line", decision: "DENY", outcome: "BLOCKED", code: "INVALID_SIGNATURE" });
        return { ok: false, code: "INVALID_SIGNATURE" };
      }
    }
    const senderId = senderOf(plat, payload);
    if (!senderId || !this.allowed.has(senderId)) {
      this.#log({ tool: "channel:" + plat, decision: "DENY", outcome: "BLOCKED", code: "SENDER_NOT_ALLOWED", senderId });
      return { ok: false, code: "SENDER_NOT_ALLOWED" };
    }
    const envelope = { platform: plat, senderId, text: textOf(plat, payload), goal: textOf(plat, payload) };
    if (!this.autonomyLoop) return { ok: false, code: "AUTONOMY_LOOP_MISSING", envelope };
    const result = await this.autonomyLoop.run(envelope.goal);
    this.#log({ tool: "channel:" + plat, decision: "ALLOW", outcome: result.status ?? "OK", code: result.code ?? null, senderId });
    return { ok: result.ok === true, envelope, result, status: result.status };
  }
}
