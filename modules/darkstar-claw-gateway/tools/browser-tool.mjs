// Opt-in browser snapshot. Disabled by default. Never fabricates a screenshot.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { checkPublicUrl, htmlToText } from "./readonly-network-tools.mjs";

const CANDIDATES = ["chromium", "chromium-browser", "google-chrome", "google-chrome-stable"];

export function findBrowserBinary(lookup) {
  if (typeof lookup === "function") return lookup();
  for (const name of CANDIDATES) {
    const found = spawnSync("sh", ["-c", "command -v " + name], { encoding: "utf8" });
    const bin = String(found.stdout ?? "").trim();
    if (found.status === 0 && bin) return bin;
  }
  return null;
}

function defaultRunner(bin, args) {
  const out = spawnSync(bin, args, { encoding: "utf8", timeout: 20000, maxBuffer: 4 * 1024 * 1024 });
  return { status: out.status, stdout: out.stdout ?? "", stderr: out.stderr ?? "" };
}

export async function browserSnapshot(args = {}, options = {}) {
  if (options.enableBrowser !== true) return { ok: false, code: "TOOL_DISABLED", tool: "browser_snapshot" };
  const guard = await checkPublicUrl(args.url, { allowLoopbackForTest: options.allowLoopbackForTest === true, lookup: options.lookup });
  if (!guard.ok) return { ok: false, code: guard.code, tool: "browser_snapshot" };
  const runner = typeof options.runner === "function" ? options.runner : null;
  const bin = runner ? (options.browserBinary ?? "mock-browser") : findBrowserBinary(options.lookupBinary);
  if (!bin) return { ok: false, code: "BROWSER_UNAVAILABLE", tool: "browser_snapshot" };
  const dataDir = options.dataDir;
  if (!dataDir) return { ok: false, code: "DATA_DIR_REQUIRED", tool: "browser_snapshot" };
  const shots = path.join(dataDir, "screenshots");
  fs.mkdirSync(shots, { recursive: true });
  const id = "shot-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  const screenshotPath = path.join(shots, id + ".png");
  const url = guard.url.toString();
  const run = runner ?? defaultRunner;
  const dom = await run(bin, ["--headless", "--disable-gpu", "--dump-dom", url]);
  const shot = await run(bin, ["--headless", "--disable-gpu", "--screenshot=" + screenshotPath, url]);
  if (!dom || dom.status !== 0) return { ok: false, code: "BROWSER_FAILED", tool: "browser_snapshot" };
  const extracted = htmlToText(dom.stdout ?? "");
  const wrote = fs.existsSync(screenshotPath);
  if (shot && shot.status !== 0 && !wrote) return { ok: false, code: "BROWSER_FAILED", tool: "browser_snapshot" };
  return {
    ok: true,
    code: "OK",
    tool: "browser_snapshot",
    risk: "low",
    url,
    text: extracted.text,
    truncated: extracted.truncated,
    screenshot: wrote ? path.join("screenshots", id + ".png") : null,
  };
}
