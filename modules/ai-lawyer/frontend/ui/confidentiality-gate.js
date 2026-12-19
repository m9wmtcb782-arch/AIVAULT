/**
 * AIVAULT AI Lawyer — confidentiality & legal disclosure gate (Bot 04, Phase 1).
 *
 * - Prominent disclosure of recording (microphone), camera/video and confidential
 *   case-data handling. Must be acknowledged before mic, camera or file upload.
 * - Persistent banner: AI Lawyer is NOT a licensed attorney (非持牌律師) and all
 *   outputs require human legal review (需人工覆核).
 * - Consent is kept in sessionStorage only (per browser tab session), with version.
 */

export const CONSENT_VERSION = "2026-12-19.bot04.v1";
export const CONSENT_STORAGE_KEY = "aivault.aiLawyer.consent";

export const DISCLOSURE_ITEMS = Object.freeze([
  { id: "recording", title: "錄音告知", text: "啟用語音諮詢時，瀏覽器會使用您的麥克風。您的語音會轉成文字；若瀏覽器不支援內建語音辨識，錄音片段會傳送至 AIVAULT 法律服務進行辨識。" },
  { id: "camera", title: "影像告知", text: "使用「拍攝文件」時會開啟相機，只擷取您按下拍攝當下的文件畫面；文件影像預設僅在您的瀏覽器中進行文字辨識。" },
  { id: "confidential", title: "機密案件資料", text: "您上傳的合約、證據與陳述可能包含機密或個人資料。請勿上傳與案件無關的身分證號、金融帳號或他人敏感資料；送出分析時，文件文字與頁碼會傳送至 AIVAULT 法律服務（/api/legal/*）以抽取法律爭點。" },
  { id: "storage", title: "保存與刪除", text: "本頁僅在瀏覽器分頁工作階段中保存您的同意紀錄，不會把案件文件寫入瀏覽器永久儲存。伺服器端保存期限與刪除方式以後端正式公告為準。" },
  { id: "not-lawyer", title: "非持牌律師聲明", text: "本服務由 AI 提供法律資訊整理與爭點提示，AI 法律顧問並非持牌律師，不成立律師與當事人委任關係，也不能取代正式法律意見。" },
  { id: "human-review", title: "需人工覆核", text: "所有 AI 產出（包含語音回覆、爭點抽取與文件摘要）都可能有錯誤或遺漏，使用前必須由合格的人類專業人員覆核。" },
]);

function storage() {
  try { return globalThis.sessionStorage || null; } catch (_) { return null; }
}

