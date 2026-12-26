/**
 * AIVAULT AI LAWYER — Bot 02（Wave 5）
 * 跨版本增量同步規劃器與修正稽核報告
 *
 * - 輸入兩個快照：baselineSnapshot、incomingSnapshot。
 *   支援真實 MOJ ChLaw.json（或其子集），以及明確標記 is_test_fixture: true 的合成修正快照。
 * - 產出：NEW_STATUTE、AMENDED_STATUTE（逐條差異統計）、SKIPPED_DUPLICATE、HALTED_VERSION_CONFLICT（隔離，不覆寫）、
 *   REMOVED_FROM_SOURCE（只列出，不刪除）。
 * - 只做規劃與報告，不連網、不寫任何資料庫。
 */
import { parseMojLaw, pcodeFromUrl } from "./moj-statute-parser.mjs";
import { contentSha256 } from "../core/versioning-core.mjs";
import { diffStatuteVersions } from "../query/statute-search.mjs";

export const SYNC_ACTIONS = Object.freeze(["NEW_STATUTE", "AMENDED_STATUTE", "SKIPPED_DUPLICATE", "HALTED_VERSION_CONFLICT", "REMOVED_FROM_SOURCE"]);

export class SyncPlannerError extends Error {
  constructor(code, message) {
    super(message ?? code);
    this.code = code;
  }
}

/**
 * 將快照正規化為法規版本清單。
 * 快照格式：
 *  - MOJ：{ Laws: [...] }（可另附 snapshot_label、is_test_fixture）
 *  - 標準化：{ snapshot_label?, is_test_fixture?, statutes: [{ statute_code, title, version_label, effective_from?, effective_to?, articles: [{article_key, content}], content_sha256? }] }
 */
export function normalizeSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== "object") throw new SyncPlannerError("SNAPSHOT_REQUIRED");
  const meta = {
    snapshot_label: snapshot.snapshot_label ?? snapshot.UpdateDate ?? null,
    is_test_fixture: snapshot.is_test_fixture === true,
    fixture_note: snapshot.is_test_fixture === true ? (snapshot.fixture_note ?? "合成測試資料（test fixture）") : null,
  };
  const out = [];
  if (Array.isArray(snapshot.Laws)) {
    for (const law of snapshot.Laws) {
      const parsed = parseMojLaw(law);
      out.push({
        statute_code: parsed.statute.statute_code,
        title: parsed.statute.title,
        version_label: parsed.version.version_label,
        content_sha256: parsed.version.content_sha256,
        effective_from: law.__test_effective_from ?? null,
        effective_to: law.__test_effective_to ?? null,
        latest_amended_date: parsed.statute.latest_amended_date,
        articles: parsed.entries.filter((e) => e.entry_type === "article").map((e) => ({ article_key: e.article_key, article_no_raw: e.article_no_raw, content: e.content, content_sha256: e.content_sha256 })),
      });
    }
  } else if (Array.isArray(snapshot.statutes)) {
    for (const s of snapshot.statutes) {
      if (!s.statute_code) throw new SyncPlannerError("STATUTE_CODE_REQUIRED");
      const articles = (s.articles ?? []).map((a) => ({ ...a, content_sha256: a.content_sha256 ?? contentSha256(a.content ?? "") }));
      const sha = s.content_sha256 ?? contentSha256(articles.map((a) => (a.article_no_raw ? a.article_no_raw + "\n" : "") + (a.content ?? "")).join("\n"));
      out.push({
        statute_code: s.statute_code,
        title: s.title ?? s.statute_code,
        version_label: s.version_label ?? "未標示版本",
        content_sha256: sha,
        effective_from: s.effective_from ?? null,
        effective_to: s.effective_to ?? null,
        latest_amended_date: s.latest_amended_date ?? null,
        articles,
        synthetic: s.synthetic === true || meta.is_test_fixture,
      });
    }
  } else {
    throw new SyncPlannerError("UNSUPPORTED_SNAPSHOT_FORMAT");
  }
  return { ...meta, statutes: out };
}

