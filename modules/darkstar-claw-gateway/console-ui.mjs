// iPhone-friendly local console UI and JSON control plane.
// Planning goes through model-router + loopback Ollama. No hardcoded planner.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { isLoopbackHost } from "./config.mjs";
import { loadSkillFile } from "./skill-loader.mjs";
import { MemoryStore } from "./memory-store.mjs";
import { ToolRunner, redactSecrets } from "./tool-runner.mjs";
import { AutonomyLoop } from "./autonomy-loop.mjs";
import { HeartbeatScheduler } from "./heartbeat-scheduler.mjs";
import { CronStore } from "./scheduler/cron-store.mjs";
import { routeModel } from "./model-router.mjs";
import { createOllamaAdapter, checkOllamaUrl, DEFAULT_OLLAMA_URL } from "./providers/ollama-adapter.mjs";
import { createFreeCloudProviders } from "./adapters/free-cloud-adapter.mjs";
import { ChannelHub } from "./channels/channel-hub.mjs";
import { McpBridge } from "./tools/mcp-bridge.mjs";
import { recordExperience, getExperienceStats } from "./memory/experience-store.mjs";
import { SessionStore, SessionError, normalizeSessionId } from "./session-store.mjs";
import { buildDailyBriefing, formatBriefingMarkdown } from "./briefing-builder.mjs";
import { createResourceGuard, summarizeHostHealth } from "./resource-guard.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

export const SECURITY_HEADERS = Object.freeze({
  "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
});

export const CONSOLE_HTML = `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>暗星本機控制台</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "PingFang TC", sans-serif; background: #0b1020; color: #eef2ff; }
  main { max-width: 720px; margin: 0 auto; padding: 16px 16px 48px; }
  h1 { font-size: 1.4rem; }
  section { background: #151b2e; border-radius: 16px; padding: 14px; margin: 12px 0; }
  textarea, input { width: 100%; box-sizing: border-box; font-size: 16px; border-radius: 12px; border: 1px solid #334; background: #0b1020; color: #eef2ff; padding: 12px; }
  button { min-height: 48px; min-width: 48px; font-size: 16px; border: 0; border-radius: 12px; padding: 12px 16px; margin: 6px 6px 0 0; background: #4f7cff; color: white; }
  button.secondary { background: #334155; }
  pre { white-space: pre-wrap; word-break: break-word; font-size: 14px; }
  .row { display: flex; flex-wrap: wrap; }
</style>
</head>
<body>
<main>
  <h1>暗星本機控制台</h1>
  <p>只在本機使用。費用 $0。高風險動作需要你核准。</p>
  <section>
    <label for="token">存取權杖（非本機連線時才需要）</label>
    <input id="token" type="password" autocomplete="off">
  </section>
  <section>
    <h2>目標</h2>
    <textarea id="goal" rows="3" placeholder="輸入要交給暗星的目標"></textarea>
    <div class="row">
      <button id="runGoal">送出目標</button>
      <button id="riskGoal" class="secondary">送出需核准的目標</button>
      <button id="heartbeat" class="secondary">執行一次心跳</button>
    </div>
    <pre id="result">尚未執行</pre>
  </section>
  <section>
    <h2>等待核准</h2>
    <div id="approvals">沒有等待中的動作</div>
  </section>
  <section>
    <h2>技能</h2>
    <pre id="skills">載入中</pre>
  </section>
  <section>
    <h2>記憶</h2>
    <pre id="memory">載入中</pre>
  </section>
  <section>
    <h2>稽核紀錄</h2>
    <pre id="audit">載入中</pre>
  </section>
</main>
<script>
const state = { pending: [] };
function headers() {
  const h = { "content-type": "application/json" };
  const t = document.getElementById("token").value.trim();
  if (t) h.authorization = "Bearer " + t;
  return h;
}
async function api(path, options) {
  const res = await fetch(path, Object.assign({ headers: headers() }, options || {}));
  return res.json();
}
function show(id, value) {
  document.getElementById(id).textContent = typeof value === "string" ? value : JSON.stringify(value, null, 2);
}
function renderApprovals() {
  const box = document.getElementById("approvals");
  box.textContent = "";
  if (!state.pending.length) { box.textContent = "沒有等待中的動作"; return; }
  for (const item of state.pending) {
    const p = document.createElement("p");
    p.textContent = item.id + " · " + (item.pending && item.pending.tool ? item.pending.tool : "");
    const ok = document.createElement("button");
    ok.textContent = "核准";
    ok.onclick = () => decide(item.id, "approve");
    const no = document.createElement("button");
    no.textContent = "拒絕";
    no.className = "secondary";
    no.onclick = () => decide(item.id, "reject");
    box.appendChild(p); box.appendChild(ok); box.appendChild(no);
  }
}
async function decide(id, decision) {
  const out = await api("/api/approvals/" + encodeURIComponent(id), { method: "POST", body: JSON.stringify({ decision }) });
  state.pending = state.pending.filter((x) => x.id !== id);
  renderApprovals();
  show("result", out);
  await refresh();
}
async function submit(goal) {
  const out = await api("/api/goals", { method: "POST", body: JSON.stringify({ goal }) });
  show("result", out);
  if (out.status === "WAITING_APPROVAL" && out.approvalId) {
    state.pending.push({ id: out.approvalId, pending: out.checkpoint && out.checkpoint.pending });
    renderApprovals();
  }
  await refresh();
}
async function refresh() {
  const skills = await api("/api/skills");
  show("skills", (skills.skills || []).map((s) => s.name + " — " + s.description).join("\n") || "沒有技能");
  const memory = await api("/api/memory");
  show("memory", memory.memory || "（空白）");
  const audit = await api("/api/audit");
  show("audit", (audit.entries || []).map((e) => [e.timestamp, e.tool || e.decision, e.outcome || e.status, e.code || ""].join(" · ")).join("\n") || "（空白）");
  const approvals = await api("/api/approvals");
  if (approvals.approvals) {
    state.pending = approvals.approvals.filter((a) => a.status === "WAITING_APPROVAL").map((a) => ({ id: a.id, pending: a.checkpoint && a.checkpoint.pending }));
    renderApprovals();
  }
}
document.getElementById("runGoal").onclick = () => submit(document.getElementById("goal").value);
document.getElementById("riskGoal").onclick = () => submit("高風險：刪除暫存筆記");
document.getElementById("heartbeat").onclick = async () => { show("result", await api("/api/heartbeat", { method: "POST", body: "{}" })); await refresh(); };
refresh();
</script>
</body>
</html>`;



