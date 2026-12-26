import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startConsoleServer } from "../console-ui.mjs";

const ORIGIN = "https://m9wmtcb782-arch.github.io";
const TOKEN = "deck-contract-token";

const external = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const host = new URL(String(input), "http://127.0.0.1").hostname;
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(host)) {
    external.push(String(input));
    throw new Error("EXTERNAL_NETWORK_FORBIDDEN_IN_TEST");
  }
  return realFetch(input, init);
};

test.after(() => {
  globalThis.fetch = realFetch;
  assert.equal(external.length, 0);
});

function close(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

function assertNoSecrets(payload, dataDir) {
  const blob = JSON.stringify(payload);
  assert.equal(blob.includes(TOKEN), false);
  assert.equal(blob.includes(dataDir), false);
  assert.equal(/\/(tmp|workspace|home)\//.test(blob), false, blob);
}

test("city command deck contract against console gateway", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-deck-contract-"));
  const started = await startConsoleServer({ host: "127.0.0.1", port: 0, dataDir, token: TOKEN });
  assert.equal(started.ok, true);
  const base = "http://127.0.0.1:" + started.port;
  const auth = { authorization: "Bearer " + TOKEN, origin: ORIGIN, "content-type": "application/json" };
  try {
    const preflight = await fetch(base + "/api/sessions", {
      method: "OPTIONS",
      headers: {
        origin: ORIGIN,
        "access-control-request-method": "DELETE",
        "access-control-request-headers": "authorization,content-type",
      },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), ORIGIN);
    const methods = preflight.headers.get("access-control-allow-methods") || "";
    const headers = preflight.headers.get("access-control-allow-headers") || "";
    for (const method of ["GET", "POST", "DELETE"]) assert.match(methods, new RegExp(method));
    assert.match(headers, /Authorization/i);
    assert.match(headers, /Content-Type/i);

    const evil = await fetch(base + "/api/sessions", {
      method: "OPTIONS",
      headers: { origin: "https://evil.example", "access-control-request-method": "GET" },
    });
    assert.equal(evil.status, 403);
    assert.equal(evil.headers.get("access-control-allow-origin"), null);

    for (const endpoint of ["/api/state", "/api/status", "/health"]) {
      const res = await fetch(base + endpoint, { headers: auth });
      assert.equal(res.status, 200, endpoint);
      assert.equal(res.headers.get("access-control-allow-origin"), ORIGIN);
      const body = await res.json();
      assert.equal(body.ok, true);
      assert.equal(typeof body.capabilities, "object");
      assert.ok(body.capabilities);
      assertNoSecrets(body, dataDir);
    }
    const state = await (await fetch(base + "/api/state", { headers: auth })).json();
    assert.equal(Array.isArray(state.skills), true);
    assert.equal(Array.isArray(state.approvals), true);
    assert.equal(Array.isArray(state.entries), true);

    for (const endpoint of ["/health", "/api/status"]) {
      const res = await fetch(base + endpoint, { headers: auth });
      assert.equal(res.status, 200, endpoint);
      const body = await res.json();
      const health = body.host_health;
      assert.ok(health, endpoint + " host_health");
      assert.ok(["ALLOW", "THROTTLE", "PAUSE"].includes(health.action), health.action);
      assert.equal(typeof health.safe_to_run, "boolean");
      assert.equal(typeof health.recommended_threads, "number");
      assert.ok(health.recommended_threads <= 2);
      assert.equal(Array.isArray(health.reasons), true);
      assert.equal(typeof health.metrics.free_mem_pct, "number");
      assert.ok(health.metrics.swap_used_mb === null || typeof health.metrics.swap_used_mb === "number");
      const blob = JSON.stringify(body);
      const hostname = os.hostname();
      const username = os.userInfo().username;
      if (hostname) assert.equal(blob.includes(hostname), false, endpoint + " hostname");
      if (username) assert.equal(blob.includes(username), false, endpoint + " username");
      assert.equal(blob.includes(dataDir), false, endpoint + " dataDir");
    }

    const briefing = await fetch(base + "/api/briefing?format=md", { headers: auth });
    assert.equal(briefing.status, 200);
    assert.match(briefing.headers.get("content-type") || "", /text\/markdown/);
    assert.equal(briefing.headers.get("access-control-allow-origin"), ORIGIN);
    const markdown = await briefing.text();
    assert.equal(markdown.includes("# 暗星每日簡報與自我健檢"), true);
    assert.equal(markdown.includes("## 主機資源保護"), true);
    assert.equal(markdown.includes(TOKEN), false);
    assert.equal(markdown.includes(dataDir), false);

    const posted = await fetch(base + "/api/goals", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ goal: "協作城命令發布台契約測試", session_id: "city-deck-e2e" }),
    });
    assert.ok(posted.status === 200 || posted.status === 201, String(posted.status));
    assert.equal(posted.headers.get("access-control-allow-origin"), ORIGIN);

    const listed = await fetch(base + "/api/sessions", { headers: auth });
    assert.equal(listed.status, 200);
    const listBody = await listed.json();
    assert.equal(listBody.ok, true);
    const found = (listBody.sessions || []).find((item) => item.session_id === "city-deck-e2e");
    assert.ok(found, JSON.stringify(listBody));
    assert.equal(typeof found.count, "number");
    assert.equal(typeof found.last_active_at, "string");

    const detail = await fetch(base + "/api/sessions/city-deck-e2e?limit=20", { headers: auth });
    assert.equal(detail.status, 200);
    const detailBody = await detail.json();
    assert.equal(detailBody.ok, true);
    assert.equal(Array.isArray(detailBody.entries), true);
    assert.ok(detailBody.entries.length >= 1);
    for (const entry of detailBody.entries) {
      for (const field of ["ts", "role", "content", "model_used", "tool_calls"]) {
        assert.equal(Object.hasOwn(entry, field), true, field);
      }
      assert.equal(Array.isArray(entry.tool_calls), true);
    }

    const search = await fetch(base + "/api/memory/search?q=" + encodeURIComponent("暗星"), { headers: auth });
    assert.equal(search.status, 200);
    const searchBody = await search.json();
    assert.equal(Array.isArray(searchBody.results), true);

    const jobs = await fetch(base + "/api/jobs", { headers: auth });
    assert.equal(jobs.status, 200);
    const jobsBody = await jobs.json();
    assert.equal(jobsBody.ok, true);
    assert.equal(Array.isArray(jobsBody.jobs), true);

    const drafts = await fetch(base + "/api/drafts", { headers: auth });
    assert.equal(drafts.status, 200);
    const draftsBody = await drafts.json();
    assert.equal(draftsBody.ok, true);
    assert.equal(Array.isArray(draftsBody.drafts), true);

    const stats = await fetch(base + "/api/experiences/stats", { headers: auth });
    assert.equal(stats.status, 200);
    const statsBody = await stats.json();
    assert.equal(statsBody.ok, true);
    assert.equal(typeof statsBody.total, "number");
    assert.equal(typeof statsBody.byOutcome, "object");

    const deleted = await fetch(base + "/api/sessions/city-deck-e2e", { method: "DELETE", headers: auth });
    assert.equal(deleted.status, 200);
    assert.deepEqual(await deleted.json(), { ok: true, deleted: true, session_id: "city-deck-e2e" });
    const missing = await fetch(base + "/api/sessions/city-deck-e2e", { headers: auth });
    assert.equal(missing.status, 404);
  } finally {
    await close(started.server);
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
