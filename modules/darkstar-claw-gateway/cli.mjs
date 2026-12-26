#!/usr/bin/env node
// One-line local entrypoint. No third-party dependencies. Does not call external networks.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateConfig, isLoopbackHost, normalizeConfig } from "./config.mjs";
import { ClawGateway } from "./gateway.mjs";
import { HeartbeatScheduler } from "./heartbeat-scheduler.mjs";
import { AutonomyLoop } from "./autonomy-loop.mjs";
import { ToolRunner } from "./tool-runner.mjs";
import { MemoryStore } from "./memory-store.mjs";
import os from "node:os";
import { startConsoleServer } from "./console-ui.mjs";
import { acquireInstanceLock } from "./runtime/instance-lock.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

function argValues(args, name) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === name && args[i + 1] && !args[i + 1].startsWith("--")) out.push(args[i + 1]);
    else if (args[i].startsWith(name + "=")) out.push(args[i].slice(name.length + 1));
  }
  return out;
}

function argValue(args, name) {
  const i = args.indexOf(name);
  if (i >= 0 && args[i + 1] && !args[i + 1].startsWith("--")) return args[i + 1];
  const pref = args.find((a) => a.startsWith(name + "="));
  return pref ? pref.slice(name.length + 1) : undefined;
}

function loadConfig(args) {
  const p = argValue(args, "--config");
  if (!p) return {};
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

async function dryRun(args) {
  const input = loadConfig(args);
  const v = validateConfig(input);
  const soulPath = path.join(here, "personas/darkstar/SOUL.md");
  const hbPath = path.join(here, "personas/darkstar/HEARTBEAT.md");
  const soul = fs.existsSync(soulPath) ? fs.readFileSync(soulPath, "utf8") : "";
  const hb = fs.existsSync(hbPath) ? fs.readFileSync(hbPath, "utf8") : "";
  const summary = {
    ok: v.ok && soul.includes("暗星") && hb.includes("interval"),
    mode: "dry-run",
    configValid: v.ok,
    errors: v.errors,
    host: v.config.gateway.host,
    loopback: isLoopbackHost(v.config.gateway.host),
    execMode: v.config.tools.exec.mode,
    zeroSpend: v.config.zeroSpend === true,
    soulLoaded: soul.includes("暗星"),
    heartbeatLoaded: hb.includes("interval"),
    sandboxReady: v.config.sandbox?.enabled === true,
    routerReady: true,
    externalNetworkCalls: 0,
  };
  process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
  return summary.ok ? 0 : 1;
}

async function heartbeatOnce() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "darkstar-claw-hb-"));
  try {
    const memory = new MemoryStore(path.join(root, "memory"));
    const toolRunner = new ToolRunner({ workspaceRoot: path.join(root, "workspace") });
    const loop = new AutonomyLoop({ toolRunner, memory, providers: {} });
    const scheduler = new HeartbeatScheduler({
      heartbeatPath: path.join(here, "personas/darkstar/HEARTBEAT.md"),
      autonomyLoop: loop,
    });
    const result = await scheduler.runOnce();
    process.stdout.write(JSON.stringify({ mode: "heartbeat-once", ...result, externalNetworkCalls: 0 }) + "\n");
    return 0;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

async function serve(args) {
  const input = loadConfig(args);
  const host = argValue(args, "--host");
  if (host) input.gateway = { ...(input.gateway ?? {}), host };
  const cfg = normalizeConfig(input);
  // --serve defaults to loopback even if config says otherwise only when host omitted.
  if (!host && !input.gateway?.host) cfg.gateway.host = "127.0.0.1";
  const gw = new ClawGateway(cfg);
  const started = gw.start();
  if (!started.ok) {
    process.stdout.write(JSON.stringify(started) + "\n");
    return 1;
  }
  if (!isLoopbackHost(gw.config.gateway.host) && String(gw.config.auth?.token ?? "").trim() === "") {
    process.stdout.write(JSON.stringify({ ok: false, code: "NON_LOOPBACK_TOKEN_REQUIRED" }) + "\n");
    return 1;
  }
  const portArg = argValue(args, "--port");
  const port = portArg ? Number(portArg) : gw.config.gateway.port;
  const tokenArg = argValue(args, "--token");
  const token = tokenArg ?? gw.config.auth?.token ?? "";
  const dataDir = argValue(args, "--data-dir") ?? fs.mkdtempSync(path.join(os.tmpdir(), "darkstar-claw-console-"));
  const lock = acquireInstanceLock(dataDir);
  if (!lock.ok) {
    process.stdout.write(JSON.stringify({ ok: false, code: lock.code ?? "DATA_DIR_LOCKED", lockPath: lock.lockPath ?? null, holderPid: lock.holderPid ?? null }) + "\n");
    return 1;
  }
  const ollamaUrl = argValue(args, "--ollama-url") ?? process.env.DARKSTAR_OLLAMA_URL;
  const allowOrigins = argValues(args, "--allow-origin");
  const enableWeb = args.includes("--enable-web");
  const enableGithubRead = args.includes("--enable-github-read");
  const enableFreeCloud = args.includes("--enable-free-cloud");
  const groqModel = argValue(args, "--groq-model");
  const geminiModel = argValue(args, "--gemini-model");
  const enableChannels = args.includes("--enable-channels");
  const enableShell = args.includes("--enable-shell");
  const enableMcp = args.includes("--enable-mcp");
  const allowHostRoots = argValues(args, "--allow-host-root").flatMap((v) => String(v).split(",")).map((v) => v.trim()).filter(Boolean);
  const allowedSenderIds = String(process.env.ALLOWED_SENDER_IDS ?? "").split(",").map((v) => v.trim()).filter(Boolean);
  const mcpEndpoint = argValue(args, "--mcp-endpoint");
  const enableBrowser = args.includes("--enable-browser");
  const enableResourceGuard = args.includes("--resource-guard");
  const listening = await startConsoleServer({ host: gw.config.gateway.host, port, token, dataDir, ollamaUrl, allowOrigins, enableWeb, enableGithubRead, enableFreeCloud, enableChannels, allowedSenderIds, enableShell, allowHostRoots, enableMcp, mcpEndpoint, enableBrowser, enableEmail: args.includes("--enable-email"), allowEmailTo: argValues(args, "--allow-email-to").flatMap((v) => String(v).split(",")).map((v) => v.trim()).filter(Boolean), groqModel, geminiModel, enableEmailRead: args.includes("--enable-email-read"), allowEmailFrom: argValues(args, "--allow-email-from").flatMap((v) => String(v).split(",")).map((v) => v.trim()).filter(Boolean), enableResourceGuard });
  if (!listening.ok) {
    lock.release();
    process.stdout.write(JSON.stringify(listening) + "\n");
    return 1;
  }
  const shutdown = () => {
    try { listening.runtime?.heartbeat?.stop?.(); } catch {}
    const done = () => {
      try { lock.release(); } catch {}
      process.exit(0);
    };
    try { listening.server.close(done); } catch { done(); }
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  process.stdout.write(JSON.stringify({ ok: true, mode: "serve", host: listening.host, port: listening.port, ui: "/", dataDir: listening.runtime.root, groqModel: listening.runtime.cloudModels?.groqModel ?? null, geminiModel: listening.runtime.cloudModels?.geminiModel ?? null }) + "\n");
  return 0;
}

const args = process.argv.slice(2);
let code = 1;
if (args.includes("--dry-run")) code = await dryRun(args);
else if (args.includes("--heartbeat-once")) code = await heartbeatOnce();
else if (args.includes("--serve")) code = await serve(args);
else {
  process.stdout.write(JSON.stringify({ ok: false, code: "UNKNOWN_COMMAND", usage: ["--dry-run", "--heartbeat-once", "--serve"] }) + "\n");
  code = 1;
}
process.exitCode = code;
