/**
 * Wave 6：證據 OCR 三階段狀態機驗證（對齊 Bot 04 EVIDENCE_TIERS）。
 *
 * 階段：DISPLAY_IMAGE → OCR_RESULT → CONFIRMED_EVIDENCE
 * - 不可跳階；不可任意倒退（只有明確重新 OCR 並帶 reset 旗標才可回到前一階段）。
 * - OCR_RESULT → CONFIRMED_EVIDENCE 必須 user_confirmed === true。
 * - 即使成為 CONFIRMED_EVIDENCE，也只代表使用者確認 OCR 轉錄內容，不代表法院可採性或實質真實性：
 *   document_existence_does_not_prove_authenticity: true。
 * - 自動產生人工校對清單：低信心 OCR、缺少日期／簽名或印章／金額、跨頁或跨項矛盾。
 * 純函式、不修改輸入、不連網。
 */

export const EVIDENCE_PIPELINE_STAGES = Object.freeze(["DISPLAY_IMAGE", "OCR_RESULT", "CONFIRMED_EVIDENCE"]);
export const DEFAULT_OCR_CONFIDENCE_THRESHOLD = 0.85;

export const AUTHENTICITY_NOTICE =
  "使用者確認的只是 OCR 轉錄內容是否正確，不代表文件內容真實、具證明力或可為法院採用；文件存在不等於內容真實。";

const txt = (v) => (typeof v === "string" ? v.trim() : "");
const list = (v) => (Array.isArray(v) ? v : []);
function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
function freeze(o) {
  if (o && typeof o === "object" && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(freeze); }
  return o;
}

export function createEvidenceItem(init = {}) {
  const stage = EVIDENCE_PIPELINE_STAGES.includes(init.stage) ? init.stage : "DISPLAY_IMAGE";
  return freeze({
    evidence_item_id: txt(init.evidence_item_id) || txt(init.id) || "evidence-item-1",
    name: txt(init.name) || txt(init.filename) || null,
    stage,
    stage_history: [{ from: null, to: stage, reason: "created" }],
    pages: clone(list(init.pages)),
    ocr_fields: clone(list(init.ocr_fields)),
    ocr_text: txt(init.ocr_text) || null,
    asserted_facts: clone(list(init.asserted_facts)),
    document_kind: txt(init.document_kind) || null,
    is_financial_or_contractual: init.is_financial_or_contractual === true,
    user_confirmed: false,
    confirmed_scope: null,
    document_existence_does_not_prove_authenticity: true,
    authenticity_notice: AUTHENTICITY_NOTICE,
    verification_status: "NOT VERIFIED",
  });
}

function reject(item, code, message, extra = {}) {
  return freeze({ ok: false, status: "REJECTED", error: { code, message, ...extra }, item: clone(item) });
}

/**
 * 階段轉換。
 * @param {object} item
 * @param {string} to
 * @param {object} [opts] { user_confirmed, reset_ocr, ocr_fields, pages, ocr_text }
 */
export function transitionEvidenceStage(item, to, opts = {}) {
  const from = item && EVIDENCE_PIPELINE_STAGES.includes(item.stage) ? item.stage : "DISPLAY_IMAGE";
  if (!EVIDENCE_PIPELINE_STAGES.includes(to)) return reject(item, "INVALID_STAGE_TRANSITION", "未知的證據階段：" + to, { from, to });
  const fi = EVIDENCE_PIPELINE_STAGES.indexOf(from);
  const ti = EVIDENCE_PIPELINE_STAGES.indexOf(to);
  const reset = opts.reset_ocr === true || opts.rerun_ocr === true || opts.fresh_reset === true;
  if (ti === fi) return reject(item, "INVALID_STAGE_TRANSITION", "目標階段與目前階段相同", { from, to });
  if (ti > fi + 1) return reject(item, "INVALID_STAGE_TRANSITION", "不可跳過階段：" + from + " → " + to, { from, to });
  if (ti < fi - 1) return reject(item, "INVALID_STAGE_TRANSITION", "不可跳階倒退：" + from + " → " + to, { from, to });
  if (ti < fi && !reset) return reject(item, "INVALID_STAGE_TRANSITION", "不可倒退階段（除非明確重新 OCR 並帶 reset 旗標）：" + from + " → " + to, { from, to });
  if (from === "OCR_RESULT" && to === "CONFIRMED_EVIDENCE" && opts.user_confirmed !== true) {
    return reject(item, "USER_CONFIRMATION_REQUIRED", "OCR 結果必須由使用者明確確認後才能成為已確認證據", { from, to });
  }
  const next = clone(item) || {};
  next.stage = to;
  next.stage_history = [...list(next.stage_history), { from, to, reason: ti < fi ? "ocr_rerun_reset" : to === "CONFIRMED_EVIDENCE" ? "user_confirmed" : "advance" }];
  if (to === "OCR_RESULT") {
    if (opts.ocr_fields !== undefined) next.ocr_fields = clone(list(opts.ocr_fields));
    if (opts.pages !== undefined) next.pages = clone(list(opts.pages));
    if (opts.ocr_text !== undefined) next.ocr_text = txt(opts.ocr_text) || null;
  }
  if (to === "CONFIRMED_EVIDENCE") {
    next.user_confirmed = true;
    next.confirmed_scope = "OCR_TRANSCRIPTION_ONLY";
    next.verification_status = "REQUIRES REVIEW";
  } else {
    next.user_confirmed = false;
    next.confirmed_scope = null;
    next.verification_status = "NOT VERIFIED";
  }
  next.document_existence_does_not_prove_authenticity = true;
  next.authenticity_notice = AUTHENTICITY_NOTICE;
  return freeze({ ok: true, status: "TRANSITIONED", item: next });
}

