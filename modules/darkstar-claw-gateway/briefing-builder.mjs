// Daily briefing and self health check. Never includes secrets or absolute paths.
import { redactExperience } from "./memory/experience-store.mjs";
import { getExperienceStats } from "./memory/experience-store.mjs";
import { inspectMailConfig } from "./mail-presets.mjs";
import { summarizeHostHealth, evaluateHostHealth } from "./resource-guard.mjs";

const ABS_PATH = /(?:\/(?:home|Users|tmp|var|private|workspace)\/[^\s"'\\]+|[A-Za-z]:\\[^\s"']+)/g;
const BEARER = /Bearer\s+\S+/gi;

function safeText(value) {
  let text = String(value ?? "");
  text = String(redactExperience(text));
  text = text.replace(BEARER, "[REDACTED]");
  text = text.replace(ABS_PATH, "[REDACTED_PATH]");
  return text;
}

function safeValue(value) {
  if (typeof value === "string") return safeText(value);
  if (Array.isArray(value)) return value.map(safeValue);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (/pass(word)?|token|secret|api[_-]?key|authorization|dataDir|path/i.test(k) && typeof v === "string" && !/Status$/.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = safeValue(v);
      }
    }
    return out;
  }
  return value;
}

function sessionsOf(sessionStore) {
  const list = sessionStore && typeof sessionStore.list === "function" ? sessionStore.list() : [];
  const recent = list.slice(0, 5).map((item) => ({
    session_id: safeText(item.session_id),
    count: Number(item.count) || 0,
    last_active_at: safeText(item.last_active_at || ""),
  }));
  return { total: list.length, recent };
}

function experiencesOf(experienceStore) {
  let stats = { total: 0, byOutcome: {}, lessonsCount: 0 };
  if (experienceStore && typeof experienceStore.getStats === "function") stats = experienceStore.getStats() || stats;
  else if (typeof experienceStore === "string") stats = getExperienceStats(experienceStore);
  else if (experienceStore && typeof experienceStore === "object" && ("total" in experienceStore || "byOutcome" in experienceStore)) stats = experienceStore;
  const by = stats.byOutcome || {};
  const success = Number(by.COMPLETED || 0);
  const failed = Object.entries(by).reduce((sum, [key, value]) => key === "COMPLETED" ? sum : sum + (Number(value) || 0), 0);
  return {
    total: Number(stats.total) || 0,
    success,
    failed,
    lessonsCount: Number(stats.lessonsCount) || 0,
    byOutcome: safeValue(by),
  };
}

function jobsOf(cronStore) {
  const jobs = cronStore && typeof cronStore.listJobs === "function" ? cronStore.listJobs() : Array.isArray(cronStore) ? cronStore : [];
  const items = jobs.map((job) => ({
    id: safeText(job.id || ""),
    name: safeText(job.name || ""),
    intervalMinutes: Number(job.intervalMinutes) || 0,
    enabled: job.enabled === true,
    lastStatus: safeText(job.lastOutcome || job.lastStatus || ""),
  }));
  return {
    total: items.length,
    enabled: items.filter((job) => job.enabled).length,
    disabled: items.filter((job) => !job.enabled).length,
    items,
  };
}

function draftsOf(drafts) {
  const list = Array.isArray(drafts) ? drafts : [];
  return {
    count: list.length,
    items: list.slice(0, 20).map((draft) => ({
      id: safeText(draft.id || ""),
      subject: safeText(draft.subject || ""),
    })),
  };
}

function mailOf(env, capabilities) {
  const inspected = inspectMailConfig(env || {});
  const caps = capabilities && typeof capabilities === "object" ? capabilities : {};
  const channels = {};
  for (const [key, value] of Object.entries(caps)) {
    if (typeof value === "boolean" || typeof value === "number") channels[key] = value;
  }
  return {
    provider: safeText(inspected.provider),
    ready: inspected.ready === true,
    missingFields: Array.isArray(inspected.missingFields) ? inspected.missingFields.map(safeText) : [],
    smtp: {
      host: safeText(inspected.smtp?.host || ""),
      port: Number(inspected.smtp?.port) || 0,
      passStatus: safeText(inspected.smtp?.passStatus || "missing"),
    },
    imap: {
      host: safeText(inspected.imap?.host || ""),
      port: Number(inspected.imap?.port) || 0,
      passStatus: safeText(inspected.imap?.passStatus || "missing"),
    },
    capabilities: channels,
  };
}

export function buildDailyBriefing({ sessionStore, experienceStore, cronStore, drafts, capabilities, env, now, hostHealth } = {}) {
  const generatedAt = now instanceof Date ? now.toISOString() : (typeof now === "string" && now ? now : new Date().toISOString());
  return safeValue({
    generatedAt: safeText(generatedAt),
    sessions: sessionsOf(sessionStore),
    experiences: experiencesOf(experienceStore),
    jobs: jobsOf(cronStore),
    drafts: draftsOf(drafts),
    mail: mailOf(env, capabilities),
    host_health: summarizeHostHealth(hostHealth ?? evaluateHostHealth()),
  });
}

