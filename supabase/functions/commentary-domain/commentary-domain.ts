/**
 * AIVAULT AI Current Affairs Commentary - domain primitives.
 *
 * This module is deliberately side-effect free:
 * - no network access
 * - no account creation
 * - no external publication
 * - no database writes
 *
 * It defines validated case intake and version-bound approval gates.
 */

export const COMMENTARY_TOPICS = [
  "法律與司法",
  "政府施政",
  "財政與預算",
  "教育政策",
  "國際新聞",
  "社會事件",
  "科技與人工智慧",
] as const;

export type CommentaryTopic = typeof COMMENTARY_TOPICS[number];
export type IntakeMode = "autonomous" | "user_directed";
export type PublicationMode = "approval";

export interface CommentaryIntake {
  mode: IntakeMode;
  topic: CommentaryTopic;
  title: string;
  instruction: string;
  sourceUrls: string[];
  submittedAt: string;
}

export interface CommentaryCase extends CommentaryIntake {
  caseId: string;
  status: "RECEIVED" | "NEEDS_SOURCE_REVIEW";
  publicationMode: PublicationMode;
  externalPublicationAllowed: false;
}

export interface DraftApproval {
  caseId: string;
  draftVersion: number;
  draftSha256: string;
  approvedBy: string;
  approvedAt: string;
}

export interface PublicationAttempt {
  caseId: string;
  draftVersion: number;
  draftSha256: string;
  approval?: DraftApproval;
}

export type GateResult =
  | { allowed: true; reason: "EXACT_DRAFT_VERSION_APPROVED" }
  | {
      allowed: false;
      reason:
        | "APPROVAL_REQUIRED"
        | "CASE_MISMATCH"
        | "DRAFT_VERSION_MISMATCH"
        | "DRAFT_HASH_MISMATCH"
        | "APPROVER_REQUIRED";
    };

const MAX_TITLE_LENGTH = 240;
const MAX_INSTRUCTION_LENGTH = 8_000;
const MAX_SOURCE_URLS = 20;

function cleanText(value: string): string {
  return value.trim();
}

/**
 * Accept only public HTTP(S) URLs. Reject credentials, localhost, and
 * private/reserved address literals to reduce accidental SSRF exposure.
 * This is an intake validation layer, not a complete SSRF defence.
 */
export function validatePublicSourceUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("SOURCE_URL_INVALID");
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("SOURCE_URL_SCHEME_NOT_ALLOWED");
  }
  if (url.username || url.password) {
    throw new Error("SOURCE_URL_CREDENTIALS_NOT_ALLOWED");
  }

  const host = url.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host.startsWith("127.") ||
    host.startsWith("10.") ||
    host.startsWith("192.168.") ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    throw new Error("SOURCE_URL_PRIVATE_HOST_NOT_ALLOWED");
  }

  return url;
}

export function createCommentaryCase(
  input: CommentaryIntake,
  caseId: string,
): CommentaryCase {
  if (!caseId.trim()) throw new Error("CASE_ID_REQUIRED");
  if (!COMMENTARY_TOPICS.includes(input.topic)) {
    throw new Error("TOPIC_NOT_SUPPORTED");
  }
  if (input.mode !== "autonomous" && input.mode !== "user_directed") {
    throw new Error("INTAKE_MODE_NOT_SUPPORTED");
  }

  const title = cleanText(input.title);
  const instruction = cleanText(input.instruction);
  if (!title || title.length > MAX_TITLE_LENGTH) {
    throw new Error("TITLE_LENGTH_INVALID");
  }
  if (instruction.length > MAX_INSTRUCTION_LENGTH) {
    throw new Error("INSTRUCTION_TOO_LONG");
  }
  if (input.sourceUrls.length > MAX_SOURCE_URLS) {
    throw new Error("TOO_MANY_SOURCE_URLS");
  }

  const normalizedUrls = [...new Set(
    input.sourceUrls.map((value) => validatePublicSourceUrl(value).toString()),
  )];

  return {
    ...input,
    caseId,
    title,
    instruction,
    sourceUrls: normalizedUrls,
    status: normalizedUrls.length ? "RECEIVED" : "NEEDS_SOURCE_REVIEW",
    publicationMode: "approval",
    externalPublicationAllowed: false,
  };
}

/**
 * Publication is denied unless approval is bound to the exact case,
 * exact draft version, and exact content hash. Any edit requires new approval.
 */
export function evaluatePublicationGate(
  attempt: PublicationAttempt,
): GateResult {
  const approval = attempt.approval;
  if (!approval) return { allowed: false, reason: "APPROVAL_REQUIRED" };
  if (!approval.approvedBy.trim()) {
    return { allowed: false, reason: "APPROVER_REQUIRED" };
  }
  if (approval.caseId !== attempt.caseId) {
    return { allowed: false, reason: "CASE_MISMATCH" };
  }
  if (approval.draftVersion !== attempt.draftVersion) {
    return { allowed: false, reason: "DRAFT_VERSION_MISMATCH" };
  }
  if (
    !attempt.draftSha256 ||
    approval.draftSha256 !== attempt.draftSha256
  ) {
    return { allowed: false, reason: "DRAFT_HASH_MISMATCH" };
  }
  return { allowed: true, reason: "EXACT_DRAFT_VERSION_APPROVED" };
}