const DATE_RE = /(\d{4}[-/.年]\s?\d{1,2}[-/.月]\s?\d{1,2}日?)|(\d{2,3}\s?年\s?\d{1,2}\s?月\s?\d{1,2}\s?日)/;
const SIGN_RE = /(簽名|簽署|簽章|蓋章|印章|用印|印鑑|signature|signed|seal)/i;
const AMOUNT_RE = /((新臺幣|新台幣|NT\$|TWD|\$)\s?[\d,]+)|([\d,]+\s?(元|萬元))/;
const FINANCIAL_RE = /(契約|合約|買賣|價金|金額|報酬|租金|工資|賠償|借款|付款|收據|發票|和解)/;

function itemText(item) {
  const parts = [txt(item.ocr_text), txt(item.name)];
  for (const p of list(item.pages)) parts.push(typeof p === "string" ? p : txt(p && (p.text ?? p.ocr_text)));
  for (const f of list(item.ocr_fields)) if (f && typeof f === "object") parts.push(txt(f.value ?? f.text));
  return parts.filter(Boolean).join("\n");
}

function fieldEntries(item) {
  const out = [];
  for (const f of list(item.ocr_fields)) if (f && typeof f === "object") out.push({ field: txt(f.field) || txt(f.name) || txt(f.key) || "field", value: f.value ?? f.text ?? null, confidence: f.confidence, page: f.page ?? null });
  for (const p of list(item.pages)) {
    if (p && typeof p === "object") for (const f of list(p.ocr_fields ?? p.fields)) if (f && typeof f === "object") out.push({ field: txt(f.field) || txt(f.name) || txt(f.key) || "field", value: f.value ?? f.text ?? null, confidence: f.confidence, page: p.page_number ?? p.page ?? null });
  }
  return out;
}

function assertedFacts(item) {
  const out = [];
  for (const f of list(item.asserted_facts)) if (f && typeof f === "object") out.push({ key: txt(f.key), value: String(f.value ?? "").trim(), page: f.page ?? null });
  for (const f of fieldEntries(item)) {
    const k = f.field.toLowerCase();
    if (["date", "日期", "amount", "金額", "signature", "簽名"].includes(k) || /日期|金額/.test(f.field)) out.push({ key: f.field, value: String(f.value ?? "").trim(), page: f.page });
  }
  for (const p of list(item.pages)) if (p && typeof p === "object") for (const f of list(p.asserted_facts)) if (f && typeof f === "object") out.push({ key: txt(f.key), value: String(f.value ?? "").trim(), page: p.page_number ?? p.page ?? null });
  return out.filter((f) => f.key);
}

/**
 * 產生人工校對清單。
 * @param {Array} items
 * @param {object} [options] { confidenceThreshold }
 */
