// Channel adapters with fail-closed sender allowlists. Secrets are referenced by name only.

export const CHANNELS = Object.freeze(["web-local", "telegram", "discord", "line"]);

function redact(value) {
  if (typeof value !== "string" || value.length === 0) return value;
  return "[redacted]";
}

export function createChannelRouter({ channels = {}, resolveSecret = null, log = null } = {}) {
  const logs = [];
  const writeLog = (entry) => {
    logs.push(entry);
    if (typeof log === "function") log(entry);
  };

  function channelConfig(name) {
    return channels[name] ?? { enabled: false, allowFrom: [] };
  }

  return {
    logs,
    route(message = {}) {
      const channel = String(message.channel ?? "");
      if (!CHANNELS.includes(channel)) return { ok: false, code: "UNKNOWN_CHANNEL", channel };
      const cfg = channelConfig(channel);
      if (cfg.enabled === false) return { ok: false, code: "CHANNEL_DISABLED", channel };
      const allow = Array.isArray(cfg.allowFrom) ? cfg.allowFrom.map(String) : [];
      const sender = message.senderId == null ? "" : String(message.senderId);
      if (allow.length === 0 || !allow.includes(sender)) {
        writeLog({ event: "sender_rejected", channel, senderId: sender });
        return { ok: false, code: "SENDER_NOT_ALLOWLISTED", channel };
      }
      // Resolve secret by name only; never include the value in results or logs.
      let secretPresent = false;
      if (cfg.tokenSecretName && typeof resolveSecret === "function") {
        const v = resolveSecret(cfg.tokenSecretName);
        secretPresent = typeof v === "string" && v.length > 0;
      }
      writeLog({ event: "routed", channel, senderId: sender, secretName: cfg.tokenSecretName ?? null, secretPresent });
      return {
        ok: true,
        channel,
        senderId: sender,
        text: String(message.text ?? ""),
        sessionKey: "channel:" + channel + ":" + sender,
        secretName: cfg.tokenSecretName ?? null,
        secretPresent,
      };
    },
    diagnostics() {
      return logs.map((e) => ({ ...e }));
    },
    redact,
  };
}