export const GITHUB_PAGES_ORIGIN = "https://m9wmtcb782-arch.github.io";
const LOOPBACK_ORIGIN = /^http:\/\/(127\.0\.0\.1|localhost)(:\d{1,5})?$/;

/** Validate an explicitly configured origin. Never accepts "*". */
export function normalizeAllowOrigin(value) {
  const raw = String(value ?? "").trim();
  if (!raw || raw === "*" || raw.includes("*")) return null;
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password || url.search || url.hash) return null;
  if (url.pathname !== "/" && url.pathname !== "") return null;
  if (raw.replace(/\/$/, "") !== url.origin) return null;
  return url.origin;
}

export function parseAllowOrigins(values) {
  const list = [];
  const rejected = [];
  for (const value of values ?? []) {
    for (const part of String(value).split(",")) {
      const item = part.trim();
      if (!item) continue;
      const origin = normalizeAllowOrigin(item);
      if (!origin) rejected.push(item);
      else if (!list.includes(origin)) list.push(origin);
    }
  }
  return { ok: rejected.length === 0, origins: list, rejected };
}

export function isAllowedOrigin(origin, extra = []) {
  if (typeof origin !== "string" || origin.length === 0 || origin === "*") return false;
  if (origin === GITHUB_PAGES_ORIGIN) return true;
  if (LOOPBACK_ORIGIN.test(origin)) return true;
  return extra.includes(origin);
}

function listSkills(skillsDir) {
  if (!fs.existsSync(skillsDir)) return [];
  const out = [];
  for (const name of fs.readdirSync(skillsDir).sort()) {
    const file = path.join(skillsDir, name, "SKILL.md");
    if (!fs.existsSync(file)) continue;
    const parsed = loadSkillFile(file);
    out.push({
      id: name,
      ok: parsed.ok,
      code: parsed.code,
      name: parsed.skill?.name ?? name,
      description: parsed.skill?.description ?? "",
      metadata: parsed.skill?.metadata ?? {},
      flags: parsed.skill?.flags ?? [],
    });
  }
  return out;
}

const DEFAULT_MAX_BODY_BYTES = 256 * 1024;

