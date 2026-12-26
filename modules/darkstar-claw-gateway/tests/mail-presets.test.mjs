import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveMailConfig, inspectMailConfig, MAIL_PRESETS } from "../mail-presets.mjs";
import { runCheckMailConfig } from "../scripts/check-mail-config.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const cli = path.join(root, "modules/darkstar-claw-gateway/scripts/check-mail-config.mjs");
const SECRET = "preset-test-secret-NEVER-PRINT-42";

const originalFetch = globalThis.fetch;
let externalCalls = 0;
globalThis.fetch = async (...args) => {
  externalCalls += 1;
  throw new Error("external fetch blocked: " + String(args[0]));
};

test.after(() => {
  globalThis.fetch = originalFetch;
  assert.equal(externalCalls, 0);
});

test("gmail preset by domain and explicit provider", () => {
  for (const env of [
    { DARKSTAR_SMTP_USER: "founder@gmail.com", DARKSTAR_SMTP_PASS: SECRET },
    { DARKSTAR_SMTP_USER: "founder@googlemail.com", DARKSTAR_SMTP_PASS: SECRET },
    { DARKSTAR_MAIL_PROVIDER: "GMAIL", DARKSTAR_SMTP_USER: "founder@example.com", DARKSTAR_SMTP_PASS: SECRET },
  ]) {
    const cfg = resolveMailConfig(env);
    assert.equal(cfg.provider, "gmail");
    assert.equal(cfg.smtp.host, "smtp.gmail.com");
    assert.equal(cfg.smtp.port, 465);
    assert.equal(cfg.smtp.secure, true);
    assert.equal(cfg.smtp.starttls, false);
    assert.equal(cfg.imap.host, "imap.gmail.com");
    assert.equal(cfg.imap.port, 993);
    assert.equal(cfg.imap.secure, true);
    assert.equal(cfg.imap.user, env.DARKSTAR_SMTP_USER);
    assert.equal(cfg.imap.pass, SECRET);
  }
  assert.equal(MAIL_PRESETS.gmail.smtp.host, "smtp.gmail.com");
});

test("outlook preset by domain and explicit provider", () => {
  for (const env of [
    { DARKSTAR_SMTP_USER: "founder@outlook.com", DARKSTAR_SMTP_PASS: SECRET },
    { DARKSTAR_SMTP_USER: "founder@hotmail.com", DARKSTAR_SMTP_PASS: SECRET },
    { DARKSTAR_SMTP_FROM: "founder@live.com", DARKSTAR_SMTP_PASS: SECRET },
    { DARKSTAR_MAIL_PROVIDER: "Outlook", DARKSTAR_SMTP_USER: "founder@example.com", DARKSTAR_SMTP_PASS: SECRET },
  ]) {
    const cfg = resolveMailConfig(env);
    assert.equal(cfg.provider, "outlook");
    assert.equal(cfg.smtp.host, "smtp-mail.outlook.com");
    assert.equal(cfg.smtp.port, 587);
    assert.equal(cfg.smtp.secure, false);
    assert.equal(cfg.smtp.starttls, true);
    assert.equal(cfg.imap.host, "outlook.office365.com");
    assert.equal(cfg.imap.port, 993);
    assert.equal(cfg.imap.secure, true);
  }
});

test("custom provider and explicit overrides win", () => {
  const custom = resolveMailConfig({
    DARKSTAR_SMTP_USER: "founder@example.com",
    DARKSTAR_SMTP_PASS: SECRET,
  });
  assert.equal(custom.provider, "custom");
  assert.equal(custom.smtp.host, "");
  assert.equal(custom.smtp.port, 465);

  const overridden = resolveMailConfig({
    DARKSTAR_MAIL_PROVIDER: "gmail",
    DARKSTAR_SMTP_USER: "founder@gmail.com",
    DARKSTAR_SMTP_PASS: SECRET,
    DARKSTAR_SMTP_HOST: "smtp.example.test",
    DARKSTAR_SMTP_PORT: "2525",
    DARKSTAR_SMTP_SECURE: "false",
    DARKSTAR_IMAP_HOST: "imap.example.test",
    DARKSTAR_IMAP_PORT: "1143",
    DARKSTAR_IMAP_SECURE: "false",
    DARKSTAR_IMAP_USER: "imap-user",
    DARKSTAR_IMAP_PASS: "imap-secret",
  });
  assert.equal(overridden.smtp.host, "smtp.example.test");
  assert.equal(overridden.smtp.port, 2525);
  assert.equal(overridden.smtp.secure, false);
  assert.equal(overridden.imap.host, "imap.example.test");
  assert.equal(overridden.imap.port, 1143);
  assert.equal(overridden.imap.secure, false);
  assert.equal(overridden.imap.user, "imap-user");
  assert.equal(overridden.imap.pass, "imap-secret");
});

