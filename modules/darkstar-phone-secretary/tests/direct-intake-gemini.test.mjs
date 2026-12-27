// 直接填表送出（不需先開始／結束通話）與免費 Gemini Flash 模型修正的單元測試。零真實網路。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as client from "../cloud-intake-client.mjs";
import * as mailer from "../runner/darkstar-intake-mailer.mjs";
import { createCallLogStore, createMemoryStorage } from "../call-log-store.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const phoneDir = path.resolve(here, "..");
const ui = fs.readFileSync(path.join(phoneDir, "caller-ui.js"), "utf8");
const html = fs.readFileSync(path.join(phoneDir, "caller.html"), "utf8");

test("caller-ui no longer blocks intake submit when no call was started/ended", () => {
  assert.ok(!ui.includes("請先完成一次通話（按「結束通話」），再儲存留存資料。"));
  const handler = ui.slice(ui.indexOf('$("intakeForm").addEventListener("submit"'));
  assert.ok(handler.includes("store.addCall("), "direct submit creates a record via store.addCall");
  assert.ok(handler.includes("lastSavedCallId = created.record.id"));
  assert.ok(handler.includes("syncIntakeToCloud(r.record)"));
  assert.ok(handler.includes("store.updateCallRecord(lastSavedCallId"), "existing call record path still updates");
  assert.ok(!/localStorage\.setItem/.test(ui));
});

test("misleading local-only copy replaced with cloud sync + automatic email reply wording", () => {
  for (const s of ["開始通話並結束後，即可儲存本次留存資料。", "資料只儲存在此裝置的瀏覽器本機。", "留言只儲存在接聽裝置的瀏覽器本機。"]) {
    assert.ok(!html.includes(s), "caller.html still has: " + s);
  }
  assert.ok(html.includes("直接填寫"));
  assert.ok(html.includes("第一基地暗星雲端秘書"));
  assert.ok(!ui.includes("由本人人工確認後才會寄送"));
  assert.ok(ui.includes("暗星將自動以 Email 回覆您的信箱"));
  assert.ok(ui.includes("✅ 已送出至第一基地暗星雲端資料庫，暗星將自動回覆您的信箱。"));
});

test("direct intake without a prior call creates a record and syncs to Base 1 cloud", async () => {
  const store = createCallLogStore({ storage: createMemoryStorage() });
  // 模擬 caller-ui 直接送出分支：沒有 lastSavedCallId，直接以表單內容 addCall
  const created = store.addCall({
    createdAt: new Date().toISOString(),
    callerName: "未提供",
    callerPhone: "",
    callerEmail: "visitor@example.com",
    message: "測試是否可以寄信，要回信",
    needs: "",
    issueToResolve: "",
    replyPreference: "email",
    mode: "text_test",
  });
  assert.equal(created.ok, true);
  assert.ok(created.record.id);
  assert.equal(created.record.emailReplyStatus, "pending_darkstar");
  const seen = [];
  const r = await client.syncIntakeToCloud(created.record, {
    endpoint: client.DEFAULT_BASE1_RELAY_ENDPOINT,
    fetchImpl: async (url, init) => {
      seen.push({ url, body: JSON.parse(init.body) });
      return { status: 200, json: async () => ({ ok: true, stored: true }) };
    },
  });
  assert.equal(r.ok, true);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, client.DEFAULT_BASE1_RELAY_ENDPOINT + "/intake");
  assert.equal(seen[0].body.sourceCallId, created.record.id);
  assert.equal(seen[0].body.callerEmail, "visitor@example.com");
  assert.equal(seen[0].body.emailReplyStatus, "pending_darkstar");
  assert.equal(r.paid_fallback, false);
});

test("Gemini Flash request uses the working free model, not retired gemini-2.5-flash", async () => {
  assert.equal(mailer.GEMINI_FLASH_MODEL, "gemini-3.5-flash-lite");
  assert.match(mailer.GEMINI_FLASH_ENDPOINT, /\/v1beta\/models\/gemini-3\.5-flash-lite:generateContent$/);
  assert.ok(!mailer.GEMINI_FLASH_ENDPOINT.includes("gemini-2.5-flash"));
  const urls = [];
  const r = await mailer.buildDarkstarDirectReplyEmail(
    { callerEmail: "visitor@example.com", message: "測試是否可以寄信，要回信", replyPreference: "email" },
    {
      env: { GEMINI_API_KEY: "unit-test-key-not-real" },
      fetchImpl: async (url) => {
        urls.push(String(url));
        return { status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: "收到您的留言，暗星已直接回覆。" }] } }] }) };
      },
    },
  );
  assert.equal(r.replySource, "gemini_flash_free");
  assert.equal(urls.length, 1);
  assert.match(urls[0], /models\/gemini-3\.5-flash-lite:generateContent$/);
  assert.ok(!urls[0].includes("unit-test-key-not-real"));
  assert.equal(r.paid_fallback, false);
});

test("Gemini 404 on primary free model falls back to next free Flash model", async () => {
  const urls = [];
  const r = await mailer.buildDarkstarDirectReplyEmail(
    { callerEmail: "visitor@example.com", message: "測試", replyPreference: "email" },
    {
      env: { GEMINI_API_KEY: "unit-test-key-not-real" },
      fetchImpl: async (url) => {
        urls.push(String(url));
        if (String(url).includes("gemini-3.5-flash-lite")) return { status: 404, json: async () => ({}) };
        return { status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: "收到，暗星已直接回覆。" }] } }] }) };
      },
    },
  );
  assert.equal(r.replySource, "gemini_flash_free");
  assert.equal(urls.length, 2);
  assert.match(urls[1], /models\/gemini-3\.1-flash-lite:generateContent$/);
});
