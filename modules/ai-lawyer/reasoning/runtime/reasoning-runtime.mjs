import { inspectReasoningProductionConfig } from "./production-readiness-guard.mjs";
import { verifyStatuteSnapshot } from "../rules/statute-snapshot-verifier.mjs";
import { analyzeOpponentBrief } from "../analysis/opponent-brief-analyzer.mjs";
/**
 * Wave 12：統一整合執行環境工廠。
 *
 * createAiLawyerReasoningRuntime 把路由、Master Brain、訪談、證據、分析、匯出、評估、提示包、
 * 免費層傳輸與多法域聲明整合成一個凍結的物件，供 Bot 01 掛載。
 * 預設完全離線；不會輸出任何金鑰。
 */
import { handleLegalApiRoute, UNIFIED_LEGAL_API_ROUTES_11 } from "../api/router-handler.mjs";
import { runMasterBrain, runMasterBrainWithAudit } from "../orchestrator/master-brain.mjs";
import { verifyReasoningAuditSnapshot } from "../audit/reasoning-audit-log.mjs";
import { createInterviewSession, advanceInterviewTurn, getInterviewSummary } from "../interview/intake-interview-machine.mjs";
import { createEvidenceItem, transitionEvidenceStage, validateEvidencePipelineBatch, generateManualProofreadingChecklist } from "../api/evidence-pipeline.mjs";
import { reviewContractRedFlags } from "../analysis/contract-redflag-reviewer.mjs";
import { analyzeTimelineConsistency } from "../analysis/timeline-consistency.mjs";
import { runHearingDrill } from "../simulation/hearing-drill-controller.mjs";
import { estimateTwCourtFees } from "../rules/tw-court-fee-estimator.mjs";
import { exportLegalDocument } from "../templates/document-export-formatter.mjs";
import { evaluateReasoningQuality } from "../evaluation/quality-evaluator.mjs";
import { buildEnginePromptPack, buildDebateRoundPromptPack, validateModelRawResponse } from "../prompts/engine-prompt-packs.mjs";
import { executeFreeTierEngineCall } from "../providers/free-tier-http-transport.mjs";
import { createBot02DataLayerDelegates, createBot02KnowledgeProviders } from "../adapters/bot02-delegate-adapter.mjs";
import { createKnowledgeDispatcher } from "../core/knowledge-dispatcher.mjs";
import { getLegalDisclaimers, getVerificationStatusLabel, listSupportedDisclaimerJurisdictions } from "../i18n/legal-disclaimers.mjs";

export const REASONING_RUNTIME_VERSION = "reasoning-runtime-v1";

const isObj = (v) => v && typeof v === "object";

