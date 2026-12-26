import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ToolRunner } from "../modules/darkstar-claw-gateway/tool-runner.mjs";
import { loadSkillFile } from "../modules/darkstar-claw-gateway/skill-loader.mjs";
import { startConsoleServer } from "../modules/darkstar-claw-gateway/console-ui.mjs";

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

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), "claw6-")); }
function listen(server) { return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port))); }
function close(server) { return new Promise((resolve) => server.close(() => resolve())); }

test("readonly tools disabled by default and audited", async () => {
  const root = tmp();
  try {
    const auditPath = path.join(root, "audit.jsonl");
    const runner = new ToolRunner({ workspaceRoot: path.join(root, "ws"), auditPath });
    const web = await runner.run({ tool: "fetch_public_url", args: { url: "https://example.com" } });
    assert.equal(web.ok, false);
    assert.equal(web.code, "TOOL_DISABLED");
    const gh = await runner.run({ tool: "github_read_base1", args: { action: "get_repo_summary" } });
    assert.equal(gh.code, "TOOL_DISABLED");
    const audit = fs.readFileSync(auditPath, "utf8");
    assert.match(audit, /TOOL_DISABLED/);
    assert.equal(external.length, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("SSRF and protocol guard blocks private targets with zero requests", async () => {
  const root = tmp();
  const hits = [];
  const runner = new ToolRunner({
    workspaceRoot: path.join(root, "ws"),
    auditPath: path.join(root, "audit.jsonl"),
    networkTools: { enableWeb: true, fetchImpl: async (url) => { hits.push(String(url)); throw new Error("should not fetch"); } },
  });
  try {
    const urls = [
      "http://127.0.0.1",
      "http://169.254.169.254",
      "http://192.168.1.1",
      "http://10.0.0.1",
      "http://172.16.0.1",
      "http://localhost",
      "https://foo.local",
      "https://bar.internal",
      "https://[::1]/",
      "file:///etc/passwd",
    ];
    for (const url of urls) {
      const out = await runner.run({ tool: "fetch_public_url", args: { url } });
      assert.equal(out.ok, false, url);
      assert.ok(["PROTOCOL_BLOCKED", "SSRF_BLOCKED"].includes(out.code), url + " " + out.code);
    }
    assert.equal(hits.length, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("github_read_base1 forbids other repos and unknown actions", async () => {
  const root = tmp();
  const hits = [];
  try {
    const runner = new ToolRunner({
      workspaceRoot: path.join(root, "ws"),
      auditPath: path.join(root, "audit.jsonl"),
      networkTools: { enableGithubRead: true, fetchImpl: async (url) => { hits.push(String(url)); throw new Error("no"); } },
    });
    for (const repoName of ["NL13741619-commits/homework-helper", "other/repo"]) {
      const out = await runner.run({ tool: "github_read_base1", args: { repo: repoName, action: "get_repo_summary" } });
      assert.equal(out.code, "REPO_FORBIDDEN");
    }
    const bad = await runner.run({ tool: "github_read_base1", args: { action: "merge_pr" } });
    assert.equal(bad.code, "ACTION_NOT_ALLOWED");
    assert.equal(hits.length, 0);
    assert.match(fs.readFileSync(path.join(root, "audit.jsonl"), "utf8"), /REPO_FORBIDDEN/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("loopback mock fetch extracts text and enforces limits", async () => {
  const root = tmp();
  const server = http.createServer((req, res) => {
    if (req.url === "/page") {
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<html><style>body{color:red}</style><script>alert(1)</script><h1>Hello</h1><p>World</p></html>");
      return;
    }
    if (req.url === "/big") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("a".repeat(256 * 1024 + 10));
      return;
    }
    if (req.url === "/r1") { res.writeHead(302, { location: "/r2" }); res.end(); return; }
    if (req.url === "/r2") { res.writeHead(302, { location: "/r3" }); res.end(); return; }
    if (req.url === "/r3") { res.writeHead(302, { location: "/page" }); res.end(); return; }
    if (req.url === "/to-private") { res.writeHead(302, { location: "http://169.254.169.254/" }); res.end(); return; }
    res.writeHead(404); res.end("no");
  });
  const port = await listen(server);
  const base = "http://127.0.0.1:" + port;
  try {
    const auditPath = path.join(root, "audit.jsonl");
    const runner = new ToolRunner({
      workspaceRoot: path.join(root, "ws"),
      auditPath,
      networkTools: { enableWeb: true, allowLoopbackForTest: true },
    });
    const page = await runner.run({ tool: "fetch_public_url", args: { url: base + "/page" } });
    assert.equal(page.ok, true, JSON.stringify(page));
    assert.equal(page.output.text.includes("alert"), false);
    assert.equal(page.output.text.includes("color:red"), false);
    assert.match(page.output.text, /Hello/);
    assert.match(page.output.text, /World/);
    assert.ok(page.output.text.length <= 4000);

    const big = await runner.run({ tool: "fetch_public_url", args: { url: base + "/big" } });
    assert.equal(big.code, "RESPONSE_TOO_LARGE");

    const many = await runner.run({ tool: "fetch_public_url", args: { url: base + "/r1" } });
    assert.equal(many.code, "TOO_MANY_REDIRECTS");

    const priv = await runner.run({ tool: "fetch_public_url", args: { url: base + "/to-private" } });
    assert.equal(priv.ok, false);
    assert.ok(["PROTOCOL_BLOCKED", "SSRF_BLOCKED"].includes(priv.code), priv.code);

    assert.match(fs.readFileSync(auditPath, "utf8"), /fetch_public_url/);
  } finally {
    await close(server);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("github mock read actions succeed", async () => {
  const root = tmp();
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push(req.url);
    res.writeHead(200, { "content-type": "application/json" });
    if (req.url.startsWith("/repos/m9wmtcb782-arch/AIVAULT/pulls")) res.end(JSON.stringify([{ number: 505 }]));
    else if (req.url.startsWith("/repos/m9wmtcb782-arch/AIVAULT/issues")) res.end(JSON.stringify([{ number: 1 }]));
    else res.end(JSON.stringify({ full_name: "m9wmtcb782-arch/AIVAULT" }));
  });
  const port = await listen(server);
  try {
    const auditPath = path.join(root, "audit.jsonl");
    const runner = new ToolRunner({
      workspaceRoot: path.join(root, "ws"),
      auditPath,
      networkTools: { enableGithubRead: true, allowLoopbackForTest: true, apiBaseUrl: "http://127.0.0.1:" + port },
    });
    for (const action of ["list_open_prs", "list_open_issues", "get_repo_summary"]) {
      const out = await runner.run({ tool: "github_read_base1", args: { action, repo: "m9wmtcb782-arch/AIVAULT" } });
      assert.equal(out.ok, true, action + " " + JSON.stringify(out));
    }
    assert.equal(seen.length, 3);
    assert.match(fs.readFileSync(auditPath, "utf8"), /github_read_base1/);

    const started = await startConsoleServer({ host: "127.0.0.1", port: 0, dataDir: path.join(root, "data") });
    try {
      const res = await fetch("http://127.0.0.1:" + started.port + "/api/tools", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tool: "fetch_public_url", args: { url: "https://example.com" } }) });
      const body = await res.json();
      assert.equal(body.code, "TOOL_DISABLED");
    } finally {
      await close(started.server);
    }
  } finally {
    await close(server);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("new skills parse and startup script syntax", () => {
  const skillsDir = path.join(repo, "modules/darkstar-claw-gateway/skills");
  const ids = fs.readdirSync(skillsDir).filter((n) => fs.existsSync(path.join(skillsDir, n, "SKILL.md"))).sort();
  assert.equal(ids.length, 6);
  for (const id of ["web-research", "base1-github-patrol"]) {
    const parsed = loadSkillFile(path.join(skillsDir, id, "SKILL.md"));
    assert.equal(parsed.ok, true, id);
    assert.deepEqual(parsed.skill.flags, []);
  }
  const bash = spawnSync("bash", ["-n", "modules/darkstar-claw-gateway/scripts/start-mac-local.sh"], { cwd: repo, encoding: "utf8" });
  assert.equal(bash.status, 0, bash.stderr);
});

test("offline: zero external network calls", () => {
  assert.equal(external.length, 0);
  globalThis.fetch = realFetch;
});