export class ConfidentialityGate {
  /**
   * @param {object} opts
   * @param {HTMLElement} opts.bannerEl persistent notice banner container
   * @param {HTMLElement} [opts.modalRoot] where to mount modal (default document.body)
   */
  constructor(opts = {}) {
    this.bannerEl = opts.bannerEl || null;
    this.modalRoot = opts.modalRoot || (typeof document !== "undefined" ? document.body : null);
    this.listeners = new Set();
    this.consent = this._load();
    this._pending = null;
    this.modal = null;
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _emit(type, detail = {}) { for (const fn of this.listeners) { try { fn({ type, ...detail }); } catch (_) { /* noop */ } } }

  _load() {
    const s = storage();
    if (!s) return null;
    try {
      const v = JSON.parse(s.getItem(CONSENT_STORAGE_KEY) || "null");
      return v && v.version === CONSENT_VERSION && v.accepted ? v : null;
    } catch (_) { return null; }
  }

  isGranted() { return !!(this.consent && this.consent.accepted); }

  getConsentRecord() {
    return this.consent ? { ...this.consent } : null;
  }

  accept(extra = {}) {
    this.consent = { accepted: true, version: CONSENT_VERSION, acceptedAt: new Date().toISOString(), scope: ["recording", "camera", "confidential"], ...extra };
    const s = storage();
    try { s && s.setItem(CONSENT_STORAGE_KEY, JSON.stringify(this.consent)); } catch (_) { /* noop */ }
    this.renderBanner();
    this._emit("consent-granted", { consent: this.getConsentRecord() });
  }

  revoke() {
    this.consent = null;
    const s = storage();
    try { s && s.removeItem(CONSENT_STORAGE_KEY); } catch (_) { /* noop */ }
    this.renderBanner();
    this._emit("consent-revoked", {});
  }

  /** Resolves true if consent granted (shows modal if needed). */
  ensureConsent(reason = "") {
    if (this.isGranted()) return Promise.resolve(true);
    return new Promise((resolve) => {
      this._pending = resolve;
      this.showModal(reason);
    });
  }

  renderBanner() {
    if (!this.bannerEl) return;
    const granted = this.isGranted();
    this.bannerEl.innerHTML = `
      <div class="ail-banner-main">
        <strong>⚠️ 非持牌律師</strong>：本頁 AI 法律顧問並非持牌律師，所有回覆僅供參考，<strong>需人工覆核</strong>。
      </div>
      <div class="ail-banner-sub">
        錄音、相機與機密案件資料處理：<span data-ail-consent-state>${granted ? "已閱讀並同意（本次工作階段）" : "尚未同意"}</span>
        <button type="button" class="ail-link-btn" data-ail-consent-open>${granted ? "查看告知" : "閱讀並同意"}</button>
        ${granted ? '<button type="button" class="ail-link-btn" data-ail-consent-revoke>撤回同意</button>' : ""}
      </div>`;
    const open = this.bannerEl.querySelector("[data-ail-consent-open]");
    if (open) open.addEventListener("click", () => this.showModal("banner"));
    const revoke = this.bannerEl.querySelector("[data-ail-consent-revoke]");
    if (revoke) revoke.addEventListener("click", () => this.revoke());
  }

  showModal(reason = "") {
    if (!this.modalRoot) return;
    if (this.modal) this.modal.remove();
    const granted = this.isGranted();
    const m = document.createElement("div");
    m.className = "ail-modal-backdrop";
    m.setAttribute("role", "dialog");
    m.setAttribute("aria-modal", "true");
    m.setAttribute("aria-labelledby", "ailConsentTitle");
    m.innerHTML = `
      <div class="ail-modal">
        <h2 id="ailConsentTitle">錄音、影像與機密案件資料處理告知</h2>
        ${reason && reason !== "banner" ? `<p class="ail-modal-reason">使用此功能前，請先閱讀並同意以下告知。</p>` : ""}
        <ul class="ail-disclosure">
          ${DISCLOSURE_ITEMS.map((d) => `<li><strong>${d.title}</strong>：${d.text}</li>`).join("")}
        </ul>
        <label class="ail-check"><input type="checkbox" data-ail-consent-check ${granted ? "checked" : ""}> 我已閱讀並了解上述錄音、影像與機密資料處理方式，並了解本服務為非持牌律師、需人工覆核。</label>
        <div class="ail-modal-actions">
          <button type="button" class="ail-btn ail-btn-secondary" data-ail-consent-cancel>${granted ? "關閉" : "不同意"}</button>
          <button type="button" class="ail-btn ail-btn-primary" data-ail-consent-accept ${granted ? "" : "disabled"}>同意並繼續</button>
        </div>
      </div>`;
    this.modalRoot.appendChild(m);
    this.modal = m;
    const check = m.querySelector("[data-ail-consent-check]");
    const acceptBtn = m.querySelector("[data-ail-consent-accept]");
    const cancelBtn = m.querySelector("[data-ail-consent-cancel]");
    check.addEventListener("change", () => { acceptBtn.disabled = !check.checked; });
    acceptBtn.addEventListener("click", () => {
      if (!check.checked) return;
      if (!granted) this.accept();
      this._close(true);
    });
    cancelBtn.addEventListener("click", () => this._close(granted));
    m.addEventListener("keydown", (e) => { if (e.key === "Escape") this._close(granted); });
    setTimeout(() => (granted ? cancelBtn : check).focus(), 0);
  }

  _close(result) {
    if (this.modal) { this.modal.remove(); this.modal = null; }
    if (this._pending) { const r = this._pending; this._pending = null; r(!!result && this.isGranted()); }
  }
}

export default { ConfidentialityGate, DISCLOSURE_ITEMS, CONSENT_VERSION, CONSENT_STORAGE_KEY };
