/** AIVAULT AI LAWYER — Bot 03 推理工程對外入口（供 Bot 01 整合）。 */
export * from "./engines/index.mjs";
export { runSixRoundDebate, ROUND_PLAN } from "./orchestrator/six-round-debate.mjs";
export { runMasterBrain, buildProactiveFollowUps, buildKnowledgeDispatch } from "./orchestrator/master-brain.mjs";
export { LEGAL_API_ROUTES, handleLegalRequest, handlers } from "./api/unified-endpoints.mjs";
export { LegalReasoningError, ERROR_CODES, STATUS } from "./core/errors.mjs";
export { FreeModelAdapter, createOfflineAdapter, VERIFICATION_MODES } from "./core/free-model-adapter.mjs";
export * as blueprint from "./core/blueprint-contract.mjs";
export * as execution from "./core/execution-status.mjs";
export * as guardrails from "./core/guardrails.mjs";
export * as validator from "./core/validator.mjs";
export { KnowledgeDispatcher, createKnowledgeDispatcher, sanitizePublicQuery, detectSensitive, MASK } from "./core/knowledge-dispatcher.mjs";
export { FreeTierProviderAdapter, FREE_TIER_PROVIDERS } from "./core/free-model-adapter.mjs";
export { TW_DOCUMENT_TEMPLATES, TW_DOCUMENT_TEMPLATE_IDS, ATTORNEY_DEMAND_LETTER_NOTICE, resolveTemplateId, buildTemplateSections } from "./templates/tw-legal-documents.mjs";
export { citationConsistencyCheck, checkCitationItem } from "./engines/11-legal-documents.mjs";
export { handleLegalRouterRequest, handleLegalRoute, resolveRouterRoute, buildCaseFromBody, ROUTER_ROUTES, ROUTER_ERROR_CODES } from "./api/router-handler.mjs";
export { normalizeIngestionStatus, normalizeVerificationStatus, toEngineCitationCompat, adaptDataLayerRecordsToLegalSources, CANONICAL_INGESTION_STATUSES } from "../data-layer/core/status-adapter.mjs";
export { calculateStatutoryPeriod, calculateStatutoryPeriods, TW_STATUTORY_PERIOD_RULES, TW_STATUTORY_PERIOD_RULE_IDS, REQUIRED_PENDING_CONDITIONS, STATUTORY_PERIOD_NOTICE, addMonthsIso, addDaysIso } from "./rules/tw-statutory-periods.mjs";
