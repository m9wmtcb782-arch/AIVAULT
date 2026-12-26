// Bridge between IMAP message objects and Dark Star mail shield.
// This module does not connect to an IMAP server or store credentials.
import { createHash } from "node:crypto";
import { classifyEmail, domainOf, extractEmailAddress } from "./classifier-engine.mjs";
import { analyzeEmailSemantics, mergeRuleAndSemanticVerdict } from "./semantic-analyzer.mjs";

export const MAX_PROCESSED_KEYS = 2000;
const AUTH_VALUES = new Set(["pass", "fail", "softfail", "none", "neutral", "temperror", "permerror"]);
const AUTH_FAILURES = new Set(["fail", "softfail", "none", "temperror", "permerror"]);
const REDACTED = "[REDACTED]";

function str(value) {
  if (value == null) return "";
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "" : value.toISOString();
  if (["string", "number", "boolean", "bigint"].includes(typeof value)) return String(value);
  return "";
}

function headerText(value) {
  if (Array.isArray(value)) return value.map(headerText).filter(Boolean).join("; ");
  return str(value);
}

function readHeader(headers, name) {
  if (!headers || typeof headers !== "object") return "";
  const entries = headers instanceof Map ? [...headers] : Object.entries(headers);
  for (const [key, value] of entries) {
    if (str(key).toLowerCase() === name) return headerText(value);
  }
  return "";
}

export function parseAuthenticationResultsHeader(headerValue) {
  const result = { spf: null, dkim: null, dmarc: null };
  let text = headerText(headerValue);
  // Comments may contain semicolons or authentication-like text.
  let previous;
  do {
    previous = text;
    text = text.replace(/\([^()]*\)/g, " ");
  } while (text !== previous);

  const pattern = /(?:^|[\s;:,])(spf|dkim|dmarc)\s*=\s*([a-z]+)\b/gi;
  for (const match of text.matchAll(pattern)) {
    const method = match[1].toLowerCase();
    const value = match[2].toLowerCase();
    if (!AUTH_VALUES.has(value)) continue;
    const current = result[method];
    if (current === null || (!AUTH_FAILURES.has(current) && AUTH_FAILURES.has(value))) {
      result[method] = value;
    }
  }
  return result;
}

function addressText(value) {
  if (value == null) return "";
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) return value.map(addressText).filter(Boolean).join(", ");
  if (typeof value === "object") {
    if (typeof value.text === "string" && value.text.trim()) return value.text.trim();
    if (Array.isArray(value.value)) return addressText(value.value);
    const mailbox = value.mailbox && value.host ? str(value.mailbox) + "@" + str(value.host) : "";
    const address = str(value.address || value.email || mailbox).trim();
    const name = str(value.name).trim();
    return address && name ? name + " <" + address + ">" : address;
  }
  return "";
}

export function computeDedupKey(messageId, uid) {
  const id = str(messageId).trim().toLowerCase();
  if (id) return id;
  const value = str(uid).trim();
  return value ? "uid:" + value : "";
}

export function normalizeImapMessage(rawMsg = {}) {
  const raw = rawMsg && typeof rawMsg === "object" ? rawMsg : {};
  const envelope = raw.envelope && typeof raw.envelope === "object" ? raw.envelope : {};
  const uid = raw.uid ?? null;
  const messageId = str(raw.messageId || raw.message_id || envelope.messageId || readHeader(raw.headers, "message-id")).trim();
  const from = addressText(raw.from ?? raw.fromAddress ?? envelope.from);
  const replyTo = addressText(raw.replyTo ?? raw.reply_to ?? envelope.replyTo ?? readHeader(raw.headers, "reply-to"));
  const authenticationResults = headerText(
    raw.authenticationResults ?? raw.authentication_results ?? raw.auth ?? readHeader(raw.headers, "authentication-results"),
  );
  const parsed = parseAuthenticationResultsHeader(authenticationResults);
  const auth = {};
  for (const method of ["spf", "dkim", "dmarc"]) {
    const direct = str(raw[method]).trim().toLowerCase() || null;
    const recorded = parsed[method];
    auth[method] = recorded && AUTH_FAILURES.has(recorded) ? recorded : direct || recorded || null;
  }

  let flags = [];
  if (Array.isArray(raw.flags) || raw.flags instanceof Set) flags = [...raw.flags].map(str);
  else if (typeof raw.flags === "string") flags = raw.flags.replace(/[()]/g, " ").split(/[\s,]+/).filter(Boolean);
  const seen = flags.some((flag) => flag.trim().toLowerCase() === "\\seen");

  const attachments = (Array.isArray(raw.attachments) ? raw.attachments : [])
    .map((item) => typeof item === "string" ? item : str(item?.filename || item?.name))
    .filter(Boolean);

  const normalized = {
    uid,
    messageId,
    from,
    replyTo,
    subject: str(raw.subject ?? envelope.subject),
    date: str(raw.date ?? envelope.date ?? raw.internalDate),
    body: str(raw.body ?? raw.text),
    authenticationResults,
    spf: auth.spf,
    dkim: auth.dkim,
    dmarc: auth.dmarc,
    attachments,
    flags,
    is_unseen: !(raw.unseen === false || seen),
    dedup_key: computeDedupKey(messageId, uid),
  };
  if (typeof raw.html === "string" && raw.html) normalized.html = raw.html;
  if (Array.isArray(raw.urls)) normalized.urls = raw.urls.map(str).filter(Boolean);
  if (raw.from != null && raw.fromAddress != null) {
    const alternate = addressText(raw.fromAddress);
    if (alternate) normalized.fromAddress = alternate;
  }
  return normalized;
}

