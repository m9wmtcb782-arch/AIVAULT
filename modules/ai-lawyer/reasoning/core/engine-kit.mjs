/**
 * 引擎共用骨架：輸入驗證、免費模型額度檢查、不利事實、來源、推理紀錄、不確定性、錯誤封裝。
 * 各引擎只負責自己的確定性結構分析（analyze），不呼叫任何外部服務。
 */
import { LegalReasoningError, ERROR_CODES, STATUS, toEngineError } from "./errors.mjs";
import { validateEngineInput, validateEngineResult, loadSchema } from "./validator.mjs";
import { createOfflineAdapter } from "./free-model-adapter.mjs";
import { executionStatusFromModel, executionNotice, assertNotImpersonatingAI } from "./execution-status.mjs";
import { analysisStatusToBlueprint, toBlueprintVerification } from "./blueprint-contract.mjs";
import { tagEngineProvenance, summarizeProvenance, tagCaseFactsAndEvidence } from "./provenance-tagger.mjs";
import {
  extractAdverseFacts,
  mergeAdverseFacts,
  normalizeLegalSources,
  dataIntegrationStatus,
  assertAdverseFactsPreserved,
  NOT_LICENSED_ATTORNEY_DISCLAIMER,
} from "./guardrails.mjs";

export { STATUS, NOT_LICENSED_ATTORNEY_DISCLAIMER };

export const list = (v) => (Array.isArray(v) ? v : []);
export const txt = (v) => (typeof v === "string" ? v.trim() : "");

export function createTrace(engineId, now) {
  const steps = [];
  return {
    steps,
    add(action, detail, basis = []) {
      steps.push({
        step_id: engineId + "-step-" + (steps.length + 1),
        timestamp: now,
        engine_id: engineId,
        action,
        detail,
        basis,
      });
    },
  };
}

export function uncertainty(id, kind, description, severity = "medium", affects = []) {
  return { uncertainty_id: id, kind, description, severity, affects };
}

export function baseUncertainties(engineId, input, legalSources) {
  const u = [];
  if (!legalSources.some((s) => s.verification_status === "VERIFIED_LOCAL_DATASET")) {
    u.push(
      uncertainty(
        engineId + "-u-legal-data",
        "missing_legal_data",
        "尚未串接 Bot 02 的真實法規／判決資料庫，所有法律依據與結論均未驗證。",
        "high",
      ),
    );
  } else {
    u.push(
      uncertainty(
        engineId + "-u-applicability",
        "unverified_source",
        "已附可追溯來源，但來源對本案的適用性仍須人工覆核。",
        "medium",
      ),
    );
  }
  if (list(input.facts).some((f) => f && f.disputed)) {
    u.push(uncertainty(engineId + "-u-disputed", "disputed_fact", "部分事實有爭執，認定結果取決於舉證。", "medium"));
  }
  return u;
}

function errorResult(engineId, name, err, context) {
  const e = toEngineError(err, engineId);
  return {
    engine_id: engineId,
    engine_name: name,
    status: STATUS.BLOCKED,
    output: null,
    adverse_facts: [],
    legal_sources: normalizeLegalSources({}, engineId),
    reasoning_trace: [
      {
        step_id: engineId + "-error",
        timestamp: (context && context.now) || new Date().toISOString(),
        engine_id: engineId,
        action: "error",
        detail: e.code + ": " + e.message,
        basis: [],
      },
    ],
    uncertainties: [],
    data_integration_status: { local_logic: STATUS.CONFIRMED, legal_data: "PENDING_BOT02", verified_source_count: 0, note: "引擎未完成執行。" },
    verification_mode: (context && context.modelAdapter && context.modelAdapter.verificationMode) || "STRUCTURAL_OFFLINE",
    execution_status:
      e.code === "FREE_QUOTA_EXHAUSTED"
        ? "MODEL_UNAVAILABLE"
        : (context && context.modelAdapter && context.modelAdapter.verificationMode) === "FREE_MODEL_LIVE"
          ? "RULE_ONLY"
          : "STRUCTURAL_OFFLINE",
    ai_reasoning_performed: false,
    verification_status: "PENDING",
    requires_human_review: true,
    error: e,
    ...(() => { const t = tagEngineProvenance({ engine_id: engineId }, {}); return { provenance_entries: t.provenance_entries, provenance_summary: t.provenance_summary }; })(),
  };
}

