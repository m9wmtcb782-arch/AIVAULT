import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SessionStore, SessionError } from "../session-store.mjs";
import { startConsoleServer } from "../console-ui.mjs";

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

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "claw-session-"));
}

function close(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

function rawRequest(port, method, rawPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: rawPath, headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.end();
  });
}

test("sessions survive gateway restart on the same data dir", async () => {
  const dataDir = tmp();
  const token = "session-token";
  const auth = { authorization: "Bearer " + token, "content-type": "application/json" };
  const first = await startConsoleServer({ host: "127.0.0.1", port: 0, dataDir, token });
  try {
    const posted = await fetch("http://127.0.0.1:" + first.port + "/api/goals", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ goal: "整理開創者筆記", session_id: "founder-main" }),
    });
    assert.equal(posted.status, 200);
  } finally {
    await close(first.server);
  }

  const second = await startConsoleServer({ host: "127.0.0.1", port: 0, dataDir, token });
  try {
    const base = "http://127.0.0.1:" + second.port;
    const listed = await fetch(base + "/api/sessions", { headers: auth });
    assert.equal(listed.status, 200);
    const listBody = await listed.json();
    assert.equal(listBody.ok, true);
    assert.ok(listBody.sessions.some((s) => s.session_id === "founder-main" && s.count >= 2));

    const got = await fetch(base + "/api/sessions/founder-main?limit=50", { headers: auth });
    assert.equal(got.status, 200);
    const body = await got.json();
    assert.equal(body.session_id, "founder-main");
    assert.ok(body.total >= 2);
    assert.ok(body.entries.some((e) => e.role === "user" && String(e.content).includes("整理開創者筆記")));
    assert.ok(body.entries.some((e) => e.role === "assistant"));
  } finally {
    await close(second.server);
  }
});

test("path traversal session ids are rejected in store and over HTTP", async () => {
  const store = new SessionStore({ dataDir: tmp() });
  for (const id of ["../evil", "a/b", "a\\b", "%2e%2e", "bad id", "x".repeat(65), "a\0b"]) {
    assert.throws(() => store.append(id, { role: "user", content: "x" }), (err) => err instanceof SessionError && err.code === "INVALID_SESSION_ID");
    assert.throws(() => store.get(id), (err) => err.code === "INVALID_SESSION_ID");
    assert.throws(() => store.delete(id), (err) => err.code === "INVALID_SESSION_ID");
  }

  const token = "session-token";
  const started = await startConsoleServer({ host: "127.0.0.1", port: 0, dataDir: tmp(), token });
  const auth = { authorization: "Bearer " + token };
  try {
    for (const raw of ["/api/sessions/../evil", "/api/sessions/%2e%2e%2fevil", "/api/sessions/a/b", "/api/sessions/" + "x".repeat(65)]) {
      const res = await rawRequest(started.port, "GET", raw, auth);
      assert.equal(res.status, 400, raw + " " + res.body);
      assert.match(res.body, /INVALID_SESSION_ID/);
    }
    const unauth = await rawRequest(started.port, "GET", "/api/sessions/%2e%2e%2fsecret");
    assert.equal(unauth.status, 401);

    const badGoal = await fetch("http://127.0.0.1:" + started.port + "/api/goals", {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ goal: "x", session_id: "../evil" }),
    });
    assert.equal(badGoal.status, 400);
  } finally {
    await close(started.server);
  }
});

test("secrets are redacted before session jsonl is written", () => {
  const dataDir = tmp();
  const store = new SessionStore({ dataDir });
  const secrets = [
    "Bearer abcdefghijklmnop",
    "gsk_testsecretvalue123",
    "AIzaSyTestSecretValue123456",
    "password=super-secret-pass",
  ];
  store.append("redact-me", {
    role: "user",
    content: secrets.join(" "),
    model_used: "local",
    tool_calls: ["send " + secrets[0]],
  });
  const file = path.join(dataDir, "sessions", "redact-me.jsonl");
  const raw = fs.readFileSync(file, "utf8");
  for (const secret of ["abcdefghijklmnop", "gsk_testsecretvalue123", "AIzaSyTestSecretValue123456", "super-secret-pass"]) {
    assert.equal(raw.includes(secret), false, secret);
  }
  assert.match(raw, /\[REDACTED\]/);
});

test("max entries pruning keeps only the newest lines", () => {
  const dataDir = tmp();
  const store = new SessionStore({ dataDir, maxEntries: 5 });
  for (let i = 1; i <= 8; i++) store.append("prune", { role: "user", content: "turn-" + i, ts: "2026-01-0" + i + "T00:00:00.000Z" });
  const lines = fs.readFileSync(path.join(dataDir, "sessions", "prune.jsonl"), "utf8").trim().split("\n");
  assert.equal(lines.length, 5);
  assert.equal(lines[0].includes("turn-4"), true);
  assert.equal(lines[4].includes("turn-8"), true);
  assert.equal(lines.some((line) => line.includes("turn-1")), false);
});

test("session HTTP API enforces auth, missing sessions, and delete", async () => {
  const dataDir = tmp();
  const token = "session-token";
  const auth = { authorization: "Bearer " + token, "content-type": "application/json" };
  const started = await startConsoleServer({ host: "127.0.0.1", port: 0, dataDir, token });
  const base = "http://127.0.0.1:" + started.port;
  try {
    for (const [method, url] of [["GET", "/api/sessions"], ["GET", "/api/sessions/foo"], ["DELETE", "/api/sessions/foo"]]) {
      const missing = await fetch(base + url, { method });
      assert.equal(missing.status, 401, method + " " + url);
      const wrong = await fetch(base + url, { method, headers: { authorization: "Bearer wrong" } });
      assert.equal(wrong.status, 401, method + " " + url + " wrong");
    }

    const posted = await fetch(base + "/api/goals", { method: "POST", headers: auth, body: JSON.stringify({ goal: "預設會話" }) });
    assert.equal(posted.status, 200);
    const def = await fetch(base + "/api/sessions/default", { headers: auth });
    assert.equal(def.status, 200);

    const created = await fetch(base + "/api/goals", { method: "POST", headers: auth, body: JSON.stringify({ goal: "刪除測試", session_id: "to-delete" }) });
    assert.equal(created.status, 200);
    const got = await fetch(base + "/api/sessions/to-delete", { headers: auth });
    assert.equal(got.status, 200);

    const missingGet = await fetch(base + "/api/sessions/no-such", { headers: auth });
    assert.equal(missingGet.status, 404);
    const missingDel = await fetch(base + "/api/sessions/no-such", { method: "DELETE", headers: auth });
    assert.equal(missingDel.status, 404);

    const deleted = await fetch(base + "/api/sessions/to-delete", { method: "DELETE", headers: auth });
    assert.equal(deleted.status, 200);
    const deletedBody = await deleted.json();
    assert.equal(deletedBody.deleted, true);
    assert.equal(deletedBody.session_id, "to-delete");
    const after = await fetch(base + "/api/sessions/to-delete", { headers: auth });
    assert.equal(after.status, 404);
  } finally {
    await close(started.server);
  }
});

test("in-memory session store works without dataDir", () => {
  const store = new SessionStore();
  store.append("", { role: "user", content: "hello" });
  const got = store.get("default");
  assert.equal(got.total, 1);
  assert.equal(store.list()[0].session_id, "default");
  assert.equal(store.delete("default"), true);
  assert.equal(store.get("default"), null);
});
