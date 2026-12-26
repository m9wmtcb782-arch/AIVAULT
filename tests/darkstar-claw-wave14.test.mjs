import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { acquireInstanceLock } from "../modules/darkstar-claw-gateway/runtime/instance-lock.mjs";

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

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), "claw15-")); }

test("alive lock blocks second acquire and stale lock is cleaned", () => {
  const dir = tmp();
  const first = acquireInstanceLock(dir);
  assert.equal(first.ok, true);
  assert.equal(fs.existsSync(path.join(dir, ".gateway.lock")), true);
  const second = acquireInstanceLock(dir);
  assert.equal(second.ok, false);
  assert.equal(second.code, "DATA_DIR_LOCKED");
  assert.equal(second.holderPid, process.pid);
  first.release();
  assert.equal(fs.existsSync(path.join(dir, ".gateway.lock")), false);
  first.release();

  fs.writeFileSync(path.join(dir, ".gateway.lock"), JSON.stringify({ pid: 999999, startedAt: new Date().toISOString() }));
  const stale = acquireInstanceLock(dir, { isPidAlive: () => false });
  assert.equal(stale.ok, true);
  assert.equal(stale.staleCleaned, true);
  const stored = JSON.parse(fs.readFileSync(path.join(dir, ".gateway.lock"), "utf8"));
  assert.equal(stored.pid, process.pid);
  stale.release();
  fs.rmSync(dir, { recursive: true, force: true });
});

function waitFor(predicate, ms = 8000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (predicate()) return resolve();
      if (Date.now() - start > ms) return reject(new Error("timeout"));
      setTimeout(tick, 50);
    };
    tick();
  });
}

function runCli(args) {
  const cli = fileURLToPath(new URL("../modules/darkstar-claw-gateway/cli.mjs", import.meta.url));
  const child = spawn(process.execPath, [cli, ...args], { stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  child.stdout.on("data", (c) => { stdout += c.toString("utf8"); });
  return { child, output: () => stdout };
}

test("cli serve lock, second instance rejected, SIGTERM releases lock", async () => {
  const dir = tmp();
  const first = runCli(["--serve", "--port", "0", "--data-dir", dir]);
  try {
    await waitFor(() => fs.existsSync(path.join(dir, ".gateway.lock")) && first.output().includes("\n"));
    const lock = JSON.parse(fs.readFileSync(path.join(dir, ".gateway.lock"), "utf8"));
    assert.equal(lock.pid, first.child.pid);

    const second = runCli(["--serve", "--port", "0", "--data-dir", dir]);
    const code = await new Promise((resolve) => second.child.on("exit", resolve));
    assert.notEqual(code, 0);
    assert.match(second.output(), /DATA_DIR_LOCKED/);
    assert.equal(fs.existsSync(path.join(dir, ".gateway.lock")), true);

    first.child.kill("SIGTERM");
    const exit = await new Promise((resolve) => first.child.on("exit", (c, signal) => resolve({ c, signal })));
    assert.equal(exit.c, 0, JSON.stringify(exit));
    assert.equal(fs.existsSync(path.join(dir, ".gateway.lock")), false);
  } finally {
    if (first.child.exitCode == null) first.child.kill("SIGKILL");
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("offline: zero external network calls", () => {
  assert.equal(external.length, 0);
  globalThis.fetch = realFetch;
});
