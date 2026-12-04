/**
 * AIVAULT commentary API core.
 *
 * HTTP routing, authentication boundary, canonical SHA-256 and owner-scoped
 * repository calls. The production Supabase repository adapter is deliberately
 * separate and is not wired or deployed by this module.
 */
import {
  COMMENTARY_TOPICS,
  validatePublicSourceUrl,
  type CommentaryTopic,
  type IntakeMode,
} from "../commentary-domain/commentary-domain.ts";

export interface AuthenticatedPrincipal {
  userId: string;
}

export interface CommentaryRepository {
  createCase(ownerId: string, input: {
    idempotencyKey: string; mode: IntakeMode; topic: CommentaryTopic;
    title: string; instruction: string; sourceUrls: string[];
  }): Promise<Record<string, unknown>>;
  listCases(ownerId: string): Promise<Record<string, unknown>[]>;
  getCase(ownerId: string, caseId: string): Promise<Record<string, unknown> | null>;
  addSources(ownerId: string, caseId: string, urls: string[]): Promise<Record<string, unknown>[]>;
  createDraft(ownerId: string, caseId: string, input: {
    expectedVersion: number; content: unknown; canonicalContent: string; sha256: string;
  }): Promise<Record<string, unknown>>;
  createApproval(ownerId: string, caseId: string, input: {
    version: number; sha256: string; approverId: string;
  }): Promise<Record<string, unknown>>;
  recordBlockedPublication(ownerId: string, caseId: string, input: {
    version: number; sha256: string; platform: string; target: string; reason: string;
  }): Promise<void>;
}

export interface CommentaryApiDependencies {
  authenticate(request: Request): Promise<AuthenticatedPrincipal | null>;
  repository: CommentaryRepository;
}

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const MAX_BODY_BYTES = 64 * 1024;

function response(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredString(value: unknown, max: number, code: string): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new Error(code);
  return value.trim();
}

function positiveInteger(value: unknown, code: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw new Error(code);
  return value as number;
}

/** Stable JSON representation: object keys sorted recursively; array order preserved. */
export function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("CONTENT_NUMBER_NOT_FINITE");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return "[" + value.map(canonicalizeJson).join(",") + "]";
  if (isRecord(value)) {
    const keys = Object.keys(value).sort();
    return "{" + keys.map((key) => JSON.stringify(key) + ":" + canonicalizeJson(value[key])).join(",") + "}";
  }
  throw new Error("CONTENT_TYPE_UNSUPPORTED");
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) throw new Error("CONTENT_TYPE_REQUIRED");
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) throw new Error("REQUEST_TOO_LARGE");
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new Error("JSON_INVALID"); }
  if (!isRecord(value)) throw new Error("JSON_OBJECT_REQUIRED");
  return value;
}

function parseUrls(value: unknown, min = 0): string[] {
  if (!Array.isArray(value) || value.length < min || value.length > 20) throw new Error("SOURCE_URLS_INVALID");
  return [...new Set(value.map((item) => {
    if (typeof item !== "string") throw new Error("SOURCE_URL_INVALID");
    const url = validatePublicSourceUrl(item);
    if (url.protocol !== "https:") throw new Error("SOURCE_URL_HTTPS_REQUIRED");
    return url.toString();
  }))];
}

function mapError(error: unknown): Response {
  const code = error instanceof Error ? error.message : "INTERNAL_ERROR";
  const clientErrors: Record<string, number> = {
    CONTENT_TYPE_REQUIRED: 415, REQUEST_TOO_LARGE: 413, JSON_INVALID: 400,
    JSON_OBJECT_REQUIRED: 400, CONTENT_NUMBER_NOT_FINITE: 400, CONTENT_TYPE_UNSUPPORTED: 400,
    SOURCE_URLS_INVALID: 400, SOURCE_URL_INVALID: 400, SOURCE_URL_HTTPS_REQUIRED: 400, SOURCE_URL_PRIVATE_HOST_NOT_ALLOWED: 400, SOURCE_URL_CREDENTIALS_NOT_ALLOWED: 400, SOURCE_URL_SCHEME_NOT_ALLOWED: 400,
    TOPIC_NOT_SUPPORTED: 400, INTAKE_MODE_NOT_SUPPORTED: 400, TITLE_INVALID: 400,
    INSTRUCTION_INVALID: 400, IDEMPOTENCY_KEY_REQUIRED: 400, IF_MATCH_REQUIRED: 428,
    IF_MATCH_INVALID: 400, DRAFT_CONTENT_REQUIRED: 400, APPROVAL_HASH_INVALID: 400,
    PLATFORM_INVALID: 400, TARGET_INVALID: 400,
  };
  if (code === "NOT_FOUND") return response(404, { error: code });
  if (code === "VERSION_CONFLICT") return response(409, { error: code });
  if (code === "IDEMPOTENCY_CONFLICT") return response(409, { error: code });
  return response(clientErrors[code] ?? 500, { error: code });
}

