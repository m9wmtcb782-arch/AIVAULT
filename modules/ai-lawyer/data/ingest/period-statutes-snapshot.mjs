#!/usr/bin/env node
/**
 * AIVAULT AI LAWYER — Bot 02（Wave 11）
 * 時效／程序期間 12 條核心條文（Wave 13 加入抗告期間：民事訴訟法第 487 條、刑事訴訟法第 406 條） SSOT 擷取與驗證（只讀本機 ChLaw.json，不連網、不寫資料庫）。
 *
 * - article_content：ChLaw.json 原文，僅將 CRLF 正規化為 LF（canonicalJson 內容規則與 canonicalizeContent 相同）。
 * - content_sha256 = contentSha256(canonicalizeContent(article_content))，與 ingest 標準化流程相同。
 * - snapshot_sha256 = sha256(canonicalJson(snapshot 去掉 snapshot_sha256))，與推理稽核快照的標準 JSON 規則相同。
 */

import fs from "node:fs";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { canonicalizeContent, contentSha256 } from "../core/versioning-core.mjs";
import { parseMojLaw, pcodeFromUrl } from "../ingest/moj-statute-parser.mjs";
import { canonicalJson } from "../case-memory/case-memory-store.mjs";
import { loadChLawFile } from "../ingestion/batch-ingest-plan-generator.mjs";

export const PERIOD_ARTICLE_TARGETS = Object.freeze([
  { law_name: "民法", article_key: "125" },
  { law_name: "民法", article_key: "126" },
  { law_name: "民法", article_key: "127" },
  { law_name: "民法", article_key: "197" },
  { law_name: "民事訴訟法", article_key: "440" },
  { law_name: "民事訴訟法", article_key: "516" },
  { law_name: "刑事訴訟法", article_key: "237" },
  { law_name: "刑事訴訟法", article_key: "349" },
  { law_name: "訴願法", article_key: "14" },
  { law_name: "行政訴訟法", article_key: "106" },
  { law_name: "民事訴訟法", article_key: "487" },
  { law_name: "刑事訴訟法", article_key: "406" },
]);

const sha = (s) => createHash("sha256").update(s, "utf8").digest("hex");

export function computeSnapshotSha256OfSnapshot(snapshot) {
  const { snapshot_sha256, ...rest } = snapshot;
  return sha(canonicalJson(rest));
}

export function extractPeriodStatutesSnapshot(json, { source_file_sha256 = null } = {}) {
  const articles = [];
  for (const t of PERIOD_ARTICLE_TARGETS) {
    const law = (json.Laws ?? []).find((l) => l.LawName === t.law_name);
    if (!law) throw new Error("LAW_NOT_FOUND: " + t.law_name);
    const raw = (law.LawArticles ?? []).find((a) => a.ArticleType === "A" && String(a.ArticleNo ?? "").replace(/\s+/g, "") === "第" + t.article_key + "條");
    if (!raw) throw new Error("ARTICLE_NOT_FOUND: " + t.law_name + " " + t.article_key);
    const parsed = parseMojLaw(law).entries.find((e) => e.article_key === t.article_key && (!e.entry_type || e.entry_type === "article"));
    const content = canonicalizeContent(raw.ArticleContent);
    const hash = contentSha256(content);
    if (parsed && parsed.content_sha256 !== hash) throw new Error("PARSER_HASH_MISMATCH: " + t.article_key);
    articles.push({
      pcode: pcodeFromUrl(law.LawURL),
      LawName: law.LawName,
      LawModifiedDate: law.LawModifiedDate ?? null,
      LawURL: law.LawURL,
      source_url: law.LawURL,
      article_no: t.article_key,
      verification_status: "NOT VERIFIED",
      article_no_raw: raw.ArticleNo,
      article_key: t.article_key,
      article_content: content,
      content_sha256: hash,
      source_line_ending: /\r\n/.test(raw.ArticleContent) ? "CRLF" : "LF",
    });
  }
  const snapshot = {
    snapshot_version: "verified-period-statutes-snapshot-v1",
    source: {
      dataset: "全國法規資料庫 OpenAPI ChLaw.json",
      UpdateDate: json.UpdateDate ?? null,
      license: "政府資料開放授權條款-第1版（OGDL 1.0）",
      source_file_sha256,
      extraction: "verbatim；article_content 僅將 CRLF 正規化為 LF",
    },
    hash_rules: {
      content_sha256: "sha256(canonicalizeContent(article_content))",
      snapshot_sha256: "sha256(canonicalJson(snapshot without snapshot_sha256))",
    },
    verification_status: "NOT VERIFIED",
    verification_note: "文字逐字取自全國法規資料庫開放資料；尚未與總統府公報逐字核對",
    articles,
  };
  snapshot.snapshot_sha256 = computeSnapshotSha256OfSnapshot(snapshot);
  return snapshot;
}

export function verifyPeriodStatutesSnapshot(snapshot, json = null) {
  const errors = [];
  if (!snapshot || !Array.isArray(snapshot.articles)) return { valid: false, errors: ["SNAPSHOT_INVALID"] };
  if (snapshot.articles.length !== PERIOD_ARTICLE_TARGETS.length) errors.push("ARTICLE_COUNT_MISMATCH");
  snapshot.articles.forEach((a, i) => {
    const t = PERIOD_ARTICLE_TARGETS[i];
    if (!t || a.LawName !== t.law_name || a.article_key !== t.article_key) errors.push("TARGET_MISMATCH:" + i);
    if (typeof a.article_content !== "string" || !a.article_content.trim()) errors.push("EMPTY_CONTENT:" + a.article_key);
    if (contentSha256(canonicalizeContent(a.article_content ?? "")) !== a.content_sha256) errors.push("CONTENT_SHA256_MISMATCH:" + a.article_key);
    if (json) {
      const law = (json.Laws ?? []).find((l) => l.LawName === a.LawName);
      const raw = law && (law.LawArticles ?? []).find((x) => x.ArticleType === "A" && String(x.ArticleNo ?? "").replace(/\s+/g, "") === "第" + a.article_key + "條");
      if (!raw) errors.push("SOURCE_ARTICLE_NOT_FOUND:" + a.article_key);
      else {
        if (canonicalizeContent(raw.ArticleContent) !== a.article_content) errors.push("SOURCE_TEXT_MISMATCH:" + a.article_key);
        if (pcodeFromUrl(law.LawURL) !== a.pcode) errors.push("PCODE_MISMATCH:" + a.article_key);
        if ((law.LawModifiedDate ?? null) !== a.LawModifiedDate) errors.push("MODIFIED_DATE_MISMATCH:" + a.article_key);
      }
    }
  });
  const computed = computeSnapshotSha256OfSnapshot(snapshot);
  if (computed !== snapshot.snapshot_sha256) errors.push("SNAPSHOT_SHA256_MISMATCH");
  return { valid: errors.length === 0, errors, computed_snapshot_sha256: computed, source_cross_checked: Boolean(json) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv[2] ?? process.env.MOJ_CHLAW_JSON ?? "/workspace/bot02-ai-lawyer/law/ChLaw.json";
  const out = process.argv[3];
  const { json, sha256 } = loadChLawFile(file);
  const snap = extractPeriodStatutesSnapshot(json, { source_file_sha256: sha256 });
  const text = JSON.stringify(snap, null, 2) + "\n";
  if (out) fs.writeFileSync(out, text); else process.stdout.write(text);
}