function readBody(req, res, maxBodyBytes = DEFAULT_MAX_BODY_BYTES) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const done = (value) => { if (!settled) { settled = true; resolve(value); } };
    const tooLarge = () => {
      if (settled) return;
      settled = true;
      if (res && !res.headersSent) send(res, 413, { ok: false, code: "PAYLOAD_TOO_LARGE", maxBytes: maxBodyBytes });
      req.pause();
      req.resume();
      resolve({ error: "PAYLOAD_TOO_LARGE", responded: true });
    };
    const declared = Number(req.headers["content-length"]);
    if (Number.isFinite(declared) && declared > maxBodyBytes) {
      tooLarge();
      return;
    }
    req.on("data", (c) => {
      if (settled) return;
      size += c.length;
      if (size > maxBodyBytes) { tooLarge(); return; }
      chunks.push(c);
    });
    req.on("end", () => {
      if (settled) return;
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw.trim()) return done({ empty: true, value: null });
      try { done({ value: JSON.parse(raw) }); } catch { done({ error: "INVALID_JSON" }); }
    });
    req.on("error", () => done({ error: "INVALID_JSON" }));
  });
}

function send(res, status, body, type = "application/json; charset=utf-8") {
  const payload = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, { ...SECURITY_HEADERS, "content-type": type, ...(res.corsHeaders ?? {}) });
  res.end(payload);
}

function tokenMatches(header, token) {
  const got = Buffer.from(String(header ?? ""));
  const want = Buffer.from("Bearer " + token);
  if (got.length !== want.length) {
    crypto.timingSafeEqual(want, want);
    return false;
  }
  return crypto.timingSafeEqual(got, want);
}

function approvalsPath(root) { return path.join(root, "approvals.json"); }

function loadApprovals(root) {
  const p = approvalsPath(root);
  if (!fs.existsSync(p)) return { seq: 0, approvals: [] };
  try {
    const data = JSON.parse(fs.readFileSync(p, "utf8"));
    return { seq: Number(data.seq) || 0, approvals: Array.isArray(data.approvals) ? data.approvals : [] };
  } catch {
    return { seq: 0, approvals: [] };
  }
}

function saveApprovals(rt) {
  fs.mkdirSync(rt.root, { recursive: true });
  fs.writeFileSync(approvalsPath(rt.root), JSON.stringify({ seq: rt.seq, approvals: rt.approvals }, null, 2), "utf8");
}

function appendMemory(rt, text) {
  const prev = rt.memory.readMemory("darkstar") || "";
  rt.memory.writeMemory("darkstar", prev + (prev && !prev.endsWith("\n") ? "\n" : "") + text + "\n");
}

