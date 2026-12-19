/**
 * AIVAULT AI Lawyer — 20-field citation drawer (Bot 04, Wave 2).
 * Opens a slide-over drawer showing all 20 Bot 01 source fields for any citation chip.
 * Pure helpers (formatEffectiveInterval, citationChipHtml, safeExternalUrl) are Node-testable.
 */
import {
  SOURCE_CITATION_FIELDS, validateSourceCitation, VERIFICATION_STATUS_LABELS, VERIFICATION_STATUS_LIST,
} from "../contracts/legal-contracts.js";

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/** Only https URLs are turned into links. */
export function safeExternalUrl(url) {
  if (typeof url !== "string") return null;
  try { const u = new URL(url); return u.protocol === "https:" ? u.href : null; } catch (_) { return null; }
}

/**
 * Half-open effective interval [effective_from, effective_to) — end date is excluded.
 * Returns { text, validity, note }. asOf defaults to today (local date).
 */
export function formatEffectiveInterval(citation, asOf = null) {
  const c = citation || {};
  const from = c.effective_from ?? null;
  const to = c.effective_to ?? null;
  const disp = (v) => (v === null || v === undefined || v === "" || v === "UNKNOWN" ? "UNKNOWN" : String(v));
  const text = "[" + disp(from) + ", " + disp(to) + ")";
  const day = asOf || new Date().toISOString().slice(0, 10);
  let validity = "UNKNOWN";
  let note = "生效區間不明，不得推測。";
  if (from && from !== "UNKNOWN") {
    if (day < from) { validity = "NOT_YET_EFFECTIVE"; note = "查詢日 " + day + " 早於生效起始日。"; }
    else if (to && to !== "UNKNOWN" && day >= to) { validity = "EXPIRED"; note = "查詢日 " + day + " 已達或晚於結束日（結束日不含）。"; }
    else { validity = "IN_FORCE"; note = "查詢日 " + day + " 落在半開區間內。" + (!to || to === "UNKNOWN" ? "（結束日未提供：現行有效或未知）" : ""); }
  }
  return { text, validity, note, asOf: day };
}

export const VALIDITY_LABELS = Object.freeze({
  IN_FORCE: "區間內",
  NOT_YET_EFFECTIVE: "尚未生效",
  EXPIRED: "已失效",
  UNKNOWN: "無法判斷",
});

export function citationLabel(raw) {
  const c = raw || {};
  const title = c.title || c.official_title || c.source_id || c.record_id || "未命名來源";
  const cite = c.citation || c.citation_number || "";
  return cite ? title + " " + cite : String(title);
}

/** Chip button that opens the drawer. Index refers to the registry kept by CitationDrawer. */
export function citationChipHtml(raw, index, { status = null } = {}) {
  const v = validateSourceCitation(raw);
  const st = status || v.citation.verification_status;
  return '<button type="button" class="ail-cite-chip" data-cite-index="' + index + '" aria-haspopup="dialog">'
    + '<span class="ail-cite-chip-label">' + esc(citationLabel(v.citation)) + '</span>'
    + '<span class="ail-vbadge" data-status="' + esc(st) + '">' + esc(st) + '</span></button>';
}

export class CitationDrawer {
  constructor({ doc = globalThis.document } = {}) {
    this.doc = doc;
    this.registry = [];
    this.lastFocus = null;
    this.root = null;
  }

  /** Register citations and return the starting index. */
  register(list) {
    const start = this.registry.length;
    for (const c of list || []) this.registry.push(c);
    return start;
  }

  chipsHtml(list) {
    const start = this.register(list);
    return (list || []).map((c, i) => citationChipHtml(c, start + i)).join("");
  }

  mount() {
    if (this.root || !this.doc) return;
    const el = this.doc.createElement("div");
    el.id = "ailCitationDrawer";
    el.className = "ail-drawer-backdrop";
    el.hidden = true;
    el.innerHTML = '<aside class="ail-drawer" role="dialog" aria-modal="true" aria-labelledby="ailDrawerTitle" tabindex="-1">'
      + '<div class="ail-drawer-head"><h2 id="ailDrawerTitle">來源引用（20 欄位）</h2>'
      + '<button type="button" class="ail-btn ail-drawer-close" aria-label="關閉引用抽屜">✕ 關閉</button></div>'
      + '<div class="ail-drawer-body"></div></aside>';
    this.doc.body.appendChild(el);
    this.root = el;
    el.addEventListener("click", (e) => {
      if (e.target === el || (e.target.closest && e.target.closest(".ail-drawer-close"))) this.close();
    });
    this.doc.addEventListener("keydown", (e) => { if (e.key === "Escape" && !el.hidden) this.close(); });
    this.doc.addEventListener("click", (e) => {
      const chip = e.target.closest && e.target.closest("[data-cite-index]");
      if (!chip) return;
      const idx = Number(chip.getAttribute("data-cite-index"));
      const raw = chip.__citation || this.registry[idx];
      if (raw) { this.lastFocus = chip; this.open(raw); }
    });
  }

