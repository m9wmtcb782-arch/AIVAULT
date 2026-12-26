// Tiered sandbox tool runner with secret-free audit log.
// Pure Node.js ESM, zero third-party dependencies.
import fs from "node:fs";
import path from "node:path";
import { fetchPublicUrl, githubReadBase1 } from "./tools/readonly-network-tools.mjs";
import { hostFileRead, hostFileWrite, hostShellExec } from "./tools/host-execution-tools.mjs";
import { browserSnapshot } from "./tools/browser-tool.mjs";
import { searchMemory } from "./memory/memory-index.mjs";
import { draftEmail, sendEmail, readInbox } from "./tools/email-tool.mjs";

export const TIERS = Object.freeze(["safe_read", "local_write", "high_risk"]);

const SECRET_KEY = /(api[_-]?key|token|password|passwd|secret|authorization|credential|private[_-]?key)/i;
const SECRET_VALUE = /(sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{8,}|AIza[A-Za-z0-9_-]{8,}|Bearer\s+\S+|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/g;

export function redactSecrets(value) {
  if (typeof value === "string") return value.replace(SECRET_VALUE, "[REDACTED]");
  if (Array.isArray(value)) return value.map(redactSecrets);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = SECRET_KEY.test(k) ? "[REDACTED]" : redactSecrets(v);
    return out;
  }
  return value;
}

