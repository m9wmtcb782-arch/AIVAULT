import { assertEquals, assertMatch } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  canonicalizeJson,
  createCommentaryApi,
  sha256Hex,
  type CommentaryRepository,
} from "./commentary-api-core.ts";

function fakeRepository(calls: Array<{ name: string; ownerId: string; input?: unknown }> = []): CommentaryRepository {
  return {
    async createCase(ownerId, input) {
      calls.push({ name: "createCase", ownerId, input });
      return { id: "11111111-1111-4111-8111-111111111111", owner_id: ownerId, title: input.title };
    },
    async listCases(ownerId) {
      calls.push({ name: "listCases", ownerId });
      return [{ owner_id: ownerId }];
    },
    async getCase(ownerId, caseId) {
      calls.push({ name: "getCase", ownerId, input: caseId });
      return { id: caseId, owner_id: ownerId };
    },
    async addSources(ownerId, caseId, urls) {
      calls.push({ name: "addSources", ownerId, input: { caseId, urls } });
      return urls.map((source_url) => ({ owner_id: ownerId, source_url }));
    },
    async createDraft(ownerId, caseId, input) {
      calls.push({ name: "createDraft", ownerId, input: { caseId, ...input } });
      return { owner_id: ownerId, version: input.expectedVersion + 1, content_sha256: input.sha256 };
    },
    async createApproval(ownerId, caseId, input) {
      calls.push({ name: "createApproval", ownerId, input: { caseId, ...input } });
      return { owner_id: ownerId, ...input };
    },
    async recordBlockedPublication(ownerId, caseId, input) {
      calls.push({ name: "recordBlockedPublication", ownerId, input: { caseId, ...input } });
    },
  };
}

Deno.test("canonicalizeJson sorts nested object keys but preserves arrays", () => {
  assertEquals(canonicalizeJson({ z: 1, a: { y: 2, x: 3 }, list: [2, 1] }), '{"a":{"x":3,"y":2},"list":[2,1],"z":1}');
});

Deno.test("sha256Hex returns a real 64-character SHA-256 digest", async () => {
  assertEquals(await sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

Deno.test("unauthenticated requests never reach repository", async () => {
  const calls: Array<{ name: string; ownerId: string; input?: unknown }> = [];
  const api = createCommentaryApi({ authenticate: async () => null, repository: fakeRepository(calls) });
  const result = await api.fetch(new Request("https://local.test/cases"));
  assertEquals(result.status, 401);
  assertEquals(calls.length, 0);
});

Deno.test("case owner comes only from authenticated principal, never request body", async () => {
  const calls: Array<{ name: string; ownerId: string; input?: unknown }> = [];
  const api = createCommentaryApi({
    authenticate: async () => ({ userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }),
    repository: fakeRepository(calls),
    newIdempotencyKey: () => "unused",
  });
  const result = await api.fetch(new Request("https://local.test/cases", {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": "request-1" },
    body: JSON.stringify({
      ownerId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      mode: "user_directed", topic: "法律與司法", title: "測試案件",
      instruction: "核對來源", sourceUrls: ["https://www.gov.tw/"],
    }),
  }));
  assertEquals(result.status, 201);
  assertEquals(calls[0].ownerId, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
});

Deno.test("draft digest is computed by server from canonicalized content", async () => {
  const calls: Array<{ name: string; ownerId: string; input?: unknown }> = [];
  const api = createCommentaryApi({
    authenticate: async () => ({ userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }),
    repository: fakeRepository(calls),
  });
  const content = { body: "draft", meta: { z: 1, a: 2 } };
  const expected = await sha256Hex(canonicalizeJson(content));
  const result = await api.fetch(new Request("https://local.test/cases/11111111-1111-4111-8111-111111111111/drafts", {
    method: "POST",
    headers: { "content-type": "application/json", "if-match": '"0"' },
    body: JSON.stringify({ content }),
  }));
  assertEquals(result.status, 201);
  assertEquals((calls[0].input as { sha256: string }).sha256, expected);
  assertMatch(expected, /^[a-f0-9]{64}$/);
});

Deno.test("publication route records a blocked attempt and always returns 403", async () => {
  const calls: Array<{ name: string; ownerId: string; input?: unknown }> = [];
  const api = createCommentaryApi({
    authenticate: async () => ({ userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }),
    repository: fakeRepository(calls),
  });
  const result = await api.fetch(new Request("https://local.test/cases/11111111-1111-4111-8111-111111111111/publication-attempts", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ draftVersion: 1, draftHash: "a".repeat(64), platform: "threads", target: "post-1" }),
  }));
  assertEquals(result.status, 403);
  assertEquals(calls[0].name, "recordBlockedPublication");
});
