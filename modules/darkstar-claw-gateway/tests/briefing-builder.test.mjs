import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildDailyBriefing, formatBriefingMarkdown } from "../briefing-builder.mjs";
import { SessionStore } from "../session-store.mjs";
import { CronStore } from "../scheduler/cron-store.mjs";
import { recordExperience } from "../memory/experience-store.mjs";
import { startConsoleServer } from "../console-ui.mjs";
import { ClawGateway } from "../gateway.mjs";
import { loadSkillFile } from "../skill-loader.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const skillsDir = path.resolve(here, "../skills");
const PASSWORD = "SuperSecretMailPass!999";
const BEARER = "test-bearer-secret-token-xyz";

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
  return fs.mkdtempSync(path.join(os.tmpdir(), "claw-briefing-"));
}
function close(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

test("briefing aggregates sessions, experiences, jobs, drafts, and mail", () => {
  const dataDir = tmp();
  const sessions = new SessionStore({ dataDir });
  sessions.append("founder-main", { role: "user", content: "整理今日簡報" });
  sessions.append("city-deck", { role: "assistant", content: "已整理" });
  recordExperience(dataDir, { goal: "完成巡檢", outcome: "COMPLETED", model_provider: "ollama" });
  recordExperience(dataDir, { goal: "等待額度", outcome: "PAUSED_QUOTA", model_provider: "ollama" });
  const cron = new CronStore(dataDir);
  cron.createJob({ name: "晨間巡檢", goal: "檢查節點", intervalMinutes: 30, enabled: true });
  cron.createJob({ name: "夜間整理", goal: "整理筆記", intervalMinutes: 60, enabled: false });
  const briefing = buildDailyBriefing({
    sessionStore: sessions,
    experienceStore: dataDir,
    cronStore: cron,
    drafts: [{ id: "draft-1", subject: "每日簡報草稿", body: "內容" }],
    capabilities: { email: false, channels: true },
    env: {
      DARKSTAR_SMTP_USER: "founder@gmail.com",
      DARKSTAR_SMTP_PASS: PASSWORD,
    },
    now: "2026-12-26T05:00:00.000Z",
  });
  assert.equal(briefing.sessions.total, 2);
  assert.ok(briefing.sessions.recent.some((item) => item.session_id === "founder-main"));
  assert.equal(briefing.experiences.total, 2);
  assert.equal(briefing.experiences.success, 1);
  assert.equal(briefing.jobs.total, 2);
  assert.equal(briefing.jobs.enabled, 1);
  assert.equal(briefing.jobs.disabled, 1);
  assert.equal(briefing.drafts.count, 1);
  assert.equal(briefing.mail.provider, "gmail");
  assert.equal(briefing.mail.smtp.host, "smtp.gmail.com");
  assert.match(briefing.mail.smtp.passStatus, /^set \(len=\d+\)$/);

  const md = formatBriefingMarkdown(briefing);
  for (const title of ["# 暗星每日簡報與自我健檢", "## 工作階段", "## 成長與經驗", "## 排程任務", "## 待審草稿", "## 郵件與通道就緒度"]) {
    assert.equal(md.includes(title), true, title);
  }
  assert.equal(md.includes("founder-main"), true);
  assert.equal(md.includes("晨間巡檢"), true);
  assert.equal(md.includes("smtp.gmail.com"), true);
  const gateway = new ClawGateway({});
  const wrapped = gateway.getDailyBriefing({ sessionStore: sessions, experienceStore: dataDir, cronStore: cron, drafts: [], env: {} });
  assert.equal(wrapped.ok, true);
  assert.equal(typeof wrapped.markdown, "string");
});

test("briefing json and markdown omit password, bearer token, and dataDir", () => {
  const dataDir = tmp();
  const sessions = new SessionStore({ dataDir });
  sessions.append("safe", { role: "user", content: "路徑 " + dataDir + " Bearer " + BEARER + " password=" + PASSWORD });
  const briefing = buildDailyBriefing({
    sessionStore: sessions,
    experienceStore: dataDir,
    cronStore: new CronStore(dataDir),
    drafts: [{ id: "d1", subject: "Bearer " + BEARER }],
    capabilities: { email: true },
    env: {
      DARKSTAR_SMTP_USER: "founder@gmail.com",
      DARKSTAR_SMTP_PASS: PASSWORD,
      DARKSTAR_IMAP_PASS: PASSWORD,
    },
  });
  const json = JSON.stringify(briefing);
  const md = formatBriefingMarkdown(briefing);
  for (const blob of [json, md]) {
    assert.equal(blob.includes(PASSWORD), false);
    assert.equal(blob.includes(BEARER), false);
    assert.equal(blob.includes(dataDir), false);
  }
});

test("GET /api/briefing enforces auth and format", async () => {
  const dataDir = tmp();
  const token = "briefing-token";
  const started = await startConsoleServer({
    host: "127.0.0.1",
    port: 0,
    dataDir,
    token,
    env: { DARKSTAR_SMTP_USER: "founder@gmail.com", DARKSTAR_SMTP_PASS: PASSWORD },
  });
  const base = "http://127.0.0.1:" + started.port;
  try {
    const missing = await fetch(base + "/api/briefing");
    assert.equal(missing.status, 401);
    const wrong = await fetch(base + "/api/briefing", { headers: { authorization: "Bearer wrong" } });
    assert.equal(wrong.status, 401);

    const auth = { authorization: "Bearer " + token };
    for (const url of ["/api/briefing", "/api/briefing?format=json"]) {
      const res = await fetch(base + url, { headers: auth });
      assert.equal(res.status, 200, url);
      assert.match(res.headers.get("content-type") || "", /application\/json/);
      const body = await res.json();
      assert.equal(body.ok, true);
      assert.equal(typeof body.briefing, "object");
      const blob = JSON.stringify(body);
      assert.equal(blob.includes(PASSWORD), false);
      assert.equal(blob.includes(dataDir), false);
      assert.equal(blob.includes(token), false);
    }

    const md = await fetch(base + "/api/briefing?format=md", { headers: auth });
    assert.equal(md.status, 200);
    assert.match(md.headers.get("content-type") || "", /text\/markdown/);
    const text = await md.text();
    assert.equal(text.includes("# 暗星每日簡報與自我健檢"), true);
    assert.equal(text.includes(PASSWORD), false);
    assert.equal(text.includes(dataDir), false);

    const bad = await fetch(base + "/api/briefing?format=xml", { headers: auth });
    assert.equal(bad.status, 400);
    const badBody = await bad.json();
    assert.equal(badBody.code, "INVALID_FORMAT");
  } finally {
    await close(started.server);
  }
});

test("skill scanner discovers daily-briefing", () => {
  const parsed = loadSkillFile(path.join(skillsDir, "daily-briefing", "SKILL.md"));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.skill.name, "daily-briefing");
  const ids = fs.readdirSync(skillsDir).filter((name) => fs.existsSync(path.join(skillsDir, name, "SKILL.md")));
  assert.equal(ids.includes("daily-briefing"), true);
});
