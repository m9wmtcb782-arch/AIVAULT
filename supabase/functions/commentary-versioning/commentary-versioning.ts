export type CommentaryAuditAction =
  | "CASE_CREATED"
  | "DRAFT_VERSION_CREATED"
  | "APPROVAL_GRANTED"
  | "APPROVAL_INVALIDATED"
  | "PUBLICATION_BLOCKED"
  | "PUBLICATION_ATTEMPTED"
  | "AUTHORIZATION_REVOKED";

export interface CommentaryDraftVersion {
  caseId: string;
  version: number;
  contentHash: string;
  content: string;
  createdBy: string;
  createdAt: string;
}

export interface CommentaryApproval {
  caseId: string;
  draftVersion: number;
  draftHash: string;
  approvedBy: string;
  approvedAt: string;
  status: "ACTIVE" | "INVALIDATED";
  invalidatedAt?: string;
  invalidationReason?: "NEW_DRAFT_VERSION" | "AUTHORIZATION_REVOKED";
}

export interface CommentaryAuditEvent {
  eventId: string;
  caseId: string;
  action: CommentaryAuditAction;
  actorId: string;
  occurredAt: string;
  draftVersion?: number;
  draftHash?: string;
  approvalId?: string;
  details?: Record<string, string | number | boolean>;
}

export interface CommentaryDraftLedger {
  caseId: string;
  currentVersion: number;
  versions: CommentaryDraftVersion[];
  approvals: CommentaryApproval[];
  audit: CommentaryAuditEvent[];
}

export interface DraftVersionCommand {
  expectedCurrentVersion: number;
  contentHash: string;
  content: string;
  actorId: string;
  occurredAt: string;
  eventId: string;
}

export interface ApprovalCommand {
  expectedCurrentVersion: number;
  expectedDraftHash: string;
  actorId: string;
  occurredAt: string;
  eventId: string;
  approvalId: string;
}

function requireText(value: string, code: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new Error(code);
  return trimmed;
}

function assertLedger(ledger: CommentaryDraftLedger): void {
  if (!ledger.caseId.trim()) throw new Error("CASE_ID_REQUIRED");
  if (ledger.versions.length !== ledger.currentVersion) {
    throw new Error("DRAFT_LEDGER_VERSION_GAP");
  }
  const versions = ledger.versions.map((item, index) => item.version === index + 1);
  if (versions.some((valid) => !valid)) throw new Error("DRAFT_VERSION_SEQUENCE_INVALID");
  if (new Set(ledger.versions.map((item) => item.contentHash)).size !== ledger.versions.length) {
    throw new Error("DUPLICATE_DRAFT_CONTENT_HASH");
  }
}

function appendAudit(
  ledger: CommentaryDraftLedger,
  event: CommentaryAuditEvent,
): CommentaryDraftLedger {
  if (ledger.audit.some((item) => item.eventId === event.eventId)) {
    throw new Error("DUPLICATE_AUDIT_EVENT_ID");
  }
  return { ...ledger, audit: [...ledger.audit, event] };
}

export function createCommentaryDraftLedger(input: {
  caseId: string;
  contentHash: string;
  content: string;
  actorId: string;
  occurredAt: string;
  eventId: string;
}): CommentaryDraftLedger {
  const caseId = requireText(input.caseId, "CASE_ID_REQUIRED");
  const contentHash = requireText(input.contentHash, "DRAFT_HASH_REQUIRED");
  const content = requireText(input.content, "DRAFT_CONTENT_REQUIRED");
  const actorId = requireText(input.actorId, "ACTOR_ID_REQUIRED");
  const occurredAt = requireText(input.occurredAt, "TIMESTAMP_REQUIRED");
  const ledger: CommentaryDraftLedger = {
    caseId,
    currentVersion: 1,
    versions: [{
      caseId,
      version: 1,
      contentHash,
      content,
      createdBy: actorId,
      createdAt: occurredAt,
    }],
    approvals: [],
    audit: [{
      eventId: requireText(input.eventId, "EVENT_ID_REQUIRED"),
      caseId,
      action: "DRAFT_VERSION_CREATED",
      actorId,
      occurredAt,
      draftVersion: 1,
      draftHash: contentHash,
    }],
  };
  assertLedger(ledger);
  return ledger;
}

/**
 * Append-only draft versioning. The caller must calculate contentHash from
 * canonicalized final content using a cryptographic hash (e.g. SHA-256).
 * This module deliberately does not implement cryptography or persistence.
 */