function summarizeDiff(oldV, newV) {
  const d = diffStatuteVersions({ articles: oldV.articles }, { articles: newV.articles }, { include_unchanged: false });
  return {
    counts: d.counts ?? d.summary ?? null,
    changed_articles: (d.segments ?? []).map((s) => ({ article_key: s.article_key, status: s.status, old_sha256: s.old_sha256, new_sha256: s.new_sha256 })),
  };
}

/** 規劃增量同步（不修改輸入） */
export function planIncrementalSync(baselineSnapshot, incomingSnapshot) {
  const base = normalizeSnapshot(baselineSnapshot);
  const incoming = normalizeSnapshot(incomingSnapshot);
  const baseByCode = new Map();
  for (const s of base.statutes) {
    if (!baseByCode.has(s.statute_code)) baseByCode.set(s.statute_code, []);
    baseByCode.get(s.statute_code).push(s);
  }
  const items = [];
  const seen = new Set();
  for (const inc of incoming.statutes) {
    seen.add(inc.statute_code);
    const existing = baseByCode.get(inc.statute_code) ?? [];
    const common = {
      statute_code: inc.statute_code,
      title: inc.title,
      incoming_version_label: inc.version_label,
      incoming_content_sha256: inc.content_sha256,
      incoming_effective_from: inc.effective_from,
    };
    if (!existing.length) {
      items.push({ ...common, action: "NEW_STATUTE", ingestion_status: "PENDING" });
      continue;
    }
    const sameVersion = existing.find((e) => e.version_label === inc.version_label);
    if (sameVersion) {
      if (sameVersion.content_sha256 === inc.content_sha256) {
        items.push({ ...common, action: "SKIPPED_DUPLICATE", ingestion_status: "SKIPPED_DUPLICATE", baseline_content_sha256: sameVersion.content_sha256 });
      } else {
        items.push({
          ...common,
          action: "HALTED_VERSION_CONFLICT",
          ingestion_status: "HALTED_VERSION_CONFLICT",
          record_status: "QUARANTINED",
          baseline_content_sha256: sameVersion.content_sha256,
          overwrite: false,
          note: "同一版本但內容雜湊不同：隔離新內容，既有紀錄不修改，需人工審查",
        });
      }
      continue;
    }
    const latest = existing[existing.length - 1];
    if (latest.content_sha256 === inc.content_sha256) {
      items.push({ ...common, action: "SKIPPED_DUPLICATE", ingestion_status: "SKIPPED_DUPLICATE", baseline_version_label: latest.version_label, note: "版本標示不同但內容完全相同" });
      continue;
    }
    items.push({
      ...common,
      action: "AMENDED_STATUTE",
      ingestion_status: "PENDING",
      baseline_version_label: latest.version_label,
      baseline_content_sha256: latest.content_sha256,
      baseline_effective_from: latest.effective_from,
      diff: summarizeDiff(latest, inc),
      close_previous_interval_at: inc.effective_from ?? null,
      close_previous_interval_note: inc.effective_from ? "舊版 effective_to 設為新版 effective_from（半開區間）" : "新版 effective_from 未知：不自動關閉舊版區間，需人工確認",
    });
  }
  for (const [code, list] of baseByCode) {
    if (!seen.has(code)) items.push({ statute_code: code, title: list[list.length - 1].title, action: "REMOVED_FROM_SOURCE", ingestion_status: "PENDING", note: "新快照未出現；不刪除既有版本，需人工確認是否廢止" });
  }
  const count = (a) => items.filter((i) => i.action === a).length;
  return {
    report_type: "AI_LAWYER_INCREMENTAL_SYNC_PLAN",
    baseline: { snapshot_label: base.snapshot_label, is_test_fixture: base.is_test_fixture, statute_count: base.statutes.length },
    incoming: { snapshot_label: incoming.snapshot_label, is_test_fixture: incoming.is_test_fixture, fixture_note: incoming.fixture_note, statute_count: incoming.statutes.length },
    summary: {
      new_statutes: count("NEW_STATUTE"),
      amended_statutes: count("AMENDED_STATUTE"),
      skipped_duplicate: count("SKIPPED_DUPLICATE"),
      halted_version_conflict: count("HALTED_VERSION_CONFLICT"),
      removed_from_source: count("REMOVED_FROM_SOURCE"),
      total_items: items.length,
    },
    new_statutes: items.filter((i) => i.action === "NEW_STATUTE"),
    amended_statutes: items.filter((i) => i.action === "AMENDED_STATUTE"),
    skipped_duplicates: items.filter((i) => i.action === "SKIPPED_DUPLICATE"),
    halted_version_conflicts: items.filter((i) => i.action === "HALTED_VERSION_CONFLICT"),
    removed_from_source: items.filter((i) => i.action === "REMOVED_FROM_SOURCE"),
    items,
    interval_rule: "[effective_from, effective_to)",
  };
}