export function formatBriefingMarkdown(briefing = {}) {
  const sessions = briefing.sessions || { total: 0, recent: [] };
  const experiences = briefing.experiences || { total: 0, success: 0, failed: 0, lessonsCount: 0 };
  const jobs = briefing.jobs || { total: 0, enabled: 0, disabled: 0, items: [] };
  const drafts = briefing.drafts || { count: 0, items: [] };
  const mail = briefing.mail || {};
  const lines = [];
  lines.push("# 暗星每日簡報與自我健檢");
  lines.push("");
  lines.push("產生時間：" + safeText(briefing.generatedAt || ""));
  lines.push("");
  lines.push("## 工作階段");
  lines.push("");
  lines.push("- 總數：" + (Number(sessions.total) || 0));
  for (const item of sessions.recent || []) {
    lines.push("- " + safeText(item.session_id) + "｜" + (Number(item.count) || 0) + " 則｜" + safeText(item.last_active_at || "尚無時間"));
  }
  if (!(sessions.recent || []).length) lines.push("- 目前沒有工作階段。");
  lines.push("");
  lines.push("## 成長與經驗");
  lines.push("");
  lines.push("- 累計經驗：" + (Number(experiences.total) || 0));
  lines.push("- 完成：" + (Number(experiences.success) || 0));
  lines.push("- 其他結果：" + (Number(experiences.failed) || 0));
  lines.push("- 教訓筆數：" + (Number(experiences.lessonsCount) || 0));
  lines.push("");
  lines.push("## 排程任務");
  lines.push("");
  lines.push("- 總數：" + (Number(jobs.total) || 0) + "｜啟用：" + (Number(jobs.enabled) || 0) + "｜停用：" + (Number(jobs.disabled) || 0));
  for (const job of jobs.items || []) {
    lines.push("- " + safeText(job.name || job.id) + "｜每 " + (Number(job.intervalMinutes) || 0) + " 分鐘｜" + (job.enabled ? "啟用" : "停用") + (job.lastStatus ? "｜" + safeText(job.lastStatus) : ""));
  }
  if (!(jobs.items || []).length) lines.push("- 目前沒有排程任務。");
  lines.push("");
  lines.push("## 待審草稿");
  lines.push("");
  lines.push("- 草稿數：" + (Number(drafts.count) || 0));
  for (const draft of drafts.items || []) {
    lines.push("- " + safeText(draft.id) + (draft.subject ? "｜" + safeText(draft.subject) : ""));
  }
  lines.push("");
  lines.push("## 郵件與通道就緒度");
  lines.push("");
  lines.push("- 郵件服務商：" + safeText(mail.provider || "custom"));
  lines.push("- 郵件就緒：" + (mail.ready ? "是" : "否"));
  lines.push("- SMTP：" + safeText(mail.smtp?.host || "未設定") + ":" + (Number(mail.smtp?.port) || 0) + "｜密碼 " + safeText(mail.smtp?.passStatus || "missing"));
  lines.push("- IMAP：" + safeText(mail.imap?.host || "未設定") + ":" + (Number(mail.imap?.port) || 0) + "｜密碼 " + safeText(mail.imap?.passStatus || "missing"));
  if ((mail.missingFields || []).length) lines.push("- 缺少欄位：" + mail.missingFields.map(safeText).join("、"));
  const caps = mail.capabilities || {};
  for (const key of Object.keys(caps).sort()) {
    lines.push("- " + safeText(key) + "：" + String(caps[key]));
  }
  lines.push("");
  const host = briefing.host_health || {};
  lines.push("## 主機資源保護");
  lines.push("");
  lines.push("- 動作：" + safeText(host.action || "ALLOW"));
  lines.push("- 可執行：" + (host.safe_to_run ? "是" : "否"));
  lines.push("- 建議執行緒：" + (Number(host.recommended_threads) || 0));
  lines.push("- 原因：" + ((host.reasons || []).length ? host.reasons.map(safeText).join("、") : "無"));
  lines.push("- 可用記憶體：" + String(host.metrics?.free_mem_pct ?? "未知") + "%");
  lines.push("- 負載比：" + String(host.metrics?.load_ratio ?? "未知"));
  lines.push("- 交換空間：" + (host.metrics?.swap_used_mb == null ? "未提供" : String(host.metrics.swap_used_mb) + " MB"));
  lines.push("");
  lines.push("對外寄信或推送前，必須先取得開創者核准。");
  return safeText(lines.join("\n")) + "\n";
}