export function appendCommentaryDraftVersion(
  ledger: CommentaryDraftLedger,
  command: DraftVersionCommand,
): CommentaryDraftLedger {
  assertLedger(ledger);
  if (command.expectedCurrentVersion !== ledger.currentVersion) {
    throw new Error("DRAFT_VERSION_CONFLICT");
  }
  const contentHash = requireText(command.contentHash, "DRAFT_HASH_REQUIRED");
  const content = requireText(command.content, "DRAFT_CONTENT_REQUIRED");
  const actorId = requireText(command.actorId, "ACTOR_ID_REQUIRED");
  const occurredAt = requireText(command.occurredAt, "TIMESTAMP_REQUIRED");
  if (ledger.versions.some((item) => item.contentHash === contentHash)) {
    throw new Error("DRAFT_CONTENT_UNCHANGED");
  }

  const nextVersion = ledger.currentVersion + 1;
  let next: CommentaryDraftLedger = {
    ...ledger,
    currentVersion: nextVersion,
    versions: [...ledger.versions, {
      caseId: ledger.caseId,
      version: nextVersion,
      contentHash,
      content,
      createdBy: actorId,
      createdAt: occurredAt,
    }],
    approvals: ledger.approvals.map((approval) =>
      approval.status === "ACTIVE"
        ? {
          ...approval,
          status: "INVALIDATED",
          invalidatedAt: occurredAt,
          invalidationReason: "NEW_DRAFT_VERSION",
        }
        : approval
    ),
  };
  next = appendAudit(next, {
    eventId: requireText(command.eventId, "EVENT_ID_REQUIRED"),
    caseId: ledger.caseId,
    action: "DRAFT_VERSION_CREATED",
    actorId,
    occurredAt,
    draftVersion: nextVersion,
    draftHash: contentHash,
  });
  if (ledger.approvals.some((approval) => approval.status === "ACTIVE")) {
    next = appendAudit(next, {
      eventId: requireText(command.eventId, "EVENT_ID_REQUIRED") + ":approval-invalidated",
      caseId: ledger.caseId,
      action: "APPROVAL_INVALIDATED",
      actorId,
      occurredAt,
      draftVersion: nextVersion - 1,
      draftHash: ledger.versions[ledger.versions.length - 1].contentHash,
      details: { reason: "NEW_DRAFT_VERSION" },
    });
  }
  return next;
}

export function approveCurrentCommentaryDraft(
  ledger: CommentaryDraftLedger,
  command: ApprovalCommand,
): CommentaryDraftLedger {
  assertLedger(ledger);
  if (command.expectedCurrentVersion !== ledger.currentVersion) {
    throw new Error("APPROVAL_VERSION_MISMATCH");
  }
  const current = ledger.versions[ledger.versions.length - 1];
  if (command.expectedDraftHash !== current.contentHash) {
    throw new Error("APPROVAL_HASH_MISMATCH");
  }
  const actorId = requireText(command.actorId, "APPROVER_REQUIRED");
  const occurredAt = requireText(command.occurredAt, "TIMESTAMP_REQUIRED");
  const approvalId = requireText(command.approvalId, "APPROVAL_ID_REQUIRED");
  if (ledger.approvals.some((item) => item.approvalId === approvalId)) {
    throw new Error("DUPLICATE_APPROVAL_ID");
  }
  const approval: CommentaryApproval = {
    approvalId,
    caseId: ledger.caseId,
    draftVersion: current.version,
    draftHash: current.contentHash,
    approvedBy: actorId,
    approvedAt: occurredAt,
    status: "ACTIVE",
  } as CommentaryApproval;
  const next = {
    ...ledger,
    approvals: [...ledger.approvals, approval],
  };
  return appendAudit(next, {
    eventId: command.eventId,
    caseId: ledger.caseId,
    action: "APPROVAL_GRANTED",
    actorId,
    occurredAt,
    draftVersion: current.version,
    draftHash: current.contentHash,
    approvalId,
  });
}

export function evaluateCommentaryPublicationGate(input: {
  ledger: CommentaryDraftLedger;
  draftVersion: number;
  draftHash: string;
  approvalId: string;
  actorAuthorizationActive: boolean;
}): { allowed: boolean; reason: string } {
  const { ledger } = input;
  assertLedger(ledger);
  if (!input.actorAuthorizationActive) {
    return { allowed: false, reason: "PUBLISHER_AUTHORIZATION_INACTIVE" };
  }
  if (input.draftVersion !== ledger.currentVersion) {
    return { allowed: false, reason: "DRAFT_VERSION_NOT_CURRENT" };
  }
  const current = ledger.versions[ledger.versions.length - 1];
  if (input.draftHash !== current.contentHash) {
    return { allowed: false, reason: "DRAFT_HASH_NOT_CURRENT" };
  }
  const approval = ledger.approvals.find((item) => item.approvalId === input.approvalId);
  if (!approval || approval.status !== "ACTIVE") {
    return { allowed: false, reason: "ACTIVE_APPROVAL_NOT_FOUND" };
  }
  if (approval.draftVersion !== input.draftVersion || approval.draftHash !== input.draftHash) {
    return { allowed: false, reason: "APPROVAL_DOES_NOT_MATCH_EXACT_DRAFT" };
  }
  return { allowed: true, reason: "EXACT_DRAFT_APPROVED" };
}

export function revokeCommentaryPublisherAuthorization(input: {
  ledger: CommentaryDraftLedger;
  actorId: string;
  occurredAt: string;
  eventId: string;
}): CommentaryDraftLedger {
  const actorId = requireText(input.actorId, "ACTOR_ID_REQUIRED");
  const occurredAt = requireText(input.occurredAt, "TIMESTAMP_REQUIRED");
  const next = {
    ...input.ledger,
    approvals: input.ledger.approvals.map((approval) =>
      approval.status === "ACTIVE"
        ? {
          ...approval,
          status: "INVALIDATED" as const,
          invalidatedAt: occurredAt,
          invalidationReason: "AUTHORIZATION_REVOKED" as const,
        }
        : approval
    ),
  };
  return appendAudit(next, {
    eventId: input.eventId,
    caseId: input.ledger.caseId,
    action: "AUTHORIZATION_REVOKED",
    actorId,
    occurredAt,
  });
}