const short = (h) => (typeof h === "string" ? h.slice(0, 12) : "—");

export function renderSyncReportMarkdown(plan) {
  const L = [];
  L.push("# AI LAWYER 增量同步稽核報告");
  L.push("");
  L.push("- 基準快照：" + (plan.baseline.snapshot_label ?? "（未標示）") + "（" + plan.baseline.statute_count + " 部" + (plan.baseline.is_test_fixture ? "，測試 fixture" : "") + "）");
  L.push("- 新進快照：" + (plan.incoming.snapshot_label ?? "（未標示）") + "（" + plan.incoming.statute_count + " 部" + (plan.incoming.is_test_fixture ? "，測試 fixture：" + plan.incoming.fixture_note : "") + "）");
  L.push("- 區間規則：" + plan.interval_rule);
  L.push("");
  L.push("| 類別 | 數量 |");
  L.push("|---|---|");
  L.push("| 新增法規 NEW_STATUTE | " + plan.summary.new_statutes + " |");
  L.push("| 修正法規 AMENDED_STATUTE | " + plan.summary.amended_statutes + " |");
  L.push("| 重複略過 SKIPPED_DUPLICATE | " + plan.summary.skipped_duplicate + " |");
  L.push("| 版本衝突隔離 HALTED_VERSION_CONFLICT | " + plan.summary.halted_version_conflict + " |");
  L.push("| 新快照未出現 REMOVED_FROM_SOURCE | " + plan.summary.removed_from_source + " |");
  L.push("");
  if (plan.amended_statutes.length) {
    L.push("## 修正法規逐條差異");
    L.push("");
    L.push("| 法規 | 舊版本 | 新版本 | 新增 | 刪除 | 修改 | 不變 |");
    L.push("|---|---|---|---|---|---|---|");
    for (const a of plan.amended_statutes) {
      const c = a.diff?.counts ?? {};
      L.push("| " + a.title + "（" + a.statute_code + "） | " + a.baseline_version_label + " | " + a.incoming_version_label + " | " + (c.added ?? "—") + " | " + (c.removed ?? "—") + " | " + (c.modified ?? "—") + " | " + (c.unchanged ?? "—") + " |");
    }
    L.push("");
    for (const a of plan.amended_statutes) {
      const changed = (a.diff?.changed_articles ?? []).filter((x) => x.status !== "unchanged");
      if (changed.length) L.push("- " + a.title + "：" + changed.map((x) => "第 " + x.article_key + " 條 " + x.status).join("、") + "。" + a.close_previous_interval_note);
    }
    L.push("");
  }
  if (plan.halted_version_conflicts.length) {
    L.push("## 版本衝突（隔離，不覆寫）");
    L.push("");
    for (const h of plan.halted_version_conflicts) L.push("- " + h.title + "（" + h.statute_code + "）版本「" + h.incoming_version_label + "」：既有 " + short(h.baseline_content_sha256) + "… ≠ 新進 " + short(h.incoming_content_sha256) + "… → HALTED_VERSION_CONFLICT / QUARANTINED");
    L.push("");
  }
  if (plan.new_statutes.length) {
    L.push("## 新增法規");
    L.push("");
    for (const n of plan.new_statutes) L.push("- " + n.title + "（" + n.statute_code + "）" + n.incoming_version_label);
    L.push("");
  }
  if (plan.removed_from_source.length) {
    L.push("## 新快照未出現（不刪除）");
    L.push("");
    for (const n of plan.removed_from_source) L.push("- " + n.title + "（" + n.statute_code + "）");
    L.push("");
  }
  return L.join("\n");
}

export { pcodeFromUrl };