export function createConsoleRuntime({ dataDir, dataRoot, skillsDir, ollamaUrl, providers, timeoutMs, enableWeb = false, enableGithubRead = false, allowLoopbackForTest = false, githubApiBaseUrl, enableFreeCloud = false, enableChannels = false, allowedSenderIds = [], enableShell = false, allowHostRoots = [], enableMcp = false, mcpEndpoint, env, enableBrowser = false, browserRunner, lookupBinary, enableEmail = false, allowEmailTo = [], emailTransport, groqModel, geminiModel, enableEmailRead = false, allowEmailFrom = [], resourceGuard, enableResourceGuard } = {}) {
  const root = path.resolve(dataDir ?? dataRoot ?? fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "darkstar-claw-console-")));
  fs.mkdirSync(root, { recursive: true });
  const workspace = path.join(root, "workspace");
  fs.mkdirSync(workspace, { recursive: true });
  const auditPath = path.join(root, "audit.jsonl");
  const memory = new MemoryStore(root);
  const toolRunner = new ToolRunner({
    workspaceRoot: workspace,
    auditPath,
    networkTools: { enableWeb: enableWeb === true, enableGithubRead: enableGithubRead === true, allowLoopbackForTest: allowLoopbackForTest === true, apiBaseUrl: githubApiBaseUrl, enableShell: enableShell === true, allowHostRoots, enableBrowser: enableBrowser === true, runner: browserRunner, lookupBinary, enableEmail: enableEmail === true, allowEmailTo, emailTransport, env: env ?? process.env, enableEmailRead: enableEmailRead === true, allowEmailFrom },
  });
  const url = ollamaUrl || process.env.DARKSTAR_OLLAMA_URL || DEFAULT_OLLAMA_URL;
  const resourceGuardInstance = resourceGuard ?? createResourceGuard();
  const guardEnv = String((env ?? process.env).DARKSTAR_RESOURCE_GUARD ?? "").trim().toLowerCase();
  const guardOn = enableResourceGuard === true || guardEnv === "1" || guardEnv === "true";
  const ollama = createOllamaAdapter(guardOn ? { url, timeoutMs, resourceGuard: resourceGuardInstance } : { url, timeoutMs });
  const cloud = createFreeCloudProviders({ enableFreeCloud: enableFreeCloud === true, env: env ?? process.env, groqModel, geminiModel });
  const chain = providers ?? { ollama, computeMesh: { enabled: false }, groq: cloud.groq, gemini: cloud.gemini };
  toolRunner.networkTools.dataDir = root;
  const loop = new AutonomyLoop({
    dataDir: root,
    modelRouter: (request, injected, telemetry) => routeModel(request, injected ?? chain, telemetry),
    providers: chain,
    toolRunner,
    memory,
  });
  const cronStore = new CronStore(root);
  const heartbeat = new HeartbeatScheduler({
    heartbeatPath: path.join(here, "personas/darkstar/HEARTBEAT.md"),
    autonomyLoop: loop,
    cronStore,
    auditPath,
  });
  const sessions = new SessionStore({ dataDir: root });
  const stored = loadApprovals(root);
  const mcp = new McpBridge({ enableMcp: enableMcp === true, endpoint: mcpEndpoint });
  toolRunner.networkTools.mcp = mcp;
  const channels = new ChannelHub({
    enableChannels: enableChannels === true,
    allowedSenderIds,
    lineSecret: (env ?? process.env).LINE_CHANNEL_SECRET ?? "",
    autonomyLoop: loop,
    audit: toolRunner,
  });
  const capabilities = {
    freeCloud: enableFreeCloud === true,
    web: enableWeb === true,
    githubRead: enableGithubRead === true,
    hostRootsCount: Array.isArray(allowHostRoots) ? allowHostRoots.length : 0,
    shell: enableShell === true,
    mcp: enableMcp === true,
    browser: enableBrowser === true,
    channels: enableChannels === true,
    email: enableEmail === true,
    emailRead: enableEmailRead === true,
  };
  return {
    capabilities,
    channels,
    mcp,
    root,
    dataDir: root,
    workspace,
    auditPath,
    memory,
    toolRunner,
    loop,
    heartbeat,
    cronStore,
    ollamaUrl: url,
    ollama,
    resourceGuardEnabled: guardOn,
    cloudModels: cloud.models,
    ollamaUrlCheck: checkOllamaUrl(url),
    skillsDir: skillsDir ?? path.join(here, "skills"),
    approvals: stored.approvals,
    seq: stored.seq,
    sessions,
    resourceGuard: resourceGuardInstance,
  };
}


function sessionIdFromRaw(reqUrl) {
  const raw = String(reqUrl ?? "").split("?")[0];
  if (raw === "/api/sessions" || raw === "/api/sessions/") return { kind: "list" };
  if (!raw.startsWith("/api/sessions/")) return null;
  const rest = raw.slice("/api/sessions/".length);
  if (!rest || rest.includes("/") || rest.includes("\\") || rest.includes("%") || rest.includes("..")) {
    return { kind: "invalid" };
  }
  try {
    normalizeSessionId(rest);
  } catch {
    return { kind: "invalid" };
  }
  return { kind: "id", id: rest };
}

function recordGoalSession(rt, sessionId, goal, result) {
  const store = rt.sessions;
  if (!store) return;
  const model = result?.provider ?? result?.model ?? "";
  const executed = Array.isArray(result?.executed) ? result.executed : [];
  const toolCalls = executed.map((step) => ({
    tool: step?.tool ?? step?.name ?? "tool",
    outcome: step?.status ?? step?.code ?? (step?.ok === false ? "failed" : "ok"),
  }));
  const summary = result?.summary || result?.status || result?.code || "";
  store.append(sessionId, { role: "user", content: goal, model_used: model, tool_calls: [] });
  store.append(sessionId, { role: "assistant", content: String(summary), model_used: model, tool_calls: toolCalls });
}


function listDraftMetadata(root) {
  const dir = path.join(root, "drafts");
  const drafts = [];
  if (!fs.existsSync(dir)) return drafts;
  for (const name of fs.readdirSync(dir).filter((f) => f.endsWith(".json"))) {
    try {
      const item = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
      drafts.push({ id: item.id ?? "", subject: item.subject ?? "" });
    } catch {}
  }
  return drafts;
}

function briefingForRuntime(rt, env) {
  return buildDailyBriefing({
    sessionStore: rt.sessions,
    experienceStore: rt.root,
    cronStore: rt.cronStore,
    drafts: listDraftMetadata(rt.root),
    capabilities: rt.capabilities,
    env: env ?? rt.toolRunner?.networkTools?.env ?? process.env,
    hostHealth: rt.resourceGuard ? rt.resourceGuard.evaluate() : undefined,
  });
}

