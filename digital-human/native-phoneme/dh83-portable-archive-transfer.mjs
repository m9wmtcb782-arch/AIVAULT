/**
 * DH-83: portable JSON transfer for verified DH-82 archives.
 * Import is read-only: it validates and returns data; it never writes storage.
 */
import { createHash } from "node:crypto";
import { verifyDh82AuditArchive } from "./dh82-audit-archive.mjs";

const ENVELOPE_SCHEMA = "DH83_PORTABLE_ARCHIVE_V1";
const ARCHIVE_SCHEMA = "DH82_INTEGRITY_LINKED_AUDIO_REVIEW_ARCHIVE_V1";
const SHA256 = /^[a-f0-9]{64}$/i;
const DEFAULT_MAX_BYTES = 25 * 1024 * 1024;
function assert(ok, code) { if (!ok) throw new TypeError(code); }
function canonical(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  return "{" + Object.keys(value).sort().map(k => JSON.stringify(k) + ":" + canonical(value[k])).join(",") + "}";
}
function digest(value) {
  return createHash("sha256").update(canonical(value), "utf8").digest("hex");
}
function cloneJson(value) {
  const encoded = JSON.stringify(value);
  assert(encoded !== undefined, "PORTABLE_ARCHIVE_NOT_JSON_SERIALIZABLE");
  return JSON.parse(encoded);
}
function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/** Returns a deterministic UTF-8 JSON document. No network or filesystem access. */
export function exportDh83PortableArchive(archive) {
  assert(archive && archive.schema === ARCHIVE_SCHEMA, "DH82_ARCHIVE_REQUIRED");
  verifyDh82AuditArchive(archive);
  const snapshot = cloneJson(archive);
  const envelope = {
    schema: ENVELOPE_SCHEMA,
    formatVersion: 1,
    archiveSchema: ARCHIVE_SCHEMA,
    payloadSha256: digest(snapshot),
    archive: snapshot
  };
  return JSON.stringify(JSON.parse(canonical(envelope)), null, 2) + "\n";
}

/**
 * Parses and validates a portable export. expectedRootHash should be obtained
 * independently when authenticity against whole-file replacement is required.
 */
export function importDh83PortableArchive(serialized, {
  expectedRootHash,
  maxBytes = DEFAULT_MAX_BYTES
} = {}) {
  assert(typeof serialized === "string" && serialized.length > 0, "PORTABLE_ARCHIVE_TEXT_REQUIRED");
  assert(Number.isSafeInteger(maxBytes) && maxBytes > 0, "MAX_BYTES_INVALID");
  const byteLength = Buffer.byteLength(serialized, "utf8");
  assert(byteLength <= maxBytes, "PORTABLE_ARCHIVE_TOO_LARGE");
  let envelope;
  try { envelope = JSON.parse(serialized); }
  catch { throw new TypeError("PORTABLE_ARCHIVE_JSON_INVALID"); }
  assert(envelope && typeof envelope === "object" && !Array.isArray(envelope),
    "PORTABLE_ARCHIVE_ENVELOPE_INVALID");
  assert(envelope.schema === ENVELOPE_SCHEMA, "PORTABLE_ARCHIVE_SCHEMA_UNSUPPORTED");
  assert(envelope.formatVersion === 1, "PORTABLE_ARCHIVE_VERSION_UNSUPPORTED");
  assert(envelope.archiveSchema === ARCHIVE_SCHEMA, "PORTABLE_ARCHIVE_PAYLOAD_SCHEMA_UNSUPPORTED");
  assert(envelope.archive && envelope.archive.schema === ARCHIVE_SCHEMA, "DH82_ARCHIVE_REQUIRED");
  assert(SHA256.test(envelope.payloadSha256 || ""), "PORTABLE_ARCHIVE_DIGEST_INVALID");
  assert(digest(envelope.archive) === envelope.payloadSha256, "PORTABLE_ARCHIVE_DIGEST_MISMATCH");
  const archive = cloneJson(envelope.archive);
  const verification = verifyDh82AuditArchive(archive, { expectedRootHash });
  return Object.freeze({
    status: "VERIFIED_READ_ONLY_IMPORT",
    formatVersion: envelope.formatVersion,
    byteLength,
    payloadSha256: envelope.payloadSha256,
    verification,
    archive: deepFreeze(archive)
  });
}

/**
 * Classifies a repeated import without mutating either archive.
 * Identical roots are idempotent; other roots require explicit reconciliation.
 */
export function classifyDh83Import(existingArchive, incomingArchive) {
  assert(existingArchive && incomingArchive, "BOTH_ARCHIVES_REQUIRED");
  const existing = verifyDh82AuditArchive(existingArchive);
  const incoming = verifyDh82AuditArchive(incomingArchive);
  if (existing.rootHash === incoming.rootHash) {
    return Object.freeze({ status: "ALREADY_IMPORTED", action: "NO_OP" });
  }
  const a = existingArchive.records, b = incomingArchive.records;
  const incomingIsPrefix = b.length <= a.length && b.every((record, i) =>
    record.recordHash === a[i].recordHash);
  if (incomingIsPrefix) {
    return Object.freeze({ status: "ALREADY_PRESENT_AS_PREFIX", action: "NO_OP" });
  }
  const existingIsPrefix = a.length < b.length && a.every((record, i) =>
    record.recordHash === b[i].recordHash);
  if (existingIsPrefix) {
    return Object.freeze({ status: "SAFE_APPEND_CANDIDATE", action: "REQUIRES_EXPLICIT_RECONCILIATION" });
  }
  return Object.freeze({ status: "CONFLICT_REQUIRES_REVIEW", action: "NO_MUTATION" });
}
