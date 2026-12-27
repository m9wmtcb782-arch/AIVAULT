// 免費即時觸發 darkstar-cloud-runner（GitHub workflow_dispatch）。
// 失敗或未設定時只安全記錄，不影響 webhook / intake 的 200 回應；30 分鐘排程仍會處理。
// 尚未部署：NOT VERIFIED。paid_fallback: false。

export const PAID_FALLBACK = false;
export const RUNNER_DISPATCH_URL =
  "https://api.github.com/repos/m9wmtcb782-arch/darkstar-cloud-runner/actions/workflows/darkstar-intake-mailer.yml/dispatches";
export const RUNNER_DISPATCH_TIMEOUT_MS = 3000;
export const RUNNER_DISPATCH_BODY = Object.freeze({ ref: "main", inputs: Object.freeze({ live_send: "true", founder_authorized: "true" }) });

function safeLog(logger, message) {
  try {
    (typeof logger === "function" ? logger : console.warn)(message);
  } catch {
    // ignore
  }
}

export function shouldDispatchRunner(record) {
  const r = record && typeof record === "object" ? record : {};
  return r.emailReplyStatus === "pending_darkstar" && r.replyPreference === "email";
}

export async function dispatchDarkstarRunner({ env, fetchImpl, timeoutMs = RUNNER_DISPATCH_TIMEOUT_MS, logger } = {}) {
  const token = env && typeof env.DARKSTAR_RUNNER_DISPATCH_TOKEN === "string" ? env.DARKSTAR_RUNNER_DISPATCH_TOKEN.trim() : "";
  if (!token) {
    safeLog(logger, "[line-webhook-relay] runner dispatch skipped: DARKSTAR_RUNNER_DISPATCH_TOKEN not set");
    return { ok: false, code: "DISPATCH_TOKEN_NOT_CONFIGURED", paid_fallback: false };
  }
  const f = typeof fetchImpl === "function" ? fetchImpl : globalThis.fetch;
  if (typeof f !== "function") return { ok: false, code: "FETCH_UNAVAILABLE", paid_fallback: false };
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  let timer = null;
  try {
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => {
        if (controller) controller.abort();
        resolve({ timeout: true });
      }, timeoutMs);
    });
    const res = await Promise.race([
      f(RUNNER_DISPATCH_URL, {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "Content-Type": "application/json",
          "User-Agent": "aivault-line-webhook-relay",
        },
        body: JSON.stringify(RUNNER_DISPATCH_BODY),
        signal: controller ? controller.signal : undefined,
      }),
      timeout,
    ]);
    if (res && res.timeout) {
      safeLog(logger, "[line-webhook-relay] runner dispatch timed out");
      return { ok: false, code: "DISPATCH_TIMEOUT", paid_fallback: false };
    }
    const status = res && typeof res.status === "number" ? res.status : 0;
    if (status >= 200 && status < 300) return { ok: true, status, paid_fallback: false };
    safeLog(logger, "[line-webhook-relay] runner dispatch failed: HTTP " + status);
    return { ok: false, code: "DISPATCH_FAILED", status, paid_fallback: false };
  } catch {
    safeLog(logger, "[line-webhook-relay] runner dispatch error");
    return { ok: false, code: "DISPATCH_ERROR", paid_fallback: false };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
