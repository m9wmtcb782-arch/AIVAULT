/**
 * AIVAULT AI Lawyer — 六輪交叉攻防檢視器（第六章，Bot 04 Wave 2).
 * Renders the 6 debate rounds as an expandable accordion. Each round shows input, output,
 * data_citations (chips that open the 20-field citation drawer), revision_reason, and an
 * ALWAYS-VISIBLE adverse-facts block (不利事實不得隱藏).
 *
 * Accepted payload shapes:
 *  - Bot 03 SixRoundDebateResult: { rounds: [{ round, name, input, output, data_citations, revision_reason, adverse_facts, execution_status }], adverse_facts, final_report, execution_status }
 *  - API envelope: { ok, data: <SixRoundDebateResult> } or { data: { debate } } (opponent-analysis / strategy)
 *  - Bot 01 DebateRound uses "citations"; accepted as an alias of "data_citations".
 */

export const DEBATE_ROUNDS = Object.freeze([
  { round: 1, name: "正方主張", en: "Claimant / Affirmative Argument" },
  { round: 2, name: "反方攻擊", en: "Opponent Attack" },
  { round: 3, name: "法院觀點", en: "Court / Judicial Perspective" },
  { round: 4, name: "證據重新檢查", en: "Evidence Re-examination" },
  { round: 5, name: "策略修正", en: "Strategy Revision" },
  { round: 6, name: "最終整合", en: "Final Synthesis" },
]);

export const ADVERSE_KIND_LABELS = Object.freeze({
  unfavorable_fact: "不利事實",
  evidentiary_gap: "證據缺口",
  legal_weakness: "法律弱點",
  procedural_risk: "程序風險",
  missing_information: "資訊缺漏",
});

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/** Find the debate object inside common response envelopes. */
export function extractDebate(payload) {
  if (!payload || typeof payload !== "object") return null;
  const candidates = [
    payload,
    payload.debate,
    payload.data,
    payload.data && payload.data.debate,
    payload.data && payload.data.six_round_debate,
    payload.six_round_debate,
  ];
  for (const c of candidates) if (c && typeof c === "object" && Array.isArray(c.rounds)) return c;
  return null;
}

function normalizeAdverse(list) {
  if (!Array.isArray(list)) return [];
  return list.map((a, i) => (typeof a === "string"
    ? { adverse_id: "adv-" + (i + 1), kind: "unfavorable_fact", description: a }
    : { adverse_id: a.adverse_id || "adv-" + (i + 1), kind: a.kind || "unfavorable_fact", description: a.description || a.text || a.statement || JSON.stringify(a), basis: a.basis || null, severity: a.severity || null }));
}

/**
 * Normalize to exactly 6 rounds. Missing rounds are kept as empty placeholders (never invented content).
 */
export function normalizeDebate(payload) {
  const debate = extractDebate(payload);
  if (!debate) return { present: false, rounds: DEBATE_ROUNDS.map((d) => ({ ...d, present: false, input: null, output: null, data_citations: [], revision_reason: null, adverse_facts: [], execution_status: null })), adverse_summary: [], execution_status: null, debate_id: null };
  const byRound = new Map();
  debate.rounds.forEach((r, i) => { if (r && typeof r === "object") byRound.set(Number(r.round) || i + 1, r); });
  const rounds = DEBATE_ROUNDS.map((d) => {
    const r = byRound.get(d.round);
    if (!r) return { ...d, present: false, input: null, output: null, data_citations: [], revision_reason: null, adverse_facts: [], execution_status: null };
    const cites = Array.isArray(r.data_citations) ? r.data_citations : (Array.isArray(r.citations) ? r.citations : []);
    return {
      ...d,
      sourceName: r.name || null,
      present: true,
      input: r.input ?? null,
      output: r.output ?? r.summary ?? null,
      data_citations: cites,
      revision_reason: r.revision_reason ?? null,
      adverse_facts: normalizeAdverse(r.adverse_facts),
      execution_status: r.execution_status || null,
      verification_status: r.verification_status || null,
    };
  });
  const summary = normalizeAdverse(debate.adverse_facts || (debate.final_report && debate.final_report.adverse_facts_summary));
  // Adverse facts accumulate across rounds; include any round-level facts missing from the summary.
  const seen = new Set(summary.map((a) => a.adverse_id));
  for (const r of rounds) for (const a of r.adverse_facts) if (!seen.has(a.adverse_id)) { summary.push(a); seen.add(a.adverse_id); }
  return {
    present: true,
    debate_id: debate.debate_id || null,
    rounds,
    adverse_summary: summary,
    execution_status: debate.execution_status || debate.verification_mode || null,
    requires_human_review: debate.requires_human_review !== false,
  };
}