function escapeRegExp(value) {
  const special = ".*+?^$()|[]{}\\";
  let out = "";
  for (const ch of value) out += special.includes(ch) ? "\\" + ch : ch;
  return out;
}

export function redactSecrets(text, extraSecrets = []) {
  let output = str(text);
  const variants = new Set();
  const values = Array.isArray(extraSecrets) || extraSecrets instanceof Set ? [...extraSecrets] : [];
  for (const value of values) {
    const secret = str(value);
    if (!secret) continue;
    variants.add(secret);
    if (secret.trim()) variants.add(secret.trim());
    const json = JSON.stringify(secret).slice(1, -1);
    if (json) variants.add(json);
    try { variants.add(encodeURIComponent(secret)); } catch { /* Ignore invalid Unicode. */ }
  }
  for (const secret of [...variants].sort((a, b) => b.length - a.length)) {
    output = output.replace(new RegExp(escapeRegExp(secret), "gi"), () => REDACTED);
  }
  return output
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, REDACTED)
    .replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, REDACTED)
    .replace(/\bgsk_[A-Za-z0-9_-]+/gi, REDACTED)
    .replace(/AIza[A-Za-z0-9_-]+/g, REDACTED)
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)/gi, REDACTED)
    .replace(/\bsk-[A-Za-z0-9_-]+/gi, REDACTED)
    .replace(/\bxox[baprs]-[A-Za-z0-9-]+/gi, REDACTED)
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, REDACTED)
    .replace(/\b(app[_ -]?password|password|passwd|api[_ -]?key|access[_ -]?token|refresh[_ -]?token|client[_ -]?secret|secret|token)\b(\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;&]+)/gi, (_all, name, sep) => name + sep + REDACTED)
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi, (_all, scheme) => scheme + REDACTED + "@");
}

function collectSecrets(options) {
  const secrets = [];
  const semantic = options.semantic && typeof options.semantic === "object" ? options.semantic : {};
  if (Array.isArray(options.redactValues)) {
    for (const value of options.redactValues) if (typeof value === "string" && value) secrets.push(value);
  }
  for (const source of [options, semantic]) {
    for (const key of ["appPassword", "app_password", "password", "apiKey", "api_key", "token", "accessToken", "access_token"]) {
      if (typeof source[key] === "string" && source[key]) secrets.push(source[key]);
    }
  }
  for (const key of ["appPassword", "app_password"]) {
    if (typeof options[key] === "string") {
      const compact = options[key].replace(/\s+/g, "");
      if (compact) secrets.push(compact);
    }
  }
  return secrets;
}

