import {
  createCommentaryCase,
  evaluatePublicationGate,
  validatePublicSourceUrl,
} from "./commentary-domain.ts";
import { assertEquals, assertThrows } from "https://deno.land/std@0.224.0/assert/mod.ts";

Deno.test("supports both autonomous and user-directed intake", () => {
  for (const mode of ["autonomous", "user_directed"] as const) {
    const item = createCommentaryCase({
      mode,
      topic: "法律與司法",
      title: "新聞事件",
      instruction: "找出法律爭點並提出正反論證",
      sourceUrls: ["https://example.com/news/1"],
      submittedAt: "2026-12-04T00:00:00.000Z",
    }, `case-${mode}`);
    assertEquals(item.mode, mode);
    assertEquals(item.publicationMode, "approval");
    assertEquals(item.externalPublicationAllowed, false);
    assertEquals(item.status, "RECEIVED");
  }
});

Deno.test("deduplicates source URLs", () => {
  const item = createCommentaryCase({
    mode: "user_directed",
    topic: "政府施政",
    title: "政策評論",
    instruction: "",
    sourceUrls: ["https://example.com/a", "https://example.com/a"],
    submittedAt: "2026-12-04T00:00:00.000Z",
  }, "case-1");
  assertEquals(item.sourceUrls.length, 1);
});

Deno.test("rejects unsafe URL schemes and local hosts", () => {
  assertThrows(() => validatePublicSourceUrl("javascript:alert(1)"));
  assertThrows(() => validatePublicSourceUrl("http://localhost/admin"));
  assertThrows(() => validatePublicSourceUrl("http://192.168.1.10/"));
});

Deno.test("missing source is flagged for source review", () => {
  const item = createCommentaryCase({
    mode: "autonomous",
    topic: "國際新聞",
    title: "待搜尋事件",
    instruction: "",
    sourceUrls: [],
    submittedAt: "2026-12-04T00:00:00.000Z",
  }, "case-no-source");
  assertEquals(item.status, "NEEDS_SOURCE_REVIEW");
});

Deno.test("publication denied without explicit approval", () => {
  assertEquals(
    evaluatePublicationGate({
      caseId: "case-1",
      draftVersion: 1,
      draftSha256: "abc123",
    }),
    { allowed: false, reason: "APPROVAL_REQUIRED" },
  );
});

Deno.test("publication requires exact approved version and hash", () => {
  const base = {
    caseId: "case-1",
    draftVersion: 2,
    draftSha256: "sha256-current",
    approval: {
      caseId: "case-1",
      draftVersion: 2,
      draftSha256: "sha256-current",
      approvedBy: "owner",
      approvedAt: "2026-12-04T00:00:00.000Z",
    },
  };
  assertEquals(
    evaluatePublicationGate(base),
    { allowed: true, reason: "EXACT_DRAFT_VERSION_APPROVED" },
  );
  assertEquals(
    evaluatePublicationGate({
      ...base,
      draftVersion: 3,
    }),
    { allowed: false, reason: "DRAFT_VERSION_MISMATCH" },
  );
  assertEquals(
    evaluatePublicationGate({
      ...base,
      draftSha256: "sha256-edited",
    }),
    { allowed: false, reason: "DRAFT_HASH_MISMATCH" },
  );
});
