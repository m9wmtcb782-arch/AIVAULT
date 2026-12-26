// iPhone-friendly local console UI and JSON control plane.
// Inline HTML/CSS/JS only. No external CDN, scripts, or fonts.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isLoopbackHost } from "./config.mjs";
import { loadSkillFile } from "./skill-loader.mjs";
import { MemoryStore } from "./memory-store.mjs";
import { ToolRunner } from "./tool-runner.mjs";
import { AutonomyLoop } from "./autonomy-loop.mjs";
import { HeartbeatScheduler } from "./heartbeat-scheduler.mjs";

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
}
document.getElementById("runGoal").onclick = () => submit(document.getElementById("goal").value || "整理本地筆記");
document.getElementById("riskGoal").onclick = () => submit("高風險：刪除暫存筆記");
document.getElementById("heartbeat").onclick = async () => { show("result", await api("/api/heartbeat", { method: "POST", body: "{}" })); await refresh(); };
refresh();
</script>
</body>
</html>`;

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

function localPlanner(goal) {
  const text = String(goal ?? "");
  const risky = /高風險|刪除|delete/i.test(text);
  const steps = risky
    ? [{ tool: "delete_note", tier: "high_risk", args: { path: "notes/tmp.md" } }]
    : [
        { tool: "read_note", tier: "safe_read", args: { query: text } },
        { tool: "write_note", tier: "local_write", args: { path: "notes/goal.md", content: text } },
      ];
  return Promise.resolve({ ok: true, provider: "local-console-planner", output: { steps } });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > 64 * 1024) { reject(new Error("BODY_TOO_LARGE")); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { resolve({}); }
    });
    req.on("error", reject);
  });
}

function send(res, status, body, type = "application/json; charset=utf-8") {
  const payload = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, { ...SECURITY_HEADERS, "content-type": type });
  res.end(payload);
}

export function createConsoleRuntime({ dataRoot, skillsDir } = {}) {
  const root = dataRoot ?? fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "darkstar-claw-console-"));
  const memory = new MemoryStore(path.join(root, "memory"));
  const toolRunner = new ToolRunner({ workspaceRoot: path.join(root, "workspace") });
  const loop = new AutonomyLoop({ modelRouter: (req) => localPlanner(req.goal), toolRunner, memory });
  const heartbeat = new HeartbeatScheduler({
    heartbeatPath: path.join(here, "personas/darkstar/HEARTBEAT.md"),
    autonomyLoop: loop,
  });
  return {
    root,
    memory,
    toolRunner,
    loop,
    heartbeat,
    skillsDir: skillsDir ?? path.join(here, "skills"),
    approvals: new Map(),
    seq: 0,
  };
}

export function createConsoleServer({ host = "127.0.0.1", token = "", runtime } = {}) {
  const rt = runtime ?? createConsoleRuntime();
  const needsAuth = !isLoopbackHost(host);
  const server = http.createServer(async (req, res) => {
    try {
      if (needsAuth) {
        const h = String(req.headers.authorization ?? "");
        if (!token || h !== "Bearer " + token) {
          send(res, 401, { ok: false, code: "UNAUTHORIZED" });
          return;
        }
      }
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (req.method === "GET" && url.pathname === "/") {
        send(res, 200, CONSOLE_HTML, "text/html; charset=utf-8");
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/status") {
        send(res, 200, { ok: true, service: "darkstar-claw-console", host, zeroSpend: true, pendingApprovals: [...rt.approvals.values()].filter((a) => a.status === "WAITING_APPROVAL").length });
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/skills") {
        send(res, 200, { ok: true, skills: listSkills(rt.skillsDir) });
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/memory") {
        send(res, 200, { ok: true, memory: rt.memory.readMemory("darkstar") });
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/goals") {
        const body = await readBody(req);
        const goal = String(body.goal ?? "").trim() || "整理本地筆記";
        const result = await rt.loop.run(goal);
        if (result.status === "WAITING_APPROVAL") {
          rt.seq += 1;
          const id = "approval-" + rt.seq;
          rt.approvals.set(id, { id, status: "WAITING_APPROVAL", checkpoint: result.checkpoint });
          send(res, 200, { ok: false, ...result, approvalId: id });
          return;
        }
        send(res, 200, result);
        return;
      }
      const approvalMatch = url.pathname.match(/^\/api\/approvals\/([A-Za-z0-9_-]+)$/);
      if (req.method === "POST" && approvalMatch) {
        const id = approvalMatch[1];
        const item = rt.approvals.get(id);
        if (!item || item.status !== "WAITING_APPROVAL") {
          send(res, 404, { ok: false, code: "APPROVAL_NOT_FOUND" });
          return;
        }
        const body = await readBody(req);
        const decision = String(body.decision ?? "");
        if (decision === "reject") {
          item.status = "REJECTED";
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
        send(res, 200, { ok: executed.ok, id, status: item.status, executed: executed.ok, result: { ok: executed.ok, code: executed.code ?? null } });
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/heartbeat") {
        const result = await rt.heartbeat.runOnce();
        send(res, 200, { ok: true, ...result });
        return;
      }
      send(res, 404, { ok: false, code: "NOT_FOUND" });
    } catch {
      send(res, 500, { ok: false, code: "CONSOLE_ERROR" });
    }
  });
  return { server, runtime: rt };
}

export function startConsoleServer({ host = "127.0.0.1", port = 0, token = "", runtime } = {}) {
  if (!isLoopbackHost(host) && String(token ?? "").trim() === "") {
    return Promise.resolve({ ok: false, code: "NON_LOOPBACK_TOKEN_REQUIRED" });
  }
  const created = createConsoleServer({ host, token, runtime });
  return new Promise((resolve) => {
    created.server.listen(port, host, () => {
      const addr = created.server.address();
      resolve({ ok: true, server: created.server, runtime: created.runtime, host, port: typeof addr === "object" && addr ? addr.port : port });
    });
  });
}
