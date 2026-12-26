// Built-in free mail provider presets. Pure ESM, zero dependencies.
// Passwords are returned only to the mail transport. Diagnostics must use inspectMailConfig.

export const MAIL_PRESETS = Object.freeze({
  gmail: Object.freeze({
    smtp: Object.freeze({ host: "smtp.gmail.com", port: 465, secure: true, starttls: false }),
    imap: Object.freeze({ host: "imap.gmail.com", port: 993, secure: true }),
  }),
  outlook: Object.freeze({
    smtp: Object.freeze({ host: "smtp-mail.outlook.com", port: 587, secure: false, starttls: true }),
    imap: Object.freeze({ host: "outlook.office365.com", port: 993, secure: true }),
  }),
  custom: Object.freeze({
    smtp: Object.freeze({ host: "", port: 465, secure: false, starttls: false }),
    imap: Object.freeze({ host: "", port: 993, secure: true }),
  }),
});

const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);

function text(value) {
  return String(value ?? "").trim();
}

function present(value) {
  return text(value) !== "";
}

function parseBool(value) {
  if (!present(value)) return undefined;
  const s = text(value).toLowerCase();
  if (s === "true" || s === "1" || s === "yes") return true;
  if (s === "false" || s === "0" || s === "no") return false;
  return undefined;
}

function parsePort(value) {
  if (!present(value)) return undefined;
  const n = Number(text(value));
  if (!Number.isInteger(n) || n <= 0 || n > 65535) return undefined;
  return n;
}

function domainOf(value) {
  const s = text(value).toLowerCase();
  const at = s.lastIndexOf("@");
  if (at < 0 || at === s.length - 1) return "";
  return s.slice(at + 1);
}

function providerFromDomain(domain) {
  if (domain === "gmail.com" || domain === "googlemail.com") return "gmail";
  if (domain === "outlook.com" || domain === "hotmail.com" || domain === "live.com") return "outlook";
  return "";
}

function passwordStatus(value) {
  const s = String(value ?? "");
  return s.length ? "set (len=" + s.length + ")" : "missing";
}

function isLoopback(host) {
  return LOOPBACK.has(text(host).toLowerCase());
}

