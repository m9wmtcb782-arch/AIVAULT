import {
  appendCommentaryDraftVersion,
  approveCurrentCommentaryDraft,
  createCommentaryDraftLedger,
  evaluateCommentaryPublicationGate,
  revokeCommentaryPublisherAuthorization,
} from "./commentary-versioning.ts";
import { assertEquals, assertThrows } from "https://deno.land/std@0.224.0/assert/mod.ts";

function initial() {
  return createCommentaryDraftLedger({
    caseId: "case-1",
    contentHash: "sha256:v1",
    content: "第一版評論草稿",
    actorId: "owner-1",
    occurredAt: "2026-12-04T10:00:00+08:00",
    eventId: "event-1",
  });
}
function approve(ledger: ReturnType<typeof initial>) {
  return approveCurrentCommentaryDraft(ledger, {
    expectedCurrentVersion: 1,
    expectedDraftHash: "sha256:v1",
    actorId: "owner-1",
    occurredAt: "2026-12-04T10:01:00+08:00",
    eventId: "event-2",
    approvalId: "approval-1",
  });
}

Deno.test("approval is bound to exact current version and hash", () => {
  const ledger = approve(initial());
  assertEquals(evaluateCommentaryPublicationGate({
    ledger, draftVersion: 1, draftHash: "sha256:v1",
    approvalId: "approval-1", actorAuthorizationActive: true,
  }), { allowed: true, reason: "EXACT_DRAFT_APPROVED" });
});

Deno.test("new draft version invalidates prior approval", () => {
  const approved = approve(initial());
  const revised = appendCommentaryDraftVersion(approved, {
    expectedCurrentVersion: 1,
    contentHash: "sha256:v2",
    content: "修改後評論草稿",
    actorId: "owner-1",
    occurredAt: "2026-12-04T10:02:00+08:00",
    eventId: "event-3",
  });
  assertEquals(revised.currentVersion, 2);
  assertEquals(revised.approvals[0].status, "INVALIDATED");
  assertEquals(evaluateCommentaryPublicationGate({
    ledger: revised, draftVersion: 2, draftHash: "sha256:v2",
    approvalId: "approval-1", actorAuthorizationActive: true,
  }).allowed, false);
});

Deno.test("stale version and mismatched hash cannot be approved", () => {
  assertThrows(() => approveCurrentCommentaryDraft(initial(), {
    expectedCurrentVersion: 2, expectedDraftHash: "sha256:v1",
    actorId: "owner-1", occurredAt: "now", eventId: "event-2", approvalId: "a",
  }), Error, "APPROVAL_VERSION_MISMATCH");
  assertThrows(() => approveCurrentCommentaryDraft(initial(), {
    expectedCurrentVersion: 1, expectedDraftHash: "tampered",
    actorId: "owner-1", occurredAt: "now", eventId: "event-2", approvalId: "a",
  }), Error, "APPROVAL_HASH_MISMATCH");
});

Deno.test("optimistic concurrency prevents overwriting a newer draft", () => {
  const revised = appendCommentaryDraftVersion(initial(), {
    expectedCurrentVersion: 1, contentHash: "sha256:v2", content: "第二版",
    actorId: "owner-1", occurredAt: "now", eventId: "event-2",
  });
  assertThrows(() => appendCommentaryDraftVersion(revised, {
    expectedCurrentVersion: 1, contentHash: "sha256:v3", content: "第三版",
    actorId: "owner-1", occurredAt: "later", eventId: "event-3",
  }), Error, "DRAFT_VERSION_CONFLICT");
});

Deno.test("revoking publisher authorization invalidates active approvals", () => {
  const approved = approve(initial());
  const revoked = revokeCommentaryPublisherAuthorization({
    ledger: approved, actorId: "owner-1", occurredAt: "2026-12-04T10:03:00+08:00", eventId: "event-3",
  });
  assertEquals(revoked.approvals[0].status, "INVALIDATED");
  assertEquals(evaluateCommentaryPublicationGate({
    ledger: revoked, draftVersion: 1, draftHash: "sha256:v1",
    approvalId: "approval-1", actorAuthorizationActive: false,
  }), { allowed: false, reason: "PUBLISHER_AUTHORIZATION_INACTIVE" });
});