  renderBody(raw, asOf = null) {
    const v = validateSourceCitation(raw);
    const c = v.citation;
    const st = c.verification_status;
    const iv = formatEffectiveInterval(c, asOf);
    const rows = SOURCE_CITATION_FIELDS.map((f) => {
      const val = c[f.name];
      const empty = val === null || val === undefined || val === "";
      let cell;
      if (f.name === "verification_status") {
        cell = '<span class="ail-vbadge" data-status="' + esc(st) + '" data-field="verification_status">' + esc(st) + ' · ' + esc(VERIFICATION_STATUS_LABELS[st] || "") + '</span>';
      } else if (f.name === "effective_from" || f.name === "effective_to") {
        cell = empty ? '<span class="ail-missing">null / 未提供</span>' : esc(val);
      } else if (f.name === "source_url") {
        const href = safeExternalUrl(val);
        cell = href ? '<a href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' + esc(val) + '</a>' : (empty ? '<span class="ail-missing">未提供</span>' : esc(val) + ' <span class="ail-missing">（非 https，不提供連結）</span>');
      } else if (f.name === "content_sha256") {
        cell = empty ? '<span class="ail-missing">null / 未取得</span>' : '<code class="ail-sha">' + esc(val) + '</code> <button type="button" class="ail-link-btn" data-copy-sha="' + esc(val) + '">複製</button>';
      } else {
        cell = empty ? '<span class="ail-missing">—（未提供）</span>' : esc(val);
      }
      return '<tr data-field="' + esc(f.name) + '"><th scope="row">' + esc(f.name) + '<br><span class="ail-muted">' + esc(f.label) + '</span></th><td>' + cell + '</td></tr>';
    }).join("");
    const legend = VERIFICATION_STATUS_LIST.map((s) => '<span class="ail-vbadge" data-status="' + esc(s) + '">' + esc(s) + '</span>').join(" ");
    return '<p class="ail-drawer-status">查證狀態：<span class="ail-vbadge" data-status="' + esc(st) + '">' + esc(st) + ' · ' + esc(VERIFICATION_STATUS_LABELS[st] || "") + '</span></p>'
      + '<p class="ail-drawer-legend">' + legend + '</p>'
      + (v.valid ? "" : '<p class="ail-missing ail-drawer-issues">欄位不完整或不符合契約：' + esc([...v.missing.map((m) => "缺少 " + m), ...v.errors].join("；")) + '</p>')
      + '<div class="ail-interval" data-validity="' + esc(iv.validity) + '"><strong>生效區間（半開區間）</strong>：<code id="ailDrawerInterval">' + esc(iv.text) + '</code>'
      + ' <span class="ail-validity">' + esc(VALIDITY_LABELS[iv.validity]) + '</span><br><span class="ail-muted">記法 [起, 迄)：包含生效起始日，不包含結束日。' + esc(iv.note) + '</span></div>'
      + '<table class="ail-drawer-table"><tbody>' + rows + '</tbody></table>'
      + '<p class="ail-muted">共 ' + SOURCE_CITATION_FIELDS.length + ' 個欄位（Bot 01 第四章契約）。未查證或需覆核的來源不得當作已確認法源。</p>';
  }

  open(raw, asOf = null) {
    this.mount();
    if (!this.root) return;
    const body = this.root.querySelector(".ail-drawer-body");
    body.innerHTML = this.renderBody(raw, asOf);
    const copy = body.querySelector("[data-copy-sha]");
    if (copy) copy.addEventListener("click", async () => {
      const val = copy.getAttribute("data-copy-sha");
      try { await navigator.clipboard.writeText(val); copy.textContent = "已複製"; }
      catch (_) { copy.textContent = "無法自動複製，請手動選取"; }
    });
    this.root.hidden = false;
    this.doc.body.classList.add("ail-drawer-open");
    const panel = this.root.querySelector(".ail-drawer");
    if (panel) panel.focus();
  }

  close() {
    if (!this.root) return;
    this.root.hidden = true;
    this.doc.body.classList.remove("ail-drawer-open");
    if (this.lastFocus && this.lastFocus.focus) { try { this.lastFocus.focus(); } catch (_) { /* noop */ } }
  }

  isOpen() { return !!this.root && !this.root.hidden; }
}
