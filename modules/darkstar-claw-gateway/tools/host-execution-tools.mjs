// Host file and shell tools. Disabled unless roots or --enable-shell are configured.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { redactSecrets } from "../tool-runner.mjs";

const SENSITIVE = [
  /^\.env$/i,
  /^\.env\./i,
  /\.pem$/i,
  /\.key$/i,
  /^id_rsa/i,
  /^id_ed25519/i,
  /^\.gateway-token$/i,
  /secret/i,
  /token/i,
  /^\.npmrc$/i,
  /^\.netrc$/i,
];

export function isSensitivePath(target) {
  const parts = String(target ?? "").split(/[\\/]/).filter(Boolean);
  return parts.some((part) => SENSITIVE.some((re) => re.test(part)));
}

function inside(p, root) {
  return p === root || p.startsWith(root + path.sep);
}

function existingAncestor(p) {
  let cur = p;
  while (!fs.existsSync(cur)) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return cur;
}


function hasEncodedTraversal(raw) {
  let text = String(raw ?? "");
  for (let i = 0; i < 3; i++) {
    if (/%2e/i.test(text) || /%2f/i.test(text) || /%5c/i.test(text)) return true;
    try {
      const next = decodeURIComponent(text);
      if (next === text) break;
      text = next;
    } catch { break; }
  }
  return text.split(/[\\/]/).includes("..");
}

export function confineToRoots(roots, target) {
  if (!Array.isArray(roots) || roots.length === 0) return { ok: false, code: "TOOL_DISABLED" };
  const raw = String(target ?? "");
  if (!raw || raw.includes("\0")) return { ok: false, code: "PATH_OUTSIDE_ALLOWED_ROOT" };
  if (isSensitivePath(raw)) return { ok: false, code: "SENSITIVE_PATH_FORBIDDEN" };
  if (hasEncodedTraversal(raw)) return { ok: false, code: "PATH_OUTSIDE_ALLOWED_ROOT" };
  const resolvedRoots = [];
  for (const root of roots) {
    const abs = path.resolve(root);
    if (!fs.existsSync(abs)) continue;
    resolvedRoots.push(fs.realpathSync(abs));
  }
  if (resolvedRoots.length === 0) return { ok: false, code: "TOOL_DISABLED" };
  const candidate = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(resolvedRoots[0], raw);
  const ancestor = existingAncestor(candidate);
  let ancestorReal;
  try { ancestorReal = fs.realpathSync(ancestor); } catch { return { ok: false, code: "PATH_OUTSIDE_ALLOWED_ROOT" }; }
  const rest = path.relative(ancestor, candidate);
  const finalPath = path.join(ancestorReal, rest);
  if (fs.existsSync(candidate)) {
    const real = fs.realpathSync(candidate);
    if (!resolvedRoots.some((root) => inside(real, root))) return { ok: false, code: "PATH_OUTSIDE_ALLOWED_ROOT" };
    if (isSensitivePath(real)) return { ok: false, code: "SENSITIVE_PATH_FORBIDDEN" };
    return { ok: true, path: real };
  }
  if (!resolvedRoots.some((root) => inside(finalPath, root) || inside(ancestorReal, root))) {
    return { ok: false, code: "PATH_OUTSIDE_ALLOWED_ROOT" };
  }
  if (!resolvedRoots.some((root) => inside(finalPath, root))) return { ok: false, code: "PATH_OUTSIDE_ALLOWED_ROOT" };
  return { ok: true, path: finalPath };
}

export function hostFileRead(args = {}, options = {}) {
  const roots = options.allowHostRoots ?? [];
  if (!roots.length) return { ok: false, code: "TOOL_DISABLED" };
  const c = confineToRoots(roots, args.path);
  if (!c.ok) return c;
  if (!fs.existsSync(c.path) || !fs.statSync(c.path).isFile()) return { ok: false, code: "FILE_NOT_FOUND" };
  const text = fs.readFileSync(c.path, "utf8");
  return { ok: true, code: "OK", risk: "low", text: redactSecrets(text) };
}

