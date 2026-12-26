/** 01 法律資料檢索及版本引擎：整理檢索查詢、候選法源，並追蹤法規版本與適用日期；不捏造法條。 */
import { defineEngine } from "./_define.mjs";
import { list, txt } from "../core/engine-kit.mjs";
import { DATA_LAYERS } from "../../data-layer/core/legal-data-contract.mjs";
import { filterEffectiveVersions, checkStandardFields } from "../core/blueprint-contract.mjs";

const engine = await defineEngine({
  engineId: "01-legal-retrieval",
  name: "01 法律資料檢索及版本引擎",
  description: "依案件摘要、爭點與主張產生法律檢索查詢，列出候選法源，並依案件日期追蹤可能適用的法規版本（使用 PR #157 的版本選擇契約）。",
  analyze(input, h) {
    const issues = list(input.legal_issues).map(txt).filter(Boolean);
    const claims = list(input.claims).map((c) => txt(c.statement)).filter(Boolean);
    const queries = [...new Set([...issues, ...claims, txt(input.case_summary)])].filter(Boolean).map((q, i) => ({
      query_id: "q-" + (i + 1),
      query: q,
      jurisdiction: txt(input.jurisdiction) || null,
    }));
    h.trace.add("build_queries", "產生 " + queries.length + " 組檢索查詢。", queries.map((q) => q.query_id));
    const provided = h.legalSources.filter((s) => s.source_type !== "pending_data_integration");

    const kc = (input.knowledge_context && typeof input.knowledge_context === "object") ? input.knowledge_context : {};
    const records = list(kc.fixed_knowledge_base).filter((r) => r && typeof r === "object");
    const asOf = txt(kc.as_of_date) || txt(input.key_dates && input.key_dates.event_date);
    const bySource = {};
    for (const r of records) {
      const k = txt(r.source_id) || "unknown";
      (bySource[k] ||= []).push(r);
    }
    const versions = [];
    for (const [sourceId, recs] of Object.entries(bySource)) {
      const entry = {
        source_id: sourceId,
        known_versions: recs.map((r) => ({
          record_id: r.record_id ?? null,
          version_label: r.version_label ?? null,
          effective_from: r.effective_from ?? null,
          effective_to: r.effective_to ?? null,
          layer: r.layer ?? DATA_LAYERS.FIXED_LEGAL_KNOWLEDGE,
        })),
        as_of_date: asOf || null,
        applicable_record_id: null,
        selection_status: "PENDING",
        reason: null,
      };
      if (!asOf) {
        entry.reason = "未提供案件適用日期，無法選定版本";
      } else {
        // 統一採半開區間 [effective_from, effective_to)：起始日當天有效，結束日當天無效。
        const fixed = recs.filter((r) => (r.layer ?? DATA_LAYERS.FIXED_LEGAL_KNOWLEDGE) === DATA_LAYERS.FIXED_LEGAL_KNOWLEDGE);
        const sel = filterEffectiveVersions(fixed, asOf);
        entry.interval = sel.interval;
        if (sel.matches.length === 1) {
          entry.applicable_record_id = sel.matches[0].record_id ?? null;
          entry.selection_status = sel.matches[0].verification_status === "VERIFIED" ? "REQUIRES REVIEW" : "NOT VERIFIED";
          entry.reason = sel.matches[0].verification_status === "VERIFIED" ? null : "SOURCE_NOT_VERIFIED";
        } else if (sel.matches.length === 0) {
          entry.selection_status = "NOT VERIFIED";
          entry.reason = "NO_EFFECTIVE_VERSION_FOUND";
        } else {
          entry.selection_status = "REQUIRES REVIEW";
          entry.reason = "AMBIGUOUS_EFFECTIVE_VERSION";
          entry.ambiguous_record_ids = sel.matches.map((r) => r.record_id ?? null);
        }
      }
      entry.standard_fields_check = recs.map((r) => ({ record_id: r.record_id ?? null, ...checkStandardFields(r) }));
      versions.push(entry);
    }
    h.trace.add("version_tracking", records.length ? "追蹤 " + versions.length + " 個來源的版本。" : "未提供固定知識庫版本紀錄，版本追蹤待 Bot 02 資料。");
    h.trace.add("collect_sources", provided.length ? "列出呼叫端提供之候選法源 " + provided.length + " 筆（未自行查證）。" : "未取得任何法源；輸出 pending_data_integration。");
    const uncertainties = [];
    if (!provided.length) uncertainties.push({ uncertainty_id: "01-u-no-retrieval", kind: "missing_legal_data", description: "尚未執行真實法規／判決檢索。", severity: "high" });
    if (!records.length) uncertainties.push({ uncertainty_id: "01-u-no-versions", kind: "missing_legal_data", description: "沒有法規版本紀錄，無法確認案件適用版本。", severity: "high" });
    return {
      output: {
        queries,
        candidates: h.legalSources,
        retrieval_status: provided.length ? "CALLER_PROVIDED_UNVERIFIED_OR_LOCAL" : "PENDING_BOT02_DATA",
        version_tracking: { as_of_date: asOf || null, sources: versions, status: records.length ? "TRACKED_REQUIRES_REVIEW" : "PENDING_BOT02_DATA" },
      },
      uncertainties,
    };
  },
});
export const { engineId, name, description, inputSchema, outputSchema, run } = engine;