export function createConsoleServer({ host = "127.0.0.1", token = "", runtime, allowOrigins = [] } = {}) {
  const rt = runtime ?? createConsoleRuntime();
  const requiredToken = String(token ?? "");
  const needsAuth = requiredToken.trim() !== "" || !isLoopbackHost(host);
  const server = http.createServer(async (req, res) => {
    try {
      const origin = typeof req.headers.origin === "string" ? req.headers.origin : "";
      const originAllowed = isAllowedOrigin(origin, allowOrigins);
      res.corsHeaders = originAllowed ? { "Access-Control-Allow-Origin": origin, "Vary": "Origin" } : {};
      if (req.method === "OPTIONS") {
        if (!originAllowed) {
          res.writeHead(403, { ...SECURITY_HEADERS, "content-type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: false, code: "CORS_ORIGIN_FORBIDDEN" }));
          return;
        }
        res.writeHead(204, {
          ...SECURITY_HEADERS,
          "Access-Control-Allow-Origin": origin,
          "Vary": "Origin",
          "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization",
        });
        res.end();
        return;
      }
      if (needsAuth) {
        if (!requiredToken || !tokenMatches(req.headers.authorization, requiredToken)) {
          send(res, 401, { ok: false, code: "UNAUTHORIZED" });
          return;
        }
      }
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (req.method === "GET" && url.pathname === "/") {
        send(res, 200, CONSOLE_HTML, "text/html; charset=utf-8");
        return;
      }
      if (req.method === "GET" && (url.pathname === "/api/status" || url.pathname === "/health")) {
        send(res, 200, { ok: true, service: "darkstar-claw-console", host, zeroSpend: true, pendingApprovals: rt.approvals.filter((a) => a.status === "WAITING_APPROVAL").length, capabilities: rt.capabilities, host_health: summarizeHostHealth((rt.resourceGuard ?? createResourceGuard()).evaluate()) });
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/briefing") {
        const format = url.searchParams.get("format");
        if (format != null && format !== "" && format !== "json" && format !== "md") {
          send(res, 400, { ok: false, code: "INVALID_FORMAT" });
          return;
        }
        const briefing = briefingForRuntime(rt);
        if (format === "md") {
          send(res, 200, formatBriefingMarkdown(briefing), "text/markdown; charset=utf-8");
          return;
        }
        send(res, 200, { ok: true, briefing });
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/state") {
        const entries = fs.existsSync(rt.auditPath)
          ? fs.readFileSync(rt.auditPath, "utf8").split("\n").filter(Boolean).map((line) => { try { return JSON.parse(line); } catch { return { outcome: "UNREADABLE_AUDIT_LINE" }; } })
          : [];
        send(res, 200, {
          ok: true,
          service: "darkstar-claw-console",
          host,
          zeroSpend: true,
          memory: rt.memory.readMemory("darkstar"),
          approvals: rt.approvals,
          entries: redactSecrets(entries),
          skills: listSkills(rt.skillsDir),
          pendingApprovals: rt.approvals.filter((a) => a.status === "WAITING_APPROVAL").length,
          capabilities: rt.capabilities,
        });
        return;
      }
      const channelMatch = url.pathname.match(/^\/api\/channels\/(telegram|line|discord)$/);
      if (req.method === "POST" && channelMatch) {
        const body = await readBody(req, res, rt.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES);
        if (body.responded) return;
        const payload = body.value && typeof body.value === "object" ? body.value : {};
        const result = await rt.channels.handle({
          platform: channelMatch[1],
          payload,
          rawBody: typeof payload.rawBody === "string" ? payload.rawBody : JSON.stringify(payload),
          signature: String(req.headers["x-line-signature"] ?? ""),
        });
        send(res, 200, result);
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/tools") {
        const body = await readBody(req, res, rt.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES);
        if (body.responded) return;
        if (body.error || !body.value || typeof body.value !== "object" || Array.isArray(body.value)) {
          send(res, 400, { ok: false, code: "INVALID_JSON" });
          return;
        }
        const tool = String(body.value.tool ?? "");
        if (!["fetch_public_url", "github_read_base1", "draft_email", "send_email", "read_inbox"].includes(tool)) {
          send(res, 400, { ok: false, code: "UNKNOWN_TOOL" });
          return;
        }
        const result = await rt.toolRunner.run({ agent: "darkstar", tool, tier: "safe_read", args: body.value.args ?? {} });
        if (result.status === "WAITING_APPROVAL") {
          rt.seq += 1;
          const id = "approval-" + rt.seq;
          rt.approvals.push({ id, status: "WAITING_APPROVAL", checkpoint: { pending: { tool, tier: "high_risk", args: body.value.args ?? {} } }, createdAt: new Date().toISOString() });
          saveApprovals(rt);
          send(res, 200, { ok: false, code: result.code ?? "APPROVAL_REQUIRED", status: "WAITING_APPROVAL", tool, approvalId: id, output: result.output ?? null });
          return;
        }
        send(res, 200, { ok: result.ok, code: result.code ?? null, tool, output: result.output ?? null });
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/skills") {
        send(res, 200, { ok: true, skills: listSkills(rt.skillsDir) });
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/memory/search") {
        const q = url.searchParams.get("q") ?? "";
        const result = await rt.toolRunner.run({ agent: "darkstar", tool: "search_memory", args: { query: q } });
        send(res, 200, { ok: result.ok, query: q, results: result.output?.results ?? [] });
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/jobs") {
        const jobs = rt.cronStore.listJobs();
        send(res, 200, { ok: true, count: jobs.length, jobs });
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/jobs") {
        const body = await readBody(req, res, rt.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES);
        if (body.responded) return;
        if (body.error || !body.value || typeof body.value !== "object" || Array.isArray(body.value)) {
          send(res, 400, { ok: false, code: "INVALID_JSON" });
          return;
        }
        const created = rt.cronStore.createJob(body.value);
        if (!created.ok) {
          send(res, 400, { ok: false, code: created.code, error: created.error });
          return;
        }
        fs.appendFileSync(rt.auditPath, JSON.stringify({ timestamp: new Date().toISOString(), tool: "cron_job", decision: "CREATE", outcome: "OK", jobId: created.job.id, name: created.job.name }) + "\n", "utf8");
        send(res, 201, { ok: true, job: created.job });
        return;
      }
      const jobToggle = url.pathname.match(/^\/api\/jobs\/([^/]+)\/toggle$/);
      if (req.method === "POST" && jobToggle) {
        const toggled = rt.cronStore.toggleJob(decodeURIComponent(jobToggle[1]));
        if (!toggled.ok) { send(res, 404, { ok: false, code: "NOT_FOUND" }); return; }
        fs.appendFileSync(rt.auditPath, JSON.stringify({ timestamp: new Date().toISOString(), tool: "cron_job", decision: "TOGGLE", outcome: toggled.job.enabled ? "ENABLED" : "PAUSED", jobId: toggled.job.id }) + "\n", "utf8");
        send(res, 200, { ok: true, job: toggled.job });
        return;
      }
      const jobDelete = url.pathname.match(/^\/api\/jobs\/([^/]+)\/delete$/);
      if (req.method === "POST" && jobDelete) {
        const deleted = rt.cronStore.deleteJob(decodeURIComponent(jobDelete[1]));
        if (!deleted.ok) { send(res, 404, { ok: false, code: "NOT_FOUND" }); return; }
        fs.appendFileSync(rt.auditPath, JSON.stringify({ timestamp: new Date().toISOString(), tool: "cron_job", decision: "DELETE", outcome: "OK", jobId: deleted.id }) + "\n", "utf8");
        send(res, 200, { ok: true, id: deleted.id });
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/drafts") {
        const dir = path.join(rt.root, "drafts");
        const drafts = [];
        if (fs.existsSync(dir)) {
          for (const name of fs.readdirSync(dir).filter((f) => f.endsWith(".json"))) {
            try {
              const item = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
              drafts.push({ id: item.id ?? name, to: item.to ?? "", subject: item.subject ?? "", body: item.body ?? "", createdAt: item.createdAt ?? "", file: name });
            } catch {}
          }
        }
        drafts.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) || String(b.file).localeCompare(String(a.file)));
        send(res, 200, { ok: true, count: drafts.length, drafts });
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/experiences/stats") {
        send(res, 200, { ok: true, ...getExperienceStats(rt.root) });
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/memory") {
        send(res, 200, { ok: true, memory: rt.memory.readMemory("darkstar"), path: path.join(rt.root, "agents", "darkstar", "MEMORY.md") });
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/audit") {
        const entries = fs.existsSync(rt.auditPath)
          ? fs.readFileSync(rt.auditPath, "utf8").split("\n").filter(Boolean).map((line) => { try { return JSON.parse(line); } catch { return { outcome: "UNREADABLE_AUDIT_LINE" }; } })
          : [];
        send(res, 200, { ok: true, entries: redactSecrets(entries) });
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/approvals") {
        send(res, 200, { ok: true, approvals: rt.approvals });
        return;
      }
      const sessionRoute = sessionIdFromRaw(req.url);
      if (sessionRoute) {
        if (sessionRoute.kind === "list") {
          if (req.method !== "GET") {
            send(res, 405, { ok: false, code: "METHOD_NOT_ALLOWED" });
            return;
          }
          send(res, 200, { ok: true, sessions: rt.sessions.list() });
          return;
        }
        if (sessionRoute.kind === "invalid") {
          send(res, 400, { ok: false, code: "INVALID_SESSION_ID" });
          return;
        }
        const id = sessionRoute.id;
        if (req.method === "GET") {
          const urlLimit = new URL(req.url ?? "/", "http://127.0.0.1").searchParams.get("limit");
          const limit = urlLimit == null || urlLimit === "" ? 50 : Number(urlLimit);
          const found = rt.sessions.get(id, { limit });
          if (!found) {
            send(res, 404, { ok: false, code: "SESSION_NOT_FOUND" });
            return;
          }
          send(res, 200, { ok: true, ...found });
          return;
        }
        if (req.method === "DELETE") {
          const deleted = rt.sessions.delete(id);
          if (!deleted) {
            send(res, 404, { ok: false, code: "SESSION_NOT_FOUND" });
            return;
          }
          send(res, 200, { ok: true, deleted: true, session_id: id });
          return;
        }
        send(res, 405, { ok: false, code: "METHOD_NOT_ALLOWED" });
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/goals") {
        const body = await readBody(req, res, rt.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES);
        if (body.responded) return;
        if (body.error === "INVALID_JSON" || body.error === "BODY_TOO_LARGE") {
          send(res, 400, { ok: false, code: "INVALID_JSON" });
          return;
        }
        if (body.empty || body.value === null || typeof body.value !== "object" || Array.isArray(body.value)) {
          send(res, 400, { ok: false, code: body.empty ? "EMPTY_GOAL" : "INVALID_JSON" });
          return;
        }
        if (typeof body.value.goal !== "string" || body.value.goal.trim() === "") {
          send(res, 400, { ok: false, code: "EMPTY_GOAL" });
          return;
        }
        const goal = body.value.goal.trim();
        let sessionId = "default";
        try {
          sessionId = normalizeSessionId(body.value.session_id, { defaultIfEmpty: true });
        } catch (err) {
          send(res, 400, { ok: false, code: err?.code ?? "INVALID_SESSION_ID" });
          return;
        }
        const result = await rt.loop.run(goal);
        try { recordGoalSession(rt, sessionId, goal, result); } catch {}
        if (result.status === "WAITING_APPROVAL") {
          rt.seq += 1;
          const id = "approval-" + rt.seq;
          rt.approvals.push({ id, status: "WAITING_APPROVAL", checkpoint: result.checkpoint, createdAt: new Date().toISOString() });
          saveApprovals(rt);
          send(res, 200, { ok: false, ...result, approvalId: id });
          return;
        }
        send(res, 200, result);
        return;
      }
      const approvalMatch = url.pathname.match(/^\/api\/approvals\/([A-Za-z0-9_-]+)$/);
      if (req.method === "POST" && approvalMatch) {
        const id = approvalMatch[1];
        const item = rt.approvals.find((a) => a.id === id);
        if (!item || item.status !== "WAITING_APPROVAL") {
          send(res, 404, { ok: false, code: "APPROVAL_NOT_FOUND" });
          return;
        }
        const body = await readBody(req, res, rt.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES);
        if (body.responded) return;
        if (body.error || !body.value || typeof body.value !== "object" || Array.isArray(body.value)) {
          send(res, 400, { ok: false, code: "INVALID_JSON" });
          return;
        }
        const decision = String(body.value.decision ?? "");
        if (decision === "reject") {
          item.status = "REJECTED";
          item.resolvedAt = new Date().toISOString();
          saveApprovals(rt);
          appendMemory(rt, "## 核准決定\n- id：" + id + "\n- 決定：REJECTED\n- 已執行：否");
          rt.toolRunner.recordDecision({ agent: "darkstar", tool: item.checkpoint?.pending?.tool ?? "approval", tier: "high_risk", decision: "REJECT", outcome: "REJECTED", durationMs: 0, approvalId: id });
          recordExperience(rt.root, { goal: item.checkpoint?.goal ?? item.checkpoint?.pending?.tool ?? "", plan_summary: "approval rejected", outcome: "REJECTED", feedback: "REJECTED", model_provider: "" });
          send(res, 200, { ok: true, id, status: "REJECTED", executed: false });
          return;
        }
        if (decision !== "approve") {
          send(res, 400, { ok: false, code: "DECISION_REQUIRED" });
          return;
        }
        const pending = item.checkpoint?.pending ?? {};
        const executed = await rt.toolRunner.run({
          agent: "darkstar",
          tool: pending.tool,
          tier: pending.tier ?? "high_risk",
          args: pending.args ?? {},
          approvalToken: "console-approval",
        });
        item.status = executed.ok ? "APPROVED" : "APPROVAL_FAILED";
        item.resolvedAt = new Date().toISOString();
        item.result = { ok: executed.ok, code: executed.code ?? null, output: executed.output ?? null };
        saveApprovals(rt);
        appendMemory(rt, "## 核准決定\n- id：" + id + "\n- 決定：" + item.status + "\n- 工具：" + (pending.tool ?? "") + "\n- 已執行：" + (executed.ok ? "是" : "否"));
        recordExperience(rt.root, { goal: item.checkpoint?.goal ?? pending.tool ?? "", plan_summary: "approval " + item.status, outcome: item.status, feedback: "APPROVED", model_provider: "" });
        send(res, 200, { ok: executed.ok, id, status: item.status, executed: executed.ok, result: { ok: executed.ok, code: executed.code ?? null, output: executed.output ?? null } });
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/heartbeat") {
        const result = await rt.heartbeat.runOnce();
        const cronWaiting = (result.cronRuns ?? []).filter((run) => run.status === "WAITING_APPROVAL" && run.loop?.checkpoint);
        for (const run of cronWaiting) {
          rt.seq += 1;
          const id = "approval-" + rt.seq;
          rt.approvals.push({ id, status: "WAITING_APPROVAL", checkpoint: run.loop.checkpoint, createdAt: new Date().toISOString() });
          run.approvalId = id;
        }
        if (cronWaiting.length) saveApprovals(rt);
        if (result.loop?.status === "WAITING_APPROVAL" && !cronWaiting.some((run) => run.loop === result.loop)) {
          rt.seq += 1;
          const id = "approval-" + rt.seq;
          rt.approvals.push({ id, status: "WAITING_APPROVAL", checkpoint: result.loop.checkpoint, createdAt: new Date().toISOString() });
          saveApprovals(rt);
          send(res, 200, { ok: result.ok, ...result, approvalId: id });
          return;
        }
        send(res, 200, { ok: result.ok !== false, ...result });
        return;
      }
      send(res, 404, { ok: false, code: "NOT_FOUND" });
    } catch {
      send(res, 500, { ok: false, code: "CONSOLE_ERROR" });
    }
  });
  return { server, runtime: rt };
}