export function generateManualProofreadingChecklist(items = [], options = {}) {
  const threshold = typeof options.confidenceThreshold === "number" ? options.confidenceThreshold : DEFAULT_OCR_CONFIDENCE_THRESHOLD;
  const checklist = [];
  const add = (entry) => checklist.push({ checklist_id: "proof-" + (checklist.length + 1), requires_human_review: true, ...entry });
  const arr = list(items).filter((x) => x && typeof x === "object");
  const factIndex = [];
  arr.forEach((item, i) => {
    const id = txt(item.evidence_item_id) || txt(item.id) || "evidence-item-" + (i + 1);
    for (const f of fieldEntries(item)) {
      if (typeof f.confidence === "number" && f.confidence < threshold) {
        add({ evidence_item_id: id, flag: "low_confidence_ocr", field: f.field, page: f.page, confidence: f.confidence, threshold, message: "OCR 信心值 " + f.confidence + " 低於門檻 " + threshold + "，請人工核對原文。" });
      }
    }
    for (const p of list(item.pages)) {
      if (p && typeof p === "object" && typeof p.confidence === "number" && p.confidence < threshold) {
        add({ evidence_item_id: id, flag: "low_confidence_ocr", field: "page", page: p.page_number ?? p.page ?? null, confidence: p.confidence, threshold, message: "整頁 OCR 信心值低於門檻，請人工核對原文。" });
      }
    }
    if (item.stage === "DISPLAY_IMAGE") return; // 尚未 OCR，不判斷缺漏欄位
    const text = itemText(item);
    const fields = fieldEntries(item);
    const hasField = (re) => fields.some((f) => re.test(f.field) && txt(String(f.value ?? "")));
    if (!DATE_RE.test(text) && !hasField(/date|日期/i)) add({ evidence_item_id: id, flag: "missing_date", message: "未辨識到日期，請人工確認文件日期。" });
    if (!SIGN_RE.test(text) && !hasField(/sign|seal|簽|章/i)) add({ evidence_item_id: id, flag: "missing_signature", message: "未辨識到簽名或印章，請人工確認。" });
    const financial = item.is_financial_or_contractual === true || FINANCIAL_RE.test(text) || /contract|financial|receipt|invoice/i.test(txt(item.document_kind));
    if (financial && !AMOUNT_RE.test(text) && !hasField(/amount|金額|價/i)) add({ evidence_item_id: id, flag: "missing_amount", message: "涉及金錢或契約內容，但未辨識到金額，請人工確認。" });
    for (const f of assertedFacts(item)) factIndex.push({ ...f, evidence_item_id: id });
  });
  for (let i = 0; i < factIndex.length; i += 1) {
    for (let j = i + 1; j < factIndex.length; j += 1) {
      const a = factIndex[i];
      const b = factIndex[j];
      if (a.key === b.key && a.value !== b.value) {
        add({
          evidence_item_id: a.evidence_item_id,
          related_evidence_item_id: b.evidence_item_id,
          flag: "ocr_contradiction",
          field: a.key,
          message: "「" + a.key + "」記載不一致：" + a.evidence_item_id + (a.page !== null ? "（第 " + a.page + " 頁）" : "") + " 為「" + a.value + "」，" + b.evidence_item_id + (b.page !== null ? "（第 " + b.page + " 頁）" : "") + " 為「" + b.value + "」。",
        });
      }
    }
  }
  return freeze({ confidence_threshold: threshold, checklist, flag_counts: checklist.reduce((m, c) => ({ ...m, [c.flag]: (m[c.flag] || 0) + 1 }), {}), requires_human_review: true });
}

/**
 * 批次處理證據項目與階段轉換。
 * payload: { evidence_items?: [...], ocr_pipeline?: { items?: [...], transitions?: [...] }, transitions?: [...], confidence_threshold? }
 * transitions: [{ evidence_item_id, to, user_confirmed?, reset_ocr?, ocr_fields?, pages?, ocr_text? }]
 */
export function validateEvidencePipelineBatch(payload = {}, options = {}) {
  const p = payload && typeof payload === "object" ? payload : {};
  const pipe = p.ocr_pipeline && typeof p.ocr_pipeline === "object" ? p.ocr_pipeline : {};
  const rawItems = list(p.evidence_items).length ? list(p.evidence_items) : list(pipe.items);
  const transitions = list(p.transitions).length ? list(p.transitions) : list(pipe.transitions);
  const items = new Map();
  rawItems.forEach((raw, i) => {
    if (!raw || typeof raw !== "object") return;
    const base = raw.stage && Array.isArray(raw.stage_history) ? clone(raw) : { ...createEvidenceItem({ ...raw, evidence_item_id: raw.evidence_item_id || raw.id || "evidence-item-" + (i + 1) }) };
    if (!base.evidence_item_id) base.evidence_item_id = "evidence-item-" + (i + 1);
    items.set(base.evidence_item_id, base);
  });
  const results = [];
  for (const t of transitions) {
    if (!t || typeof t !== "object") continue;
    const id = txt(t.evidence_item_id) || txt(t.id);
    if (!items.has(id)) items.set(id, { ...createEvidenceItem({ evidence_item_id: id }) });
    const r = transitionEvidenceStage(items.get(id), t.to, t);
    results.push({ evidence_item_id: id, to: t.to ?? null, ok: r.ok, status: r.status, error: r.ok ? null : r.error });
    if (r.ok) items.set(id, clone(r.item));
  }
  const outItems = [...items.values()].map((it) => ({ ...it, document_existence_does_not_prove_authenticity: true, authenticity_notice: AUTHENTICITY_NOTICE }));
  const threshold = typeof p.confidence_threshold === "number" ? p.confidence_threshold : options.confidenceThreshold;
  const proof = generateManualProofreadingChecklist(outItems, { confidenceThreshold: threshold });
  const rejected = results.filter((r) => !r.ok);
  return freeze({
    pipeline_version: "evidence-pipeline-v1",
    stages: [...EVIDENCE_PIPELINE_STAGES],
    ok: rejected.length === 0,
    status: rejected.length ? "REJECTED" : "OK",
    http_status_hint: rejected.length ? 422 : 200,
    items: outItems,
    transition_results: results,
    rejected_transitions: rejected,
    manual_proofreading_checklist: proof.checklist,
    proofreading_flag_counts: proof.flag_counts,
    confidence_threshold: proof.confidence_threshold,
    document_existence_does_not_prove_authenticity: true,
    authenticity_notice: AUTHENTICITY_NOTICE,
    requires_human_review: true,
    execution_status: "RULE_ONLY",
    ai_reasoning_performed: false,
  });
}

export function hasEvidencePipelinePayload(body) {
  if (!body || typeof body !== "object") return false;
  return Array.isArray(body.evidence_items) || (body.ocr_pipeline !== undefined && body.ocr_pipeline !== null) || Array.isArray(body.transitions);
}