function valueHtml(v) {
  if (v === null || v === undefined || v === "") return '<p class="ail-muted">（未提供）</p>';
  if (typeof v === "string") return '<p class="ail-adv-text">' + esc(v) + "</p>";
  return "<pre>" + esc(JSON.stringify(v, null, 2)) + "</pre>";
}

export function adverseBlockHtml(list, { title = "不利事實（一律保留、不可隱藏）" } = {}) {
  const items = normalizeAdverse(list);
  return '<section class="ail-adverse" data-adverse-block aria-label="' + esc(title) + '">'
    + '<h4>⚠️ ' + esc(title) + ' <span class="ail-muted">共 ' + items.length + ' 項</span></h4>'
    + (items.length
      ? "<ul>" + items.map((a) => '<li data-adverse-id="' + esc(a.adverse_id) + '"><strong>' + esc(ADVERSE_KIND_LABELS[a.kind] || a.kind) + (a.severity ? "（" + esc(a.severity) + "）" : "") + '</strong>：' + esc(a.description) + (a.basis ? '<br><span class="ail-muted">依據：' + esc(a.basis) + "</span>" : "") + "</li>").join("") + "</ul>"
      : '<p class="ail-muted">本輪沒有記錄到不利事實。系統不會為了美化結果而刪除不利事實；若您認為有遺漏，請補充。</p>')
    + "</section>";
}

/**
 * Render the viewer.
 * @param {object} opts.drawer CitationDrawer (for chips); if absent, citations render as plain text.
 */
export function renderAdversarialHtml(payload, { drawer = null, fixture = false, sourceLabel = "" } = {}) {
  const d = normalizeDebate(payload);
  const banner = !d.present
    ? '<p class="ail-adv-empty" data-empty-state>尚無六輪攻防結果。可按「向 /api/legal/strategy 取得」或貼上結構化回應 JSON 檢視。後端尚未部署時，這裡不會產生任何法律結論。</p>'
    : (fixture ? '<p class="ail-fixture-label" data-fixture-label>STRUCTURAL_OFFLINE · 結構範例，非真實法律推理，內容僅用於檢視欄位結構。</p>' : "");
  const rounds = d.rounds.map((r) => {
    const chips = r.data_citations.length
      ? (drawer ? drawer.chipsHtml(r.data_citations) : r.data_citations.map((c) => esc((c && (c.title || c.citation || c.source_id)) || "")).join("；"))
      : '<span class="ail-muted">（無引用；無來源的內容一律 NOT VERIFIED）</span>';
    return '<details class="ail-round" data-round="' + r.round + '"' + (r.present ? "" : ' data-missing="true"') + ">"
      + '<summary><span class="ail-round-no">第 ' + r.round + ' 輪</span> <strong>' + esc(r.name) + '</strong> <span class="ail-muted">' + esc(r.en) + "</span>"
      + (r.execution_status ? ' <span class="ail-model-badge" data-state="' + esc(r.execution_status) + '">' + esc(r.execution_status) + "</span>" : "")
      + (r.present ? "" : ' <span class="ail-missing">（未提供）</span>') + "</summary>"
      + adverseBlockHtml(r.adverse_facts, { title: "第 " + r.round + " 輪不利事實（一律保留、不可隱藏）" })
      + '<div class="ail-round-grid">'
      + '<div class="ail-round-field" data-field="input"><h5>input（輸入）</h5>' + valueHtml(r.input) + "</div>"
      + '<div class="ail-round-field" data-field="output"><h5>output（輸出）</h5>' + valueHtml(r.output) + "</div>"
      + '<div class="ail-round-field" data-field="data_citations"><h5>data_citations（資料引用）</h5><div class="ail-chip-row">' + chips + "</div></div>"
      + '<div class="ail-round-field" data-field="revision_reason"><h5>revision_reason（修正原因）</h5>' + (r.revision_reason ? "<p>" + esc(r.revision_reason) + "</p>" : '<p class="ail-muted">' + (r.round === 5 ? "（第 5 輪修正原因為必填，但未提供）" : "（未提供）") + "</p>") + "</div>"
      + "</div></details>";
  }).join("");
  const summary = '<section class="ail-adverse ail-adverse-summary" data-adverse-block data-adverse-summary aria-label="不利事實總覽">'
    + adverseBlockHtml(d.adverse_summary, { title: "不利事實總覽（跨輪累積，不刪除）" }).replace(/^<section[^>]*>|<\/section>$/g, "")
    + "</section>";
  return banner + (sourceLabel ? '<p class="ail-muted">' + esc(sourceLabel) + "</p>" : "")
    + '<div class="ail-rounds-toolbar"><button type="button" class="ail-btn" data-expand-all>展開全部 6 輪</button><button type="button" class="ail-btn" data-collapse-all>收合各輪（不利事實仍顯示）</button></div>'
    + '<div class="ail-rounds">' + rounds + "</div>" + summary;
}

