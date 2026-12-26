#!/usr/bin/env node
// Offline mail configuration diagnostic. Does not open SMTP or IMAP connections.
import path from "node:path";
import { pathToFileURL } from "node:url";
import { inspectMailConfig } from "../mail-presets.mjs";

function formatText(report) {
  const lines = [
    "provider: " + report.provider,
    "inferredFrom: " + report.inferredFrom,
    "ready: " + report.ready,
    "passwordStatus: " + report.passwordStatus,
    "missingFields: " + (report.missingFields.length ? report.missingFields.join(", ") : "(none)"),
    "warnings: " + (report.warnings.length ? report.warnings.join(" | ") : "(none)"),
    "smtp: host=" + (report.smtp.host || "(missing)") + " port=" + report.smtp.port + " secure=" + report.smtp.secure + " starttls=" + report.smtp.starttls + " user=" + (report.smtp.user || "(missing)") + " from=" + (report.smtp.from || "(missing)") + " pass=" + report.smtp.passStatus,
    "imap: host=" + (report.imap.host || "(missing)") + " port=" + report.imap.port + " secure=" + report.imap.secure + " user=" + (report.imap.user || "(missing)") + " pass=" + report.imap.passStatus,
    "networkCalls: 0",
  ];
  return lines.join("\n") + "\n";
}

export function runCheckMailConfig(env = process.env, options = {}) {
  const report = inspectMailConfig(env);
  const json = options.json === true;
  const stdout = json ? JSON.stringify(report, null, 2) + "\n" : formatText(report);
  return { exitCode: report.ready ? 0 : 1, stdout, stderr: "", report };
}

function isDirectRun() {
  const entry = process.argv[1];
  if (!entry) return false;
  return pathToFileURL(path.resolve(entry)).href === import.meta.url;
}

if (isDirectRun()) {
  const json = process.argv.includes("--json");
  const result = runCheckMailConfig(process.env, { json });
  process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  process.exitCode = result.exitCode;
}