function sanitizeOutput(value, secrets) {
  if (typeof value === "string") return redactSecrets(value, secrets);
  if (typeof value === "number") {
    const text = String(value);
    return redactSecrets(text, secrets) === text ? value : REDACTED;
  }
  if (Array.isArray(value)) return value.map((item) => sanitizeOutput(item, secrets));
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      Object.defineProperty(out, redactSecrets(key, secrets), {
        value: key === "paid_fallback" ? false : sanitizeOutput(item, secrets),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return out;
  }
  return value ?? null;
}

function listOf(value) {
  return Array.isArray(value) || value instanceof Set ? [...value] : [];
}

function loadState(state) {
  const keys = new Set();
  if (!state || typeof state !== "object") return keys;
  const add = (key) => { if (key) keys.add(key); };
  for (const key of [...listOf(state.processedKeys), ...listOf(state.processed_keys)]) add(str(key));
  for (const id of [...listOf(state.processedMessageIds), ...listOf(state.processed_message_ids)]) add(str(id).trim().toLowerCase());
  for (const uid of [...listOf(state.processedUids), ...listOf(state.processed_uids)]) {
    const value = str(uid).trim();
    if (value) add("uid:" + value);
  }
  return keys;
}

function safeDedupKey(key, secrets) {
  if (!key) return "";
  const redacted = redactSecrets(key, secrets);
  if (redacted === key && key.length <= 998) return key;
  let a = 2166136261;
  let b = 5381;
  for (let i = 0; i < redacted.length; i += 1) {
    a = Math.imul(a ^ redacted.charCodeAt(i), 16777619) >>> 0;
    b = (Math.imul(b, 33) ^ redacted.charCodeAt(i)) >>> 0;
  }
  return "redacted:" + a.toString(16) + ":" + b.toString(16);
}

function redactEmail(normalized, secrets) {
  const copy = { ...normalized };
  for (const key of ["from", "fromAddress", "replyTo", "subject", "body", "html", "authenticationResults"]) {
    if (typeof copy[key] === "string") copy[key] = redactSecrets(copy[key], secrets);
  }
  copy.attachments = normalized.attachments.map((item) => redactSecrets(item, secrets));
  return copy;
}

function localFallback(ruleResult, reason) {
  return mergeRuleAndSemanticVerdict(ruleResult, {
    ok: false,
    mode: "rule_only_fallback",
    reason,
    verdict: null,
    paid_fallback: false,
  });
}


export function buildSenderIdentity(rawFrom, officialVerified = false) {
  const text = typeof rawFrom === "string" ? rawFrom : addressText(rawFrom);
  const normalizedEmail = extractEmailAddress(text).trim().toLowerCase();
  const at = normalizedEmail.lastIndexOf("@");
  if (at <= 0 || at === normalizedEmail.length - 1) {
    return { sender_key: null, sender_masked: null, sender_hash: null };
  }
  const local = normalizedEmail.slice(0, at);
  const domain = normalizedEmail.slice(at + 1);
  const sender_hash = createHash("sha256").update(normalizedEmail).digest("hex").slice(0, 12);
  if (officialVerified === true) {
    return { sender_key: normalizedEmail, sender_masked: normalizedEmail, sender_hash };
  }
  return {
    sender_key: "hash:" + sender_hash + "@" + domain,
    sender_masked: Array.from(local)[0] + "***@" + domain,
    sender_hash,
  };
}

// Allow feedback saved by the UI to apply to later scans of the same sender.
function resolveSenderFeedback(list, normalizedFrom) {
  const hashed = buildSenderIdentity(normalizedFrom, false);
  if (!hashed.sender_key) return list;
  const address = extractEmailAddress(normalizedFrom).trim().toLowerCase();
  const convert = (entry) =>
    typeof entry === "string" && entry.trim().toLowerCase() === hashed.sender_key ? address : entry;
  if (Array.isArray(list)) return list.map(convert);
  if (list instanceof Set) return [...list].map(convert);
  return list;
}

export async function runImapShieldScan(messages = [], options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const input = Array.isArray(messages) ? messages : [];
  const semantic = opts.semantic && typeof opts.semantic === "object" ? opts.semantic : {};
  const secrets = collectSecrets(opts);
  const unseenOnly = opts.unseenOnly !== false;
  const paidRequested = Boolean(opts.paid_fallback || semantic.paid_fallback);
  const initialState = opts.state ?? opts.next_state;
  const processed = new Set([...loadState(initialState)].map((key) => safeDedupKey(key, secrets)));

  const summary = {
    total_input: input.length,
    scanned_count: 0,
    skipped_read_count: 0,
    skipped_duplicate_count: 0,
    intercepted_total: 0,
    counts: { scam: 0, phishing: 0, virus: 0, official_verified: 0, general: 0, bank: 0, school: 0, ads: 0 },
    semantic_calls_made: 0,
    semantic_fallback_count: 0,
  };
  const items = [];

  for (const raw of input) {
    const normalized = normalizeImapMessage(raw);
    if (unseenOnly && !normalized.is_unseen) {
      summary.skipped_read_count += 1;
      continue;
    }

    const key = safeDedupKey(normalized.dedup_key, secrets);
    const uid = str(normalized.uid).trim();
    const uidKey = uid ? safeDedupKey("uid:" + uid, secrets) : "";
    if ((key && processed.has(key)) || (normalized.messageId && uidKey && processed.has(uidKey))) {
      summary.skipped_duplicate_count += 1;
      continue;
    }

    const classificationOptions = {
      trustedSenders: resolveSenderFeedback(opts.trustedSenders ?? [], normalized.from),
      blockedSenders: resolveSenderFeedback(opts.blockedSenders ?? [], normalized.from),
    };
    if (Array.isArray(opts.scamDomains)) classificationOptions.scamDomains = opts.scamDomains;
    const ruleResult = classifyEmail(normalized, classificationOptions);
    let finalResult;

    if (ruleResult.official_verified === true) {
      finalResult = { ...ruleResult, semantic_mode: "skipped_official_verified", semantic_reason: null, paid_fallback: false };
    } else if (paidRequested) {
      finalResult = localFallback(ruleResult, "paid_fallback_rejected");
      summary.semantic_fallback_count += 1;
    } else if (semantic.enabled === false) {
      finalResult = localFallback(ruleResult, "semantic_disabled");
    } else if (semantic.runOnSafe === false && !ruleResult.intercepted && ruleResult.category !== "scam") {
      finalResult = { ...ruleResult, semantic_mode: "skipped_safe", semantic_reason: null, paid_fallback: false };
    } else {
      const baseFetch = typeof semantic.fetchImpl === "function" ? semantic.fetchImpl : globalThis.fetch;
      const countedFetch = typeof baseFetch === "function"
        ? (...args) => {
            summary.semantic_calls_made += 1;
            return baseFetch(...args);
          }
        : undefined;
      let semanticResult;
      try {
        semanticResult = await analyzeEmailSemantics(redactEmail(normalized, secrets), {
          provider: semantic.provider === undefined ? "groq" : semantic.provider,
          apiKey: semantic.apiKey,
          fetchImpl: countedFetch,
          paid_fallback: false,
        });
      } catch {
        semanticResult = { ok: false, mode: "rule_only_fallback", reason: "semantic_error", verdict: null, paid_fallback: false };
      }
      finalResult = mergeRuleAndSemanticVerdict(ruleResult, semanticResult);
      if (finalResult.semantic_mode === "rule_only_fallback") summary.semantic_fallback_count += 1;
    }

    if (key) processed.add(key);
    while (processed.size > MAX_PROCESSED_KEYS) processed.delete(processed.values().next().value);

    const item = {
      uid: normalized.uid == null ? null : (typeof normalized.uid === "number" ? normalized.uid : str(normalized.uid)),
      message_id: normalized.messageId || null,
      from_domain: extractEmailAddress(normalized.from) ? domainOf(normalized.from) : "",
      ...buildSenderIdentity(normalized.from, finalResult.official_verified === true),
      subject_preview: redactSecrets(normalized.subject, secrets).slice(0, 160),
      date: normalized.date || null,
      category: finalResult.category,
      threat_type: finalResult.threat_type,
      risk_score: finalResult.risk_score,
      intercepted: finalResult.intercepted === true,
      official_verified: finalResult.official_verified === true,
      official_label: finalResult.official_label ?? null,
      user_trusted: finalResult.user_trusted === true,
      reasons: Array.isArray(finalResult.reasons) ? finalResult.reasons.slice() : [],
      recommended_action: finalResult.recommended_action,
      semantic_mode: finalResult.semantic_mode,
      semantic_reason: finalResult.semantic_reason ?? null,
      darkstar_report: finalResult.darkstar_report ? { ...finalResult.darkstar_report, paid_fallback: false } : null,
      paid_fallback: false,
    };
    if (finalResult.semantic_mode === "free_ai_semantic") item.semantic_summary = finalResult.semantic_summary || "";

    items.push(item);
    summary.scanned_count += 1;
    if (item.intercepted) summary.intercepted_total += 1;
    if (["scam", "phishing", "virus"].includes(item.threat_type)) summary.counts[item.threat_type] += 1;
    if (item.official_verified) summary.counts.official_verified += 1;
    if (["general", "bank", "school", "ads"].includes(item.category)) summary.counts[item.category] += 1;
  }

  const safeItems = sanitizeOutput(items, secrets);
  return {
    schema_version: "1.0",
    generated_at: new Date().toISOString(),
    paid_fallback: false,
    summary,
    items: safeItems,
    intercepted_items: safeItems.filter((item) => item.intercepted),
    next_state: { processed_keys: [...processed].slice(-MAX_PROCESSED_KEYS) },
  };
}