export class AdversarialViewer {
  constructor({ container, drawer = null } = {}) {
    this.container = container;
    this.drawer = drawer;
    this.payload = null;
    this.fixture = false;
    if (container) {
      container.addEventListener("click", (e) => {
        const t = e.target.closest && e.target.closest("[data-expand-all],[data-collapse-all]");
        if (!t) return;
        const open = t.hasAttribute("data-expand-all");
        container.querySelectorAll("details.ail-round").forEach((d) => { d.open = open; });
      });
    }
  }
  render(payload, { fixture = false, sourceLabel = "" } = {}) {
    this.payload = payload;
    this.fixture = fixture;
    if (this.container) this.container.innerHTML = renderAdversarialHtml(payload, { drawer: this.drawer, fixture, sourceLabel });
    return normalizeDebate(payload);
  }
  expandAll() { if (this.container) this.container.querySelectorAll("details.ail-round").forEach((d) => { d.open = true; }); }
}

/**
 * Structural preview fixture. Contains NO legal conclusions: placeholders only, marked STRUCTURAL_OFFLINE.
 * Citation records are placeholders with verification_status PENDING and null hashes.
 */
export function structuralDebateFixture() {
  const placeholderCitation = (n) => ({
    record_id: null, source_id: "FIXTURE-" + n, jurisdiction: "TW", document_type: "other", title: "（結構範例）引用欄位佔位 " + n,
    citation: null, source_url: null, published_at: null, retrieved_at: null, effective_from: null, effective_to: null,
    version_label: null, license_status: "UNKNOWN", verification_status: "PENDING", content_sha256: null, ingestion_status: "PENDING",
    verified_at: null, verified_by: null, created_at: null, updated_at: null,
  });
  return {
    debate_id: "fixture-structural-offline",
    status: "NOT VERIFIED",
    execution_status: "STRUCTURAL_OFFLINE",
    verification_mode: "STRUCTURAL_OFFLINE",
    ai_reasoning_performed: false,
    requires_human_review: true,
    rounds: DEBATE_ROUNDS.map((d) => ({
      round: d.round,
      name: d.name,
      execution_status: "STRUCTURAL_OFFLINE",
      input: { note: "（結構範例）第 " + d.round + " 輪輸入欄位" },
      output: { note: "（結構範例）第 " + d.round + " 輪輸出欄位；不含法律結論" },
      data_citations: [placeholderCitation(d.round)],
      revision_reason: d.round === 1 ? "初始輪：無前輪修正。" : "（結構範例）第 " + d.round + " 輪修正原因欄位",
      adverse_facts: d.round >= 2 ? [{ adverse_id: "fx-adv-" + d.round, kind: "missing_information", description: "（結構範例）不利事實欄位佔位，示範不利事實會被保留顯示。" }] : [],
    })),
    adverse_facts: [],
  };
}
