import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ToolRunner } from "../modules/darkstar-claw-gateway/tool-runner.mjs";
import { searchMemory } from "../modules/darkstar-claw-gateway/memory/memory-index.mjs";
import { AutonomyLoop } from "../modules/darkstar-claw-gateway/autonomy-loop.mjs";
import { MemoryStore } from "../modules/darkstar-claw-gateway/memory-store.mjs";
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

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), "claw8-")); }
function close(server) { return new Promise((resolve) => server.close(() => resolve())); }

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

test("browser_snapshot disabled, SSRF, unavailable, mock runner", async () => {
  const root = tmp();
  try {
    const auditPath = path.join(root, "audit.jsonl");
    const off = new ToolRunner({ workspaceRoot: path.join(root, "ws"), auditPath, networkTools: { enableBrowser: false, dataDir: root } });
    assert.equal((await off.run({ tool: "browser_snapshot", args: { url: "https://example.com" } })).code, "TOOL_DISABLED");

    const on = new ToolRunner({
      workspaceRoot: path.join(root, "ws"),
      auditPath,
      networkTools: { enableBrowser: true, dataDir: root, lookupBinary: () => null },
    });
    for (const url of ["http://127.0.0.1", "http://169.254.169.254", "file:///etc/passwd"]) {
      const blocked = await on.run({ tool: "browser_snapshot", args: { url } });
      assert.equal(blocked.ok, false, url);
      assert.ok(["PROTOCOL_BLOCKED", "SSRF_BLOCKED"].includes(blocked.code), url + " " + blocked.code);
    }
    const missing = await on.run({ tool: "browser_snapshot", args: { url: "https://example.com" } });
    assert.equal(missing.code, "BROWSER_UNAVAILABLE");

    const mock = new ToolRunner({
      workspaceRoot: path.join(root, "ws"),
      auditPath,
      networkTools: {
        enableBrowser: true,
        dataDir: root,
        allowLoopbackForTest: true,
        runner: async (_bin, args) => {
          const shot = args.find((a) => a.startsWith("--screenshot="));
          if (shot) fs.writeFileSync(shot.slice("--screenshot=".length), PNG);
          return { status: 0, stdout: "<html><script>x</script><h1>暗星頁面</h1><p>hello browser</p></html>" };
        },
      },
    });
    const snap = await mock.run({ tool: "browser_snapshot", args: { url: "https://example.com/page" } });
    assert.equal(snap.ok, true, JSON.stringify(snap));
    assert.match(snap.output.text, /暗星頁面/);
    assert.equal(snap.output.text.includes("<h1>"), false);
    assert.ok(snap.output.text.length <= 4000);
    assert.ok(snap.output.screenshot);
    assert.equal(fs.existsSync(path.join(root, snap.output.screenshot)), true);
    const audit = fs.readFileSync(auditPath, "utf8");
    assert.match(audit, /browser_snapshot/);
    assert.match(audit, /TOOL_DISABLED/);
    assert.match(audit, /BROWSER_UNAVAILABLE/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("memory index, search endpoint, autonomy injection, capabilities", async () => {
  const root = tmp();
  try {
    fs.mkdirSync(path.join(root, "agents", "darkstar"), { recursive: true });
    fs.mkdirSync(path.join(root, "workspace", "notes"), { recursive: true });
    fs.writeFileSync(path.join(root, "agents", "darkstar", "MEMORY.md"), "暗星負責本地記憶整理。\n");
    fs.writeFileSync(path.join(root, "workspace", "notes", "pool.md"), "算力池節點健康檢查只讀。\n");
    fs.writeFileSync(path.join(root, "workspace", "notes", "ollama.md"), "ollama local model uses two threads.\n");
    fs.writeFileSync(path.join(root, "workspace", "notes", "tail.md"), "tailscale private network for iphone.\n");

    assert.equal(searchMemory(root, "暗星")[0].id, "MEMORY.md");
    assert.equal(searchMemory(root, "算力池")[0].id, "notes/pool.md");
    assert.equal(searchMemory(root, "ollama")[0].id, "notes/ollama.md");
    assert.equal(searchMemory(root, "tailscale")[0].id, "notes/tail.md");

    const runner = new ToolRunner({ workspaceRoot: path.join(root, "workspace"), auditPath: path.join(root, "audit.jsonl"), networkTools: { dataDir: root } });
    const searched = await runner.run({ tool: "search_memory", args: { query: "ollama" } });
    assert.equal(searched.ok, true);
    assert.equal(searched.output.results[0].id, "notes/ollama.md");

    let seen = null;
    const memory = new MemoryStore(root);
    const loop = new AutonomyLoop({
      dataDir: root,
      memory,
      toolRunner: runner,
      modelRouter: async (req) => { seen = req.memorySnippets; return { ok: true, provider: "ollama", output: { steps: [] } }; },
    });
    await loop.run("ollama tailscale 暗星");
    assert.ok(Array.isArray(seen));
    assert.ok(seen.length > 0 && seen.length <= 3);

    const started = await startConsoleServer({ host: "127.0.0.1", port: 0, dataDir: root, token: "search-token-1" });
    try {
      const base = "http://127.0.0.1:" + started.port;
      const denied = await fetch(base + "/api/memory/search?q=ollama");
      assert.equal(denied.status, 401);
      const ok = await fetch(base + "/api/memory/search?q=ollama", { headers: { authorization: "Bearer search-token-1" } });
      assert.equal(ok.status, 200);
      const body = await ok.json();
      assert.equal(body.results[0].id, "notes/ollama.md");

      const health = await (await fetch(base + "/health", { headers: { authorization: "Bearer search-token-1" } })).json();
      const state = await (await fetch(base + "/api/state", { headers: { authorization: "Bearer search-token-1" } })).json();
      for (const caps of [health.capabilities, state.capabilities]) {
        assert.deepEqual(Object.keys(caps).sort(), ["browser", "channels", "email", "emailRead", "freeCloud", "githubRead", "hostRootsCount", "mcp", "shell", "web"]);
        const dump = JSON.stringify(caps);
        assert.equal(dump.includes(root), false);
        assert.equal(dump.includes("search-token-1"), false);
        assert.equal(caps.browser, false);
        assert.equal(caps.hostRootsCount, 0);
      }
    } finally {
      await close(started.server);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("offline: zero external network calls", () => {
  assert.equal(external.length, 0);
  globalThis.fetch = realFetch;
});
