/**
 * 執行期輸入／輸出驗證器。
 * - 迷你 JSON Schema 驗證（支援本模組 schema 使用到的關鍵字，含同檔與跨檔 #/$defs 參照）。
 * - 引擎輸入驗證、必要欄位、不利事實存在、來源引用、人工覆核合規。
 * 零外部相依；以 node:fs 讀檔（Deno 亦支援 node:fs/promises）。
 */
import { readFile } from "node:fs/promises";
import { LegalReasoningError, ERROR_CODES } from "./errors.mjs";

const schemaCache = new Map();

export async function loadSchema(name) {
  if (!schemaCache.has(name)) {
    const url = new URL("../schemas/" + name, import.meta.url);
    schemaCache.set(name, JSON.parse(await readFile(url, "utf8")));
  }
  return schemaCache.get(name);
}

function typeOf(v) {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (Number.isInteger(v)) return "integer";
  return typeof v;
}

function matchesType(v, t) {
  const actual = typeOf(v);
  if (t === "number") return actual === "number" || actual === "integer";
  return actual === t;
}

function resolveRef(ref, root, registry) {
  const [file, frag] = ref.split("#");
  let doc = root;
  if (file) {
    doc = registry[file.replace(/^\.\//, "")];
    if (!doc) throw new Error("schema ref 找不到檔案：" + ref);
  }
  let node = doc;
  for (const part of (frag || "").split("/").filter(Boolean)) {
    node = node[part.replace(/~1/g, "/").replace(/~0/g, "~")];
    if (node === undefined) throw new Error("schema ref 找不到節點：" + ref);
  }
  return { node, doc };
}

function deepEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** 回傳錯誤字串陣列；空陣列代表通過。 */
export function validateAgainstSchema(value, schema, registry = {}, root = schema, path = "$") {
  const errors = [];
  if (schema === true || schema === undefined) return errors;
  if (schema === false) return [path + ": 不允許的值"];
  if (schema.$ref) {
    const { node, doc } = resolveRef(schema.$ref, root, registry);
    return validateAgainstSchema(value, node, registry, doc, path);
  }
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((t) => matchesType(value, t))) {
      return [path + ": 型別應為 " + types.join("|") + "，實際為 " + typeOf(value)];
    }
  }
  if ("const" in schema && !deepEqual(value, schema.const)) errors.push(path + ": 必須等於 " + JSON.stringify(schema.const));
  if (schema.enum && !schema.enum.some((e) => deepEqual(value, e))) errors.push(path + ": 必須為 " + JSON.stringify(schema.enum) + " 之一");
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) errors.push(path + ": 長度至少 " + schema.minLength);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) errors.push(path + ": 不符合格式 " + schema.pattern);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) errors.push(path + ": 至少需 " + schema.minItems + " 項");
    if (schema.items) value.forEach((item, i) => errors.push(...validateAgainstSchema(item, schema.items, registry, root, path + "[" + i + "]")));
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const key of schema.required || []) {
      if (!(key in value) || value[key] === undefined) errors.push(path + ": 缺少必要欄位 " + key);
    }
    for (const [key, sub] of Object.entries(schema.properties || {})) {
      if (key in value && value[key] !== undefined) errors.push(...validateAgainstSchema(value[key], sub, registry, root, path + "." + key));
    }
    if (schema.additionalProperties === false) {
      const allowed = new Set(Object.keys(schema.properties || {}));
      for (const key of Object.keys(value)) if (!allowed.has(key)) errors.push(path + ": 不允許的欄位 " + key);
    }
  }
  for (const sub of schema.allOf || []) errors.push(...validateAgainstSchema(value, sub, registry, root, path));
  if (schema.anyOf && !schema.anyOf.some((s) => validateAgainstSchema(value, s, registry, root, path).length === 0)) {
    errors.push(path + ": 不符合 anyOf 任一條件");
  }
  if (schema.oneOf) {
    const n = schema.oneOf.filter((s) => validateAgainstSchema(value, s, registry, root, path).length === 0).length;
    if (n !== 1) errors.push(path + ": 必須恰好符合 oneOf 其中一項");
  }
  if (schema.if) {
    const cond = validateAgainstSchema(value, schema.if, registry, root, path).length === 0;
    if (cond && schema.then) errors.push(...validateAgainstSchema(value, schema.then, registry, root, path));
    if (!cond && schema.else) errors.push(...validateAgainstSchema(value, schema.else, registry, root, path));
  }
  return errors;
}

export async function schemaRegistry() {
  const [common, engines, api] = await Promise.all([
    loadSchema("common.schema.json"),
    loadSchema("engines.schema.json"),
    loadSchema("api-contracts.schema.json"),
  ]);
  return { "common.schema.json": common, "engines.schema.json": engines, "api-contracts.schema.json": api };
}