export function startConsoleServer({ host = "127.0.0.1", port = 0, token = "", runtime, dataDir, ollamaUrl, providers, timeoutMs, allowOrigins = [], enableWeb = false, enableGithubRead = false, enableFreeCloud = false, enableChannels = false, allowedSenderIds = [], enableShell = false, allowHostRoots = [], enableMcp = false, mcpEndpoint, enableBrowser = false, enableEmail = false, allowEmailTo = [], emailTransport, groqModel, geminiModel, env, enableEmailRead = false, allowEmailFrom = [], resourceGuard, enableResourceGuard } = {}) {
  if (!isLoopbackHost(host) && String(token ?? "").trim() === "") {
    return Promise.resolve({ ok: false, code: "NON_LOOPBACK_TOKEN_REQUIRED" });
  }
  const rt = runtime ?? createConsoleRuntime({ dataDir, ollamaUrl, providers, timeoutMs, enableWeb, enableGithubRead, enableFreeCloud, enableChannels, allowedSenderIds, enableShell, allowHostRoots, enableMcp, mcpEndpoint, enableBrowser, enableEmail, allowEmailTo, emailTransport, groqModel, geminiModel, env, enableEmailRead, allowEmailFrom, resourceGuard, enableResourceGuard });
  const parsedOrigins = parseAllowOrigins(allowOrigins);
  if (!parsedOrigins.ok) return Promise.resolve({ ok: false, code: "ALLOW_ORIGIN_INVALID", rejected: parsedOrigins.rejected });
  const created = createConsoleServer({ host, token, runtime: rt, allowOrigins: parsedOrigins.origins });
  return new Promise((resolve) => {
    created.server.listen(port, host, () => {
      const addr = created.server.address();
      resolve({ ok: true, server: created.server, runtime: created.runtime, host, port: typeof addr === "object" && addr ? addr.port : port });
    });
  });
}