export function createCommentaryApi(deps: CommentaryApiDependencies): { fetch(request: Request): Promise<Response> } {
  return {
    async fetch(request: Request): Promise<Response> {
      if (request.method === "OPTIONS") return new Response(null, { status: 204 });
      const principal = await deps.authenticate(request).catch(() => null);
      if (!principal?.userId) return response(401, { error: "UNAUTHENTICATED" });
      const ownerId = principal.userId;
      const url = new URL(request.url);
      const path = url.pathname.replace(/\\/+$/, "") || "/";
      const now = () => (deps.now?.() ?? new Date()).toISOString();
      try {
        if (path === "/cases" && request.method === "GET") {
          return response(200, { cases: await deps.repository.listCases(ownerId) });
        }
        if (path === "/cases" && request.method === "POST") {
          const body = await readJson(request);
          const idempotencyKey = requiredString(request.headers.get("idempotency-key") ?? body.idempotencyKey, 128, "IDEMPOTENCY_KEY_REQUIRED");
          const mode = body.mode;
          if (mode !== "autonomous" && mode !== "user_directed") throw new Error("INTAKE_MODE_NOT_SUPPORTED");
          if (typeof body.topic !== "string" || !COMMENTARY_TOPICS.includes(body.topic as CommentaryTopic)) throw new Error("TOPIC_NOT_SUPPORTED");
          const title = requiredString(body.title, 240, "TITLE_INVALID");
          const instruction = body.instruction === undefined ? "" : (typeof body.instruction === "string" && body.instruction.length <= 8000 ? body.instruction.trim() : (() => { throw new Error("INSTRUCTION_INVALID"); })());
          const sourceUrls = parseUrls(body.sourceUrls ?? []);
          const created = await deps.repository.createCase(ownerId, {
            idempotencyKey, mode, topic: body.topic as CommentaryTopic, title, instruction, sourceUrls,
          });
          return response(201, { case: created, publicationMode: "approval", externalPublicationAllowed: false });
        }
        const match = path.match(/^\\/cases\\/([0-9a-f-]{36})(?:\\/(sources|drafts|approvals|publication-attempts))?$/i);
        if (!match) return response(404, { error: "NOT_FOUND" });
        const [, caseId, resource] = match;
        if (!resource && request.method === "GET") {
          const item = await deps.repository.getCase(ownerId, caseId);
          return item ? response(200, { case: item }) : response(404, { error: "NOT_FOUND" });
        }
        if (resource === "sources" && request.method === "POST") {
          const body = await readJson(request);
          const urls = parseUrls(body.urls, 1);
          const sources = await deps.repository.addSources(ownerId, caseId, urls);
          return response(201, { sources });
        }
        if (resource === "drafts" && request.method === "POST") {
          const body = await readJson(request);
          const ifMatch = request.headers.get("if-match");
          if (!ifMatch) throw new Error("IF_MATCH_REQUIRED");
          const expectedVersion = Number(ifMatch.replace(/^W\\//, "").replaceAll('"', ""));
          if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) throw new Error("IF_MATCH_INVALID");
          if (!("content" in body)) throw new Error("DRAFT_CONTENT_REQUIRED");
          const canonicalContent = canonicalizeJson(body.content);
          const sha256 = await sha256Hex(canonicalContent);
          const draft = await deps.repository.createDraft(ownerId, caseId, {
            expectedVersion, content: body.content, canonicalContent, sha256,
          });
          return response(201, { draft, sha256 });
        }
        if (resource === "approvals" && request.method === "POST") {
          const body = await readJson(request);
          const version = positiveInteger(body.draftVersion, "IF_MATCH_INVALID");
          const sha256 = requiredString(body.draftHash, 64, "APPROVAL_HASH_INVALID");
          if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error("APPROVAL_HASH_INVALID");
          const approval = await deps.repository.createApproval(ownerId, caseId, {
            version, sha256, approverId: ownerId,
          });
          return response(201, { approval });
        }
        if (resource === "publication-attempts" && request.method === "POST") {
          const body = await readJson(request);
          const version = positiveInteger(body.draftVersion, "IF_MATCH_INVALID");
          const sha256 = requiredString(body.draftHash, 64, "APPROVAL_HASH_INVALID");
          const platform = requiredString(body.platform, 80, "PLATFORM_INVALID");
          const target = requiredString(body.target, 500, "TARGET_INVALID");
          await deps.repository.recordBlockedPublication(ownerId, caseId, {
            version, sha256, platform, target, reason: "EXTERNAL_PUBLISHING_NOT_IMPLEMENTED",
          });
          return response(403, { error: "EXTERNAL_PUBLISHING_NOT_IMPLEMENTED", externalPublicationAllowed: false });
        }
        return response(405, { error: "METHOD_NOT_ALLOWED" });
      } catch (error) {
        if (error instanceof Error && error.message.startsWith("SOURCE_URL_")) return mapError(error);
        return mapError(error);
      }
    },
  };
}