test("missing password and host are reported without plaintext", () => {
  const report = inspectMailConfig({ DARKSTAR_SMTP_USER: "founder@example.com" });
  assert.equal(report.ready, false);
  assert.equal(report.smtp.passStatus, "missing");
  assert.equal(report.imap.passStatus, "missing");
  assert.ok(report.missingFields.includes("DARKSTAR_SMTP_PASS"));
  assert.ok(report.missingFields.includes("DARKSTAR_SMTP_HOST"));
  assert.ok(report.missingFields.includes("DARKSTAR_IMAP_HOST"));
  assert.equal(JSON.stringify(report).includes(SECRET), false);

  const set = inspectMailConfig({
    DARKSTAR_SMTP_USER: "founder@gmail.com",
    DARKSTAR_SMTP_PASS: SECRET,
  });
  assert.equal(set.ready, true);
  assert.equal(set.smtp.passStatus, "set (len=" + SECRET.length + ")");
  assert.equal(set.imap.passStatus, "set (len=" + SECRET.length + ")");
  assert.equal(JSON.stringify(set).includes(SECRET), false);
});

test("diagnostic CLI text and json never print the password", () => {
  const env = {
    ...process.env,
    DARKSTAR_SMTP_USER: "founder@gmail.com",
    DARKSTAR_SMTP_PASS: SECRET,
  };
  delete env.DARKSTAR_IMAP_PASS;
  const programmatic = runCheckMailConfig(env, { json: true });
  assert.equal(programmatic.exitCode, 0);
  assert.equal(programmatic.stdout.includes(SECRET), false);
  assert.match(programmatic.stdout, /set \(len=/);

  for (const args of [[], ["--json"]]) {
    const ran = spawnSync(process.execPath, [cli, ...args], { env, encoding: "utf8" });
    const blob = String(ran.stdout) + String(ran.stderr);
    assert.equal(ran.status, 0, blob);
    assert.equal(blob.includes(SECRET), false);
    assert.match(blob, /set \(len=/);
  }

  const missingEnv = { ...process.env, DARKSTAR_SMTP_USER: "founder@example.com" };
  delete missingEnv.DARKSTAR_SMTP_PASS;
  delete missingEnv.DARKSTAR_IMAP_PASS;
  const missing = spawnSync(process.execPath, [cli, "--json"], { env: missingEnv, encoding: "utf8" });
  const missingBlob = String(missing.stdout) + String(missing.stderr);
  assert.equal(missing.status, 1);
  assert.equal(missingBlob.includes(SECRET), false);
  assert.match(missingBlob, /missing/);
  const parsed = JSON.parse(missing.stdout);
  assert.equal(parsed.ready, false);
  assert.ok(parsed.missingFields.includes("DARKSTAR_SMTP_PASS"));
});

test("email tool uses resolveMailConfig and keeps loopback overrides", async () => {
  const source = fs.readFileSync(path.join(root, "modules/darkstar-claw-gateway/tools/email-tool.mjs"), "utf8");
  assert.match(source, /resolveMailConfig/);
  const loopback = resolveMailConfig({
    DARKSTAR_SMTP_HOST: "127.0.0.1",
    DARKSTAR_SMTP_PORT: "2525",
    DARKSTAR_SMTP_USER: "darkstar-user",
    DARKSTAR_SMTP_PASS: SECRET,
    DARKSTAR_EMAIL_FROM: "darkstar@example.com",
    DARKSTAR_IMAP_HOST: "127.0.0.1",
    DARKSTAR_IMAP_PORT: "1143",
    DARKSTAR_IMAP_USER: "darkstar",
    DARKSTAR_IMAP_PASS: SECRET,
  });
  assert.equal(loopback.smtp.host, "127.0.0.1");
  assert.equal(loopback.smtp.port, 2525);
  assert.equal(loopback.smtp.secure, false);
  assert.equal(loopback.imap.host, "127.0.0.1");
  assert.equal(loopback.imap.port, 1143);

  const { sendEmail, readInbox } = await import("../tools/email-tool.mjs");
  const sent = await sendEmail(
    { to: "founder@example.com", subject: "s", body: "b" },
    { enableEmail: true, allowEmailTo: ["founder@example.com"], env: { DARKSTAR_SMTP_USER: "founder@example.com" } },
    { approved: true, decisionId: "decision-preset" },
  );
  assert.equal(sent.ok, false);
  assert.equal(sent.code, "SMTP_NOT_CONFIGURED");
  assert.equal(JSON.stringify(sent).includes(SECRET), false);

  const inbox = await readInbox({}, {
    enableEmailRead: true,
    allowEmailFrom: ["founder@example.com"],
    env: { DARKSTAR_SMTP_USER: "founder@example.com" },
  });
  assert.equal(inbox.ok, false);
  assert.equal(inbox.code, "IMAP_NOT_CONFIGURED");
});