export function createAiLawyerReasoningRuntime({ bot02Delegates, bot02Modules, freeTierTransport, options = {} } = {}) {
  const opts = isObj(options) ? options : {};
  let delegates = isObj(bot02Delegates) ? { ...bot02Delegates } : null;
  let knowledgeProviders = null;
  let delegateSource = delegates ? "injected_delegates" : "none";
  if (isObj(bot02Modules)) {
    knowledgeProviders = createBot02KnowledgeProviders(bot02Modules, opts.bot02ProviderOptions || {});
    if (!delegates) {
      delegates = createBot02DataLayerDelegates(bot02Modules, opts.bot02DelegateOptions || {});
      delegateSource = "built_from_bot02_modules";
    }
  }
  const knowledgeDispatcher = knowledgeProviders
    ? createKnowledgeDispatcher({ fixedKnowledgeProvider: knowledgeProviders.fixedKnowledgeProvider, caseMemoryProvider: knowledgeProviders.caseMemoryProvider })
    : null;

  const baseContext = () => ({
    ...(delegates ? { dataLayerDelegates: delegates } : {}),
    ...(knowledgeDispatcher ? { knowledgeDispatcher } : {}),
  });

  const runtime = {
    async handleRoute(req = {}, reqOptions = {}) {
      const r = isObj(req) ? req : {};
      const merged = { ...(isObj(r.options) ? r.options : {}), ...(isObj(reqOptions) ? reqOptions : {}) };
      if (!merged.dataLayerDelegates && delegates) merged.dataLayerDelegates = delegates;
      return handleLegalApiRoute({ ...r, options: merged }, { ...baseContext(), ...(isObj(reqOptions.context) ? reqOptions.context : {}) });
    },
    runMasterBrain: (input, runOptions = {}) => runMasterBrain(input, { ...baseContext(), ...runOptions }),
    runMasterBrainWithAudit: (input, runOptions = {}) => runMasterBrainWithAudit(input, { ...baseContext(), ...runOptions }, runOptions.auditOptions || {}),
    verifyAuditSnapshot: (snapshot) => verifyReasoningAuditSnapshot(snapshot),
    intake: Object.freeze({
      createSession: (init = {}) => createInterviewSession(init),
      advanceTurn: (session, answers = [], o = {}) => advanceInterviewTurn(session, answers, o),
      getSummary: (session) => getInterviewSummary(session),
    }),
    evidence: Object.freeze({
      createItem: (init = {}) => createEvidenceItem(init),
      transition: (item, to, o = {}) => transitionEvidenceStage(item, to, o),
      validateBatch: (payload = {}, o = {}) => validateEvidencePipelineBatch(payload, o),
      proofreadingChecklist: (items = [], o = {}) => generateManualProofreadingChecklist(items, o),
    }),
    reviewContractRedFlags: (input, o = {}) => reviewContractRedFlags(input, o),
    analyzeTimelineConsistency: (input, o = {}) => analyzeTimelineConsistency(input, o),
    generateHearingDrill: (input, o = {}) => runHearingDrill(input, o),
    estimateTwCourtFees: (input, o = {}) => estimateTwCourtFees(input, o),
    exportDocument: (doc, o = {}) => exportLegalDocument(doc, o),
    verifyStatuteSnapshot: (snapshot) => verifyStatuteSnapshot(snapshot),
    inspectProductionConfig: (env = {}) => inspectReasoningProductionConfig(env),
    analyzeOpponentBrief: (input, o = {}) => analyzeOpponentBrief(input, o),
    evaluateQuality: (masterBrainResult, o = {}) => evaluateReasoningQuality(masterBrainResult, o.auditSnapshot ?? o.audit_snapshot ?? null, o),
    buildEnginePromptPack: (engineId, input = {}, o = {}) => buildEnginePromptPack(engineId, input, o),
    buildDebateRoundPromptPack: (round, input = {}, o = {}) => buildDebateRoundPromptPack(round, input, o),
    validateModelResponse: (engineId, rawText, o = {}) => validateModelRawResponse(engineId, rawText, o),
    async invokeFreeTierModel(params = {}) {
      const p = isObj(params) ? params : {};
      const engineId = p.engineId ?? p.engine_id ?? null;
      const promptPack = p.promptPack ?? p.prompt_pack ?? (engineId ? buildEnginePromptPack(engineId, p.input || {}) : {});
      if (!isObj(freeTierTransport) || typeof freeTierTransport.execute !== "function" || freeTierTransport.allowExternalCall !== true || p.allowExternalCall === false) {
        return {
          ok: false,
          provider: isObj(freeTierTransport) ? freeTierTransport.provider ?? null : null,
          offline_reason: isObj(freeTierTransport) ? "EXTERNAL_CALL_NOT_ALLOWED" : "FREE_TIER_TRANSPORT_NOT_INJECTED",
          execution_status: "STRUCTURAL_OFFLINE",
          fallback_execution_status: "RULE_ONLY",
          external_calls: 0,
          paid_fallback_attempted: false,
          ai_reasoning_performed: false,
          requires_human_review: true,
          verification_status: "REQUIRES REVIEW",
        };
      }
      return freeTierTransport.execute(engineId, promptPack, p.callOptions || {});
    },
    getLegalDisclaimers: (jurisdiction) => getLegalDisclaimers(jurisdiction),
    getVerificationStatusLabel: (status, jurisdiction) => getVerificationStatusLabel(status, jurisdiction),
    getRuntimeMetadata: () => ({
      runtime_version: REASONING_RUNTIME_VERSION,
      routes_count: UNIFIED_LEGAL_API_ROUTES_11.length,
      routes: UNIFIED_LEGAL_API_ROUTES_11.map((r) => (typeof r === "string" ? "/api/legal/" + r : r.path ?? r.route ?? null)),
      supported_jurisdictions: listSupportedDisclaimerJurisdictions(),
      offline_default: true,
      allow_external_call: false,
      external_calls_default: 0,
      bot02_delegates_wired: Boolean(delegates),
      bot02_delegate_source: delegateSource,
      bot02_delegate_routes: delegates ? Object.keys(delegates).filter((k) => typeof delegates[k] === "function").sort() : [],
      knowledge_dispatcher_wired: Boolean(knowledgeDispatcher),
      free_tier_transport_injected: isObj(freeTierTransport),
      free_tier_external_call_enabled: isObj(freeTierTransport) && freeTierTransport.allowExternalCall === true,
      contains_secrets: false,
      requires_human_review: true,
    }),
  };
  return Object.freeze(runtime);
}