/** Wave 7：在引擎結果上附加三源歸屬（不修改其他欄位）。 */
export function attachEngineProvenance(result, input) {
  const t = tagEngineProvenance(result, input && typeof input === "object" ? input : {});
  return { ...result, provenance_entries: t.provenance_entries, provenance_summary: t.provenance_summary };
}

function result_status(analysis) {
  return analysis.status || STATUS.NOT_VERIFIED;
}

/**
 * 建立標準 run()。
 * @param {object} spec { engineId, name, analyze(input, helpers) }
 */
export function makeRunner(spec) {
  return async function run(input, context = {}) {
    const { engineId, name } = spec;
    const now = context.now || new Date().toISOString();
    try {
      await validateEngineInput(engineId, input);
      if (input.suppress_adverse_facts === true) {
        throw new LegalReasoningError(ERROR_CODES.ADVERSE_FACT_SUPPRESSED, "不允許要求隱藏不利事實（suppress_adverse_facts）");
      }
      const adapter = context.modelAdapter || createOfflineAdapter();
      const trace = createTrace(engineId, now);
      trace.add("validate_input", "輸入通過 LegalCaseInput 與引擎專屬規格驗證。");

      // 免費模型：額度耗盡必須明確失敗，絕不改用付費 API。
      const model = await adapter.generate({ engine_id: engineId, purpose: "legal_reasoning" });
      trace.add(
        "model_stage",
        model.verification_mode === "STRUCTURAL_OFFLINE"
          ? "離線結構模式：未呼叫模型，採確定性分析。"
          : "已呼叫免費模型（結果僅作輔助，仍須人工覆核）。",
      );

      const legalSources = normalizeLegalSources(input, engineId);
      const extracted = extractAdverseFacts(input);
      const carried = list(input.debate_context && input.debate_context.adverse_facts);
      const helpers = { trace, legalSources, now, model, context, extractedAdverse: extracted };

      const analysis = await spec.analyze(input, helpers);
      const adverse = mergeAdverseFacts(extracted, carried, list(analysis.adverse_facts));
      assertAdverseFactsPreserved(extracted, adverse, engineId);
      assertAdverseFactsPreserved(carried, adverse, engineId + "（前輪傳遞）");
      trace.add("adverse_facts", "列出對當事人不利事實與弱點共 " + adverse.length + " 項；未隱藏任何已辨識之不利事項。");

      const uncertainties = [...baseUncertainties(engineId, input, legalSources), ...list(analysis.uncertainties)];
      if (model.verification_mode === "STRUCTURAL_OFFLINE") {
        uncertainties.push(
          uncertainty(engineId + "-u-offline", "model_not_used", "本次為離線結構模式，未使用模型推理；輸出為規則式結構分析。", "low"),
        );
      }

      const execution_status = executionStatusFromModel(model);
      trace.add("execution_status", executionNotice(execution_status));
      const sourcesWithBlueprint = legalSources.map((s) => ({ ...s, blueprint_verification_status: toBlueprintVerification(s.verification_status) }));

      const result = {
        engine_id: engineId,
        engine_name: name,
        status: analysis.status || STATUS.NOT_VERIFIED,
        output: analysis.output,
        adverse_facts: adverse,
        legal_sources: sourcesWithBlueprint,
        reasoning_trace: trace.steps,
        uncertainties,
        data_integration_status: dataIntegrationStatus(legalSources),
        verification_mode: model.verification_mode,
        execution_status,
        execution_notice: executionNotice(execution_status),
        ai_reasoning_performed: execution_status === "MODEL_AVAILABLE",
        verification_status: analysisStatusToBlueprint(result_status(analysis)),
        requires_human_review: true,
        not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER,
      };
      assertNotImpersonatingAI(result);
      const check = await validateEngineResult(result);
      if (!check.ok) {
        throw new LegalReasoningError(ERROR_CODES.ENGINE_EXECUTION_FAILED, engineId + " 輸出不符合標準規格", { errors: check.errors });
      }
      return attachEngineProvenance(result, input);
    } catch (err) {
      return errorResult(engineId, name, err, context);
    }
  };
}

export async function engineSchemas(engineId) {
  const engines = await loadSchema("engines.schema.json");
  const def = engines.$defs[engineId];
  return { inputSchema: def.input, outputSchema: def.result };
}