/** 以指定 schema 檔中的 $defs/<defName> 驗證。 */
export async function validateDef(value, file, defName) {
  const registry = await schemaRegistry();
  const doc = registry[file];
  const def = doc && doc.$defs && doc.$defs[defName];
  if (!def) throw new Error("找不到 schema 定義 " + file + "#/$defs/" + defName);
  return validateAgainstSchema(value, def, registry, doc);
}

const isStr = (v) => typeof v === "string" && v.trim().length > 0;

/** 驗證 LegalCaseInput（共同案件輸入）。 */
export async function validateCaseInput(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new LegalReasoningError(ERROR_CODES.INVALID_INPUT, "輸入必須是物件");
  }
  const errors = await validateDef(input, "common.schema.json", "LegalCaseInput");
  if (errors.length) {
    throw new LegalReasoningError(ERROR_CODES.INVALID_INPUT, "案件輸入不符合 LegalCaseInput 規格", { errors });
  }
  return true;
}

/** 驗證引擎專屬輸入（engines.schema.json 中的 <engineId>.input）。 */
export async function validateEngineInput(engineId, input) {
  await validateCaseInput(input);
  const engines = await loadSchema("engines.schema.json");
  const spec = engines.$defs[engineId];
  if (!spec) throw new LegalReasoningError(ERROR_CODES.ENGINE_EXECUTION_FAILED, "未登錄的引擎：" + engineId);
  const registry = await schemaRegistry();
  const errors = validateAgainstSchema(input, spec.input, registry, engines);
  if (errors.length) {
    throw new LegalReasoningError(ERROR_CODES.INVALID_INPUT, engineId + " 輸入不符合規格", { errors });
  }
  return true;
}

export const ADVERSE_REQUIRED_ENGINES = Object.freeze([
  "03-fact-investigation",
  "04-evidence-analysis",
  "05-legal-application",
  "06-proponent-advocacy",
  "07-opponent-advocacy",
  "09-procedure-limitation-risk",
  "10-settlement-negotiation",
  "11-legal-documents",
  "12-integrated-strategy-review",
]);

/**
 * 驗證標準化引擎輸出：共同欄位、不利事實、來源引用、人工覆核。
 * 回傳 { ok, errors }。
 */
export async function validateEngineResult(result) {
  const errors = await validateDef(result, "common.schema.json", "EngineResult");
  if (!result || typeof result !== "object") return { ok: false, errors };
  if (result.error) return { ok: errors.length === 0, errors };
  if (ADVERSE_REQUIRED_ENGINES.includes(result.engine_id) && !(Array.isArray(result.adverse_facts) && result.adverse_facts.length > 0)) {
    errors.push("$.adverse_facts: " + result.engine_id + " 必須列出至少一項不利事實或弱點");
  }
  for (const [i, s] of (result.legal_sources || []).entries()) {
    if (s && s.verification_status === "VERIFIED_LOCAL_DATASET" && !(isStr(s.sha256) && isStr(s.source_url))) {
      errors.push("$.legal_sources[" + i + "]: 標為 VERIFIED_LOCAL_DATASET 必須附 sha256 與 source_url");
    }
  }
  if (result.execution_status !== undefined) {
    if (!["MODEL_AVAILABLE", "MODEL_UNAVAILABLE", "RULE_ONLY", "STRUCTURAL_OFFLINE", "REQUIRES_REVIEW"].includes(result.execution_status)) {
      errors.push("$.execution_status: 不是藍圖第 13 章的執行狀態");
    }
    if (result.execution_status === "STRUCTURAL_OFFLINE" && result.ai_reasoning_performed !== false) {
      errors.push("$.ai_reasoning_performed: STRUCTURAL_OFFLINE 不得冒充 AI 推理");
    }
  }
  if (result.engine_id === "11-legal-documents" && result.output && result.output.document) {
    errors.push(...checkDocumentCompliance(result.output.document));
  }
  return { ok: errors.length === 0, errors };
}

export function checkDocumentCompliance(doc) {
  const errors = [];
  if (!doc || typeof doc !== "object") return ["document: 缺少法律文書"];
  if (doc.requires_human_review !== true) errors.push("document.requires_human_review 必須為 true");
  if (!isStr(doc.not_licensed_attorney_disclaimer) || !/非.*律師|not a licensed attorney/i.test(doc.not_licensed_attorney_disclaimer)) {
    errors.push("document.not_licensed_attorney_disclaimer 必須明確聲明非持牌律師");
  }
  if (!(Array.isArray(doc.source_citations) && doc.source_citations.length > 0)) {
    errors.push("document.source_citations 必須至少一筆（已驗證來源或 REQUIRES_VERIFIED_CITATION 標記）");
  }
  return errors;
}