export function hostFileWrite(args = {}, options = {}, approved = false) {
  const roots = options.allowHostRoots ?? [];
  if (!roots.length) return { ok: false, code: "TOOL_DISABLED" };
  const c = confineToRoots(roots, args.path);
  if (!c.ok) return c;
  if (!approved) return { ok: false, code: "APPROVAL_REQUIRED", status: "WAITING_APPROVAL", risk: "high" };
  fs.mkdirSync(path.dirname(c.path), { recursive: true });
  const again = confineToRoots(roots, args.path);
  if (!again.ok) return again;
  fs.writeFileSync(again.path, String(args.content ?? ""), "utf8");
  return { ok: true, code: "OK", risk: "high", written: true };
}

const META = /[;|&`><]|\$\(|\|\|/;

function commandForbidden(command, args) {
  const joined = [command, ...(args ?? [])].join(" ");
  if (META.test(joined)) return true;
  const name = path.basename(String(command ?? ""));
  if (["env", "printenv", "set", "export", "mkfs", "dd", "shutdown", "reboot", "curl", "wget"].includes(name)) return true;
  if (name === "rm" && (args ?? []).some((a) => String(a).includes("-rf") || String(a) === "-r" || String(a) === "-f")) return true;
  if (/rm\s+-rf\s+\/?/.test(joined) && /\//.test(joined)) return true;
  return false;
}

function isAllowlisted(command, args) {
  const name = path.basename(String(command ?? ""));
  const argv = args ?? [];
  if (name === "ls" && argv.every((a) => typeof a === "string" && !a.startsWith("-") || /^-[al]+$/.test(a))) return argv.length <= 4;
  if (name === "pwd" && argv.length === 0) return true;
  if (name === "git" && argv.length === 1 && argv[0] === "status") return true;
  if (name === "git" && argv.length === 3 && argv[0] === "log" && argv[1] === "-n" && /^\d{1,3}$/.test(String(argv[2]))) return true;
  if (name === "node" && argv.length === 1 && argv[0] === "--version") return true;
  return false;
}

function approvalOk(approval) {
  if (!approval) return false;
  if (typeof approval === "string") return approval.length >= 8;
  return approval.approved === true && typeof approval.decisionId === "string" && approval.decisionId.length >= 8;
}

function runSpawn(command, args, timeoutMs = 15000) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { shell: false, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let size = 0;
    let killed = false;
    const cap = 32 * 1024;
    const timer = setTimeout(() => { killed = true; child.kill("SIGKILL"); }, timeoutMs);
    const take = (chunk, which) => {
      size += chunk.length;
      if (size > cap) { killed = true; child.kill("SIGKILL"); return; }
      if (which === "out") stdout += chunk.toString("utf8");
      else stderr += chunk.toString("utf8");
    };
    child.stdout.on("data", (c) => take(c, "out"));
    child.stderr.on("data", (c) => take(c, "err"));
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ ok: false, code: "SPAWN_FAILED", exitCode: null, stdout: "", stderr: String(err.message ?? "") });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        ok: !killed && code === 0,
        code: killed ? "OUTPUT_OR_TIMEOUT_LIMIT" : "OK",
        exitCode: code,
        stdout: redactSecrets(stdout).slice(0, cap),
        stderr: redactSecrets(stderr).slice(0, cap),
      });
    });
  });
}

export async function hostShellExec(args = {}, options = {}, approval = null) {
  if (options.enableShell !== true) return { ok: false, code: "TOOL_DISABLED" };
  const command = String(args.command ?? "");
  const argv = Array.isArray(args.args) ? args.args.map(String) : [];
  if (!command) return { ok: false, code: "COMMAND_REQUIRED" };
  if (commandForbidden(command, argv)) return { ok: false, code: "COMMAND_FORBIDDEN" };
  if (isAllowlisted(command, argv)) {
    const out = await runSpawn(command, argv);
    return { ...out, risk: "low" };
  }
  if (!approvalOk(approval)) return { ok: false, code: "APPROVAL_REQUIRED", status: "WAITING_APPROVAL", risk: "high" };
  const out = await runSpawn(command, argv);
  return { ...out, risk: "high", approved: true };
}