function approvalValid(approval) {
  if (!approval) return false;
  if (typeof approval === "string") return approval.length >= 8;
  if (typeof approval.approvalToken === "string" && approval.approvalToken.length >= 8) return true;
  return approval.approved === true && typeof approval.decisionId === "string" && approval.decisionId.length >= 8;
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

/** Resolve target inside workspaceRoot, blocking .., absolute escape, and symlink escape. */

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

export function confinePath(workspaceRoot, target) {
  const root = path.resolve(workspaceRoot);
  if (!fs.existsSync(root)) fs.mkdirSync(root, { recursive: true });
  const rootReal = fs.realpathSync(root);
  const raw = String(target ?? "");
  if (raw.includes("\0")) return { ok: false, code: "PATH_TRAVERSAL_BLOCKED" };
  if (hasEncodedTraversal(raw)) return { ok: false, code: "PATH_TRAVERSAL_BLOCKED" };
  if (String(raw).split(/[\\/]/).some((part) => /^\.env$/i.test(part) || /^\.env\./i.test(part) || /^\.gateway-token$/i.test(part))) return { ok: false, code: "SENSITIVE_PATH_FORBIDDEN" };
  const candidate = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(root, raw);
  const inside = (p, base) => p === base || p.startsWith(base + path.sep);
  if (!inside(candidate, root) && !inside(candidate, rootReal)) return { ok: false, code: "PATH_TRAVERSAL_BLOCKED" };
  const ancestor = existingAncestor(candidate);
  let ancestorReal;
  try { ancestorReal = fs.realpathSync(ancestor); } catch { return { ok: false, code: "PATH_TRAVERSAL_BLOCKED" }; }
  if (!inside(ancestorReal, rootReal)) return { ok: false, code: "PATH_TRAVERSAL_BLOCKED" };
  if (fs.existsSync(candidate)) {
    const real = fs.realpathSync(candidate);
    if (!inside(real, rootReal)) return { ok: false, code: "PATH_TRAVERSAL_BLOCKED" };
  }
  const rest = path.relative(ancestor, candidate);
  return { ok: true, path: path.join(ancestorReal, rest), rootReal };
}

export class ToolRunner {
  constructor({ workspaceRoot, highRiskMode = "ask", allowSafeRead = true, handlers = {}, clock = () => new Date(), auditPath = null, networkTools = {} } = {}) {
    if (!workspaceRoot) throw new Error("WORKSPACE_ROOT_REQUIRED");
    this.workspaceRoot = path.resolve(workspaceRoot);
    this.highRiskMode = highRiskMode === "deny" ? "deny" : "ask";
    this.allowSafeRead = allowSafeRead !== false;
    this.handlers = handlers;
    this.clock = clock;
    this.auditPath = auditPath;
    this.networkTools = networkTools ?? {};
    this.audit = [];
    this.taskSeq = 0;
    if (auditPath && fs.existsSync(auditPath)) {
      this.audit = fs.readFileSync(auditPath, "utf8").split("\n").filter(Boolean).map((line) => {
        try { return JSON.parse(line); } catch { return { outcome: "UNREADABLE_AUDIT_LINE" }; }
      });
    }
  }

  #record(entry) {
    const clean = redactSecrets(entry);
    this.audit.push(clean);
    if (this.auditPath) {
      fs.mkdirSync(path.dirname(this.auditPath), { recursive: true });
      fs.appendFileSync(this.auditPath, JSON.stringify(clean) + "\n", "utf8");
    }
  }

  /** Append a non-tool decision (approval / rejection) to the same redacted audit log. */
  recordDecision(entry) {
    this.#record({ timestamp: this.clock().toISOString(), ...entry });
  }

  getAuditLog() {
    return this.audit.map((e) => ({ ...e }));
  }

  async run(invocation = {}) {
    const started = Date.now();
    const agent = String(invocation.agent ?? "darkstar");
    const tool = String(invocation.tool ?? "");
    const tier = String(invocation.tier ?? "");
    const args = invocation.args ?? {};
    const finish = (decision, outcome, extra = {}) => {
      const result = { ok: decision === "ALLOW" && outcome === "OK", decision, outcome, tier, tool, ...extra };
      this.#record({
        timestamp: this.clock().toISOString(),
        agent,
        tool,
        tier,
        decision,
        outcome,
        durationMs: Date.now() - started,
        args: redactSecrets(args),
        code: extra.code ?? null,
      });
      return result;
    };

    if (tool === "read_inbox") {
      const out = await readInbox(args, this.networkTools);
      if (out.ok) return finish("ALLOW", "OK", { code: out.code ?? "OK", output: out });
      return finish("DENY", "BLOCKED", { code: out.code ?? "TOOL_FAILED", output: out });
    }

    if (tool === "draft_email" || tool === "send_email") {
      const out = tool === "draft_email"
        ? draftEmail(args, this.networkTools)
        : await sendEmail(args, this.networkTools, invocation.approvalToken ?? invocation.approval);
      if (out.ok) return finish("ALLOW", "OK", { code: out.code ?? "OK", output: out });
      if (out.status === "WAITING_APPROVAL") return finish("ASK", "BLOCKED", { code: "APPROVAL_REQUIRED", status: "WAITING_APPROVAL", output: out });
      return finish("DENY", "BLOCKED", { code: out.code ?? "TOOL_FAILED", output: out });
    }

    if (tool === "browser_snapshot" || tool === "search_memory") {
      let out;
      if (tool === "browser_snapshot") out = await browserSnapshot(args, this.networkTools);
      else if (!this.networkTools.dataDir) out = { ok: false, code: "TOOL_DISABLED" };
      else out = { ok: true, code: "OK", results: searchMemory(this.networkTools.dataDir, args.query ?? args.q ?? "", 5) };
      if (out.ok) return finish("ALLOW", "OK", { code: out.code ?? "OK", output: out });
      return finish("DENY", "BLOCKED", { code: out.code ?? "TOOL_FAILED", output: out });
    }

    if (tool === "host_file_read" || tool === "host_file_write" || tool === "host_shell_exec" || tool === "mcp_list" || tool === "mcp_call") {
      let out;
      if (tool === "host_file_read") out = hostFileRead(args, this.networkTools);
      else if (tool === "host_file_write") out = hostFileWrite(args, this.networkTools, approvalValid(invocation.approvalToken ?? invocation.approval));
      else if (tool === "host_shell_exec") out = await hostShellExec(args, this.networkTools, invocation.approvalToken ?? invocation.approval);
      else if (!this.networkTools.mcp) out = { ok: false, code: "TOOL_DISABLED" };
      else if (tool === "mcp_list") out = await this.networkTools.mcp.listTools();
      else out = await this.networkTools.mcp.callTool(args.name, args.arguments ?? {}, invocation.approvalToken ?? invocation.approval);
      if (out.ok) return finish("ALLOW", "OK", { code: out.code ?? "OK", output: out });
      if (out.status === "WAITING_APPROVAL" || out.code === "APPROVAL_REQUIRED") return finish("ASK", "BLOCKED", { code: "APPROVAL_REQUIRED", status: "WAITING_APPROVAL", output: out });
      return finish("DENY", "BLOCKED", { code: out.code ?? "TOOL_FAILED", output: out });
    }

    if (tool === "fetch_public_url" || tool === "github_read_base1") {
      const out = tool === "fetch_public_url"
        ? await fetchPublicUrl(args, this.networkTools)
        : await githubReadBase1(args, this.networkTools);
      if (out.ok) return finish("ALLOW", "OK", { code: out.code ?? "OK", output: out });
      return finish("DENY", "BLOCKED", { code: out.code ?? "TOOL_FAILED", output: out });
    }

    if (!TIERS.includes(tier)) return finish("DENY", "BLOCKED", { code: "UNKNOWN_TIER" });

    if (tier === "safe_read") {
      if (!this.allowSafeRead) return finish("DENY", "BLOCKED", { code: "SAFE_READ_DISABLED" });
      if (args.path) {
        const c = confinePath(this.workspaceRoot, args.path);
        if (!c.ok) return finish("DENY", "BLOCKED", { code: c.code });
        if (typeof this.handlers.safe_read === "function") {
          const out = await this.handlers.safe_read({ ...args, resolvedPath: c.path });
          return finish("ALLOW", "OK", { output: out });
        }
        const text = fs.existsSync(c.path) ? fs.readFileSync(c.path, "utf8") : "";
        return finish("ALLOW", "OK", { output: text });
      }
      if (typeof this.handlers.safe_read === "function") {
        const out = await this.handlers.safe_read(args);
        return finish("ALLOW", "OK", { output: out });
      }
      return finish("ALLOW", "OK", { output: args.query ?? null });
    }

    if (tier === "local_write") {
      let rel = args.path;
      if (!rel) {
        this.taskSeq += 1;
        const stamp = this.clock().toISOString().replace(/[:.]/g, "-");
        rel = "notes/" + stamp + "-task" + this.taskSeq + ".md";
      }
      const c = confinePath(this.workspaceRoot, rel);
      if (!c.ok) return finish("DENY", "BLOCKED", { code: c.code });
      fs.mkdirSync(path.dirname(c.path), { recursive: true });
      // Re-check parent after mkdir in case of races / symlink parents.
      const again = confinePath(this.workspaceRoot, rel);
      if (!again.ok) return finish("DENY", "BLOCKED", { code: again.code });
      fs.writeFileSync(again.path, String(args.content ?? ""), "utf8");
      return finish("ALLOW", "OK", { output: { path: path.relative(again.rootReal, again.path) } });
    }

    // high_risk
    const approved = approvalValid(invocation.approvalToken ?? invocation.approval);
    if (this.highRiskMode === "deny" && !approved) return finish("DENY", "BLOCKED", { code: "HIGH_RISK_DENIED", approval_required: false });
    if (!approved) return finish("ASK", "BLOCKED", { code: "APPROVAL_REQUIRED", approval_required: true });
    if (typeof this.handlers.high_risk === "function") {
      const out = await this.handlers.high_risk(args);
      return finish("ALLOW", "OK", { output: out, approved: true });
    }
    if (tool === "delete_note" || tool === "delete_file" || tool === "delete") {
      if (!args.path) return finish("ALLOW", "FAILED", { code: "PATH_REQUIRED", approved: true });
      const c = confinePath(this.workspaceRoot, args.path);
      if (!c.ok) return finish("DENY", "BLOCKED", { code: c.code, approved: true });
      if (!fs.existsSync(c.path)) return finish("ALLOW", "FAILED", { code: "FILE_NOT_FOUND", approved: true, output: { deleted: false, path: args.path } });
      const st = fs.lstatSync(c.path);
      if (!st.isFile()) return finish("DENY", "BLOCKED", { code: "NOT_A_FILE", approved: true });
      fs.unlinkSync(c.path);
      const gone = !fs.existsSync(c.path);
      return finish("ALLOW", gone ? "OK" : "FAILED", { approved: true, output: { deleted: gone, path: path.relative(c.rootReal, c.path) } });
    }
    return finish("DENY", "BLOCKED", { code: "HIGH_RISK_UNSUPPORTED", approved: true });
  }
}