export function resolveMailConfig(env = process.env) {
  const source = env ?? {};
  const warnings = [];
  const explicitProvider = text(source.DARKSTAR_MAIL_PROVIDER).toLowerCase();
  let provider = "custom";
  let inferredFrom = "default";

  if (explicitProvider) {
    if (explicitProvider === "gmail" || explicitProvider === "outlook" || explicitProvider === "custom") {
      provider = explicitProvider;
      inferredFrom = "DARKSTAR_MAIL_PROVIDER";
    } else {
      warnings.push("DARKSTAR_MAIL_PROVIDER is not gmail, outlook, or custom; using custom");
      inferredFrom = "DARKSTAR_MAIL_PROVIDER";
    }
  } else {
    const candidates = [
      ["DARKSTAR_SMTP_USER", source.DARKSTAR_SMTP_USER],
      ["DARKSTAR_SMTP_FROM", source.DARKSTAR_SMTP_FROM],
      ["DARKSTAR_EMAIL_FROM", source.DARKSTAR_EMAIL_FROM],
      ["DARKSTAR_IMAP_USER", source.DARKSTAR_IMAP_USER],
    ];
    for (const [name, value] of candidates) {
      const matched = providerFromDomain(domainOf(value));
      if (matched) {
        provider = matched;
        inferredFrom = name;
        break;
      }
      if (domainOf(value) && inferredFrom === "default") inferredFrom = name;
    }
  }

  const preset = MAIL_PRESETS[provider] ?? MAIL_PRESETS.custom;
  const smtpUser = text(source.DARKSTAR_SMTP_USER);
  const imapUser = present(source.DARKSTAR_IMAP_USER) ? text(source.DARKSTAR_IMAP_USER) : smtpUser;
  const smtpPass = String(source.DARKSTAR_SMTP_PASS ?? "");
  const imapPass = present(source.DARKSTAR_IMAP_PASS) ? String(source.DARKSTAR_IMAP_PASS) : smtpPass;
  const from = present(source.DARKSTAR_EMAIL_FROM)
    ? text(source.DARKSTAR_EMAIL_FROM)
    : present(source.DARKSTAR_SMTP_FROM)
      ? text(source.DARKSTAR_SMTP_FROM)
      : smtpUser;

  const explicitSmtpHost = present(source.DARKSTAR_SMTP_HOST);
  const explicitImapHost = present(source.DARKSTAR_IMAP_HOST);
  const smtpHost = explicitSmtpHost ? text(source.DARKSTAR_SMTP_HOST) : preset.smtp.host;
  const imapHost = explicitImapHost ? text(source.DARKSTAR_IMAP_HOST) : preset.imap.host;

  const explicitSmtpPort = parsePort(source.DARKSTAR_SMTP_PORT);
  const explicitImapPort = parsePort(source.DARKSTAR_IMAP_PORT);
  if (present(source.DARKSTAR_SMTP_PORT) && explicitSmtpPort === undefined) warnings.push("DARKSTAR_SMTP_PORT is not a valid port");
  if (present(source.DARKSTAR_IMAP_PORT) && explicitImapPort === undefined) warnings.push("DARKSTAR_IMAP_PORT is not a valid port");

  const loopbackSmtp = explicitSmtpHost && isLoopback(smtpHost);
  let smtpPort = explicitSmtpPort ?? (loopbackSmtp ? 465 : preset.smtp.port);
  let smtpSecure;
  const explicitSmtpSecure = parseBool(source.DARKSTAR_SMTP_SECURE);
  if (present(source.DARKSTAR_SMTP_SECURE) && explicitSmtpSecure === undefined) warnings.push("DARKSTAR_SMTP_SECURE is not a boolean");
  if (explicitSmtpSecure !== undefined) smtpSecure = explicitSmtpSecure;
  else if (loopbackSmtp) smtpSecure = false;
  else smtpSecure = preset.smtp.secure === true || smtpPort === 465;

  let smtpStarttls;
  if (smtpSecure) smtpStarttls = false;
  else if (explicitSmtpPort !== undefined) smtpStarttls = smtpPort !== 465;
  else if (loopbackSmtp) smtpStarttls = false;
  else smtpStarttls = preset.smtp.starttls === true;

  const explicitImapSecure = parseBool(source.DARKSTAR_IMAP_SECURE);
  if (present(source.DARKSTAR_IMAP_SECURE) && explicitImapSecure === undefined) warnings.push("DARKSTAR_IMAP_SECURE is not a boolean");
  const imapPort = explicitImapPort ?? preset.imap.port;
  const imapSecure = explicitImapSecure !== undefined ? explicitImapSecure : preset.imap.secure === true;

  if (smtpSecure && smtpStarttls) warnings.push("SMTP secure and STARTTLS cannot both be required");
  if (provider === "gmail") warnings.push("Gmail requires an app password, not the normal login password");

  return {
    provider,
    inferredFrom,
    warnings,
    smtp: {
      host: smtpHost,
      port: smtpPort,
      secure: smtpSecure,
      starttls: smtpStarttls,
      user: smtpUser,
      from,
      pass: smtpPass,
    },
    imap: {
      host: imapHost,
      port: imapPort,
      secure: imapSecure,
      user: imapUser,
      pass: imapPass,
    },
  };
}

export function inspectMailConfig(env = process.env) {
  const cfg = resolveMailConfig(env);
  const missingFields = [];
  if (!cfg.smtp.host) missingFields.push("DARKSTAR_SMTP_HOST");
  if (!cfg.smtp.user) missingFields.push("DARKSTAR_SMTP_USER");
  if (!cfg.smtp.pass) missingFields.push("DARKSTAR_SMTP_PASS");
  if (!cfg.smtp.from) missingFields.push("DARKSTAR_EMAIL_FROM");
  if (!cfg.imap.host) missingFields.push("DARKSTAR_IMAP_HOST");
  if (!cfg.imap.user) missingFields.push("DARKSTAR_IMAP_USER");
  if (!cfg.imap.pass) missingFields.push("DARKSTAR_IMAP_PASS");
  const smtpPassStatus = passwordStatus(cfg.smtp.pass);
  const imapPassStatus = passwordStatus(cfg.imap.pass);
  return {
    provider: cfg.provider,
    inferredFrom: cfg.inferredFrom,
    ready: missingFields.length === 0,
    missingFields,
    warnings: cfg.warnings.slice(),
    passwordStatus: smtpPassStatus,
    smtp: {
      host: cfg.smtp.host,
      port: cfg.smtp.port,
      secure: cfg.smtp.secure,
      starttls: cfg.smtp.starttls,
      user: cfg.smtp.user,
      from: cfg.smtp.from,
      passStatus: smtpPassStatus,
    },
    imap: {
      host: cfg.imap.host,
      port: cfg.imap.port,
      secure: cfg.imap.secure,
      user: cfg.imap.user,
      passStatus: imapPassStatus,
    },
  };
}
