// AIVAULT 電話秘書 — LINE Messaging API 通知格式產生器（僅產生與預覽，絕不發送）
import { CATEGORY_LABELS_ZH, formatDuration, formatTaipeiTimestamp } from "./secretary-core.mjs";
import { scrubSecrets } from "./call-log-store.mjs";

export const LINE_PUSH_STATUS = "NOT VERIFIED";
export const LINE_PUSH_NOTICE = "NOT VERIFIED — 僅格式預覽，未發送外部推播";
export const PAID_FALLBACK = false;

function clean(v, max = 300) {
  const s = scrubSecrets(v == null ? "" : String(v)).trim();
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

function safeUrl(url) {
  const s = typeof url === "string" ? url.trim() : "";
  if (!s) return "";
  if (/^(https:\/\/|\.\/|\/)/i.test(s) && !/[\s"'<>]/.test(s)) return scrubSecrets(s);
  return "";
}

export function urgencyBadgeZh(record = {}) {
  if (record.category === "urgent") return "緊急";
  if (record.category === "cooperation" && (record.majorCooperation || record.needsImmediateCallback)) return "重大合作";
  return CATEGORY_LABELS_ZH[record.category] || record.categoryLabelZh || "工作";
}

function row(label, value) {
  return {
    type: "box",
    layout: "baseline",
    spacing: "sm",
    contents: [
      { type: "text", text: label, color: "#94a3b8", size: "sm", flex: 3 },
      { type: "text", text: value || "未提供", wrap: true, color: "#f8fafc", size: "sm", flex: 7 },
    ],
  };
}

export function buildLineNotifyPayload(callRecord, options = {}) {
  const rec = callRecord && typeof callRecord === "object" ? callRecord : {};
  const opts = options && typeof options === "object" ? options : {};
  const fields = rec.fields && typeof rec.fields === "object" ? rec.fields : {};
  const isDemo = rec.isDemo === true;
  const badge = urgencyBadgeZh(rec);
  const caller = clean(rec.callerName || fields.callerName, 80) || "未提供";
  const contact = clean(rec.contactInfo || fields.contactInfo, 120) || "未提供";
  const taipei = rec.taipeiTime && /^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/.test(rec.taipeiTime) ? rec.taipeiTime : formatTaipeiTimestamp(rec.createdAt);
  const duration = formatDuration(rec.durationSec);
  const purpose = clean(fields.purpose || rec.purpose, 300) || "未提供";
  const details = clean(fields.details || rec.details, 500);
  const deadline = clean(fields.deadline || rec.deadline, 80);
  const prep = clean(fields.prepNeeded || rec.prepNeeded, 200);
  const assessment = clean(rec.darkstarAssessment, 500) || "暗星尚未產生判斷。";
  const managementUrl = safeUrl(opts.managementUrl);
  const to = clean(opts.userIdPlaceholder || "LINE_USER_ID_PLACEHOLDER", 80);
  const callback = rec.needsImmediateCallback === true;
  const demoPrefix = isDemo ? "【示範資料】" : "";
  const title = demoPrefix + "📞 AIVAULT 電話秘書：新留言";

  const bodyContents = [
    row("來電者", caller),
    row("聯絡方式", contact),
    row("來電時間", taipei + "（台北時間）"),
    row("通話時長", duration),
    row("需求摘要", purpose),
  ];
  if (details && details !== "未提供") bodyContents.push(row("細節", details));
  if (deadline && deadline !== "未提供") bodyContents.push(row("期限", deadline));
  if (prep && prep !== "未提供") bodyContents.push(row("需先準備", prep));
  bodyContents.push(row("暗星判斷", assessment));
  if (callback) bodyContents.push({ type: "text", text: "⚠️ 需要立即通知本人回電", color: "#fca5a5", size: "sm", weight: "bold", wrap: true });

  const headerContents = [
    { type: "text", text: title, weight: "bold", size: "md", color: "#ffffff", wrap: true },
    { type: "text", text: "類別：" + badge + (isDemo ? "｜示範資料" : ""), size: "sm", color: badge === "緊急" ? "#fca5a5" : "#fde68a" },
  ];

  const bubble = {
    type: "bubble",
    header: { type: "box", layout: "vertical", backgroundColor: "#0f172a", contents: headerContents },
    body: { type: "box", layout: "vertical", spacing: "sm", backgroundColor: "#1e293b", contents: bodyContents },
  };
  if (managementUrl) {
    bubble.footer = {
      type: "box",
      layout: "vertical",
      contents: [{ type: "button", style: "primary", action: { type: "uri", label: "開啟電話秘書管理中心", uri: managementUrl } }],
    };
  }

  const textLines = [
    title,
    "來電者：" + caller + "（" + contact + "）",
    "來電時間：" + taipei + "（台北時間）｜通話時長：" + duration,
    "類別：" + badge + (callback ? "｜需立即回電" : ""),
    "需求摘要：" + purpose,
    "暗星判斷：" + assessment,
  ];
  if (managementUrl) textLines.push("管理中心：" + managementUrl);
  if (isDemo) textLines.push("※ 本則為示範資料，並非真實來電。");
  textLines.push("※ " + LINE_PUSH_NOTICE);

  const altText = clean(demoPrefix + "AIVAULT 電話秘書新留言：" + caller + "｜" + badge, 400);
  const payload = {
    to,
    messages: [
      { type: "flex", altText, contents: bubble },
      { type: "text", text: textLines.join("\n") },
    ],
  };
  // 最後再整體清除一次，確保輸出不含任何疑似密鑰字串
  const scrubbed = JSON.parse(scrubSecrets(JSON.stringify(payload)));
  return {
    ok: true,
    payload: scrubbed,
    line_push_status: LINE_PUSH_STATUS,
    notice: LINE_PUSH_NOTICE,
    sent: false,
    isDemo,
    paid_fallback: false,
  };
}
