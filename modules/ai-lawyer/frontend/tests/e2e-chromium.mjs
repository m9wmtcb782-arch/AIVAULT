/**
 * AIVAULT AI Lawyer — Bot 04 Wave 2 + Wave 3 + Wave 4 + Wave 5 + Wave 6 + Wave 7 headless Chromium E2E (Python Playwright).
 * Serves the repo root locally and drives ai-lawyer.html at 390x844 and 1280x800.
 * Run: node modules/ai-lawyer/frontend/tests/e2e-chromium.mjs
 * Headless Chromium only; real-device Safari is NOT covered (REQUIRES TEST).
 */
import { spawn, spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
// Ephemeral free port (port 0): never collides with other bots on a fixed port such as 8796.
const server = spawn("python3", ["-c", "import http.server,functools,sys\nclass H(http.server.SimpleHTTPRequestHandler):\n    def log_message(self,*a): pass\ns=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(H,directory=sys.argv[1]))\nprint(s.server_address[1],flush=True)\ns.serve_forever()", ROOT], { stdio: ["ignore", "pipe", "ignore"] });
const PORT = await new Promise((resolve, reject) => {
  let buf = "";
  const timer = setTimeout(() => reject(new Error("local server did not report a port")), 15000);
  server.stdout.on("data", (d) => { buf += d; if (buf.includes("\n")) { clearTimeout(timer); resolve(buf.trim()); } });
  server.on("error", reject);
  server.on("exit", () => reject(new Error("local server exited before reporting a port")));
});
await new Promise((r) => setTimeout(r, 500));

const py = String.raw`
import asyncio, json, os, re, sys, tempfile
from playwright.async_api import async_playwright

BASE = "http://127.0.0.1:${PORT}/ai-lawyer.html"
PDF = sys.argv[1] if len(sys.argv) > 1 else None
VIEWPORTS = [{"name": "iphone-390x844", "width": 390, "height": 844}, {"name": "desktop-1280x800", "width": 1280, "height": 800}]

CITE = {"record_id": "rec-1", "source_id": "TW-B0000001", "jurisdiction": "TW", "document_type": "statute", "title": "民法", "citation": "第 184 條",
        "source_url": "https://law.moj.gov.tw/", "published_at": None, "retrieved_at": "2026-12-19T10:00:00Z", "effective_from": "2021-01-20", "effective_to": None,
        "version_label": "2021-01-20", "license_status": "OPEN_LICENSE", "verification_status": "VERIFIED_LOCAL_DATASET", "content_sha256": "a" * 64,
        "ingestion_status": "INGESTED", "verified_at": "2026-12-19T11:00:00Z", "verified_by": "e2e-fixture", "created_at": "2026-12-19T10:00:00Z", "updated_at": "2026-12-19T11:00:00Z"}
ROUNDS = ["正方主張", "反方攻擊", "法院觀點", "證據重新檢查", "策略修正", "最終整合"]
DEBATE = {"ok": True, "data": {"debate": {"debate_id": "e2e", "execution_status": "STRUCTURAL_OFFLINE",
  "rounds": [{"round": i + 1, "name": n, "input": {"in": i + 1}, "output": {"out": i + 1}, "data_citations": [CITE], "revision_reason": "修正原因 " + str(i + 1),
              "adverse_facts": [{"adverse_id": "adv" + str(i + 1), "kind": "unfavorable_fact", "description": "不利事實 " + str(i + 1)}], "execution_status": "STRUCTURAL_OFFLINE"} for i, n in enumerate(ROUNDS)],
  "adverse_facts": []}}}

async def run(pw, vp, browser_name="chromium"):
    res = {"viewport": vp["name"], "checks": {}, "errors": []}
    b = await pw.chromium.launch(timeout=30000)
    ctx = await b.new_context(viewport={"width": vp["width"], "height": vp["height"]}, accept_downloads=True)
    ctx.set_default_timeout(15000)
    ctx.set_default_navigation_timeout(20000)
    p = await ctx.new_page()
    p.on("dialog", lambda d: d.accept())
    p.on("pageerror", lambda e: res["errors"].append("pageerror: " + str(e)))
    p.on("console", lambda m: res["errors"].append("console: " + m.text) if m.type == "error" else None)
    p.on("response", lambda r: res.setdefault("http_errors", []).append(str(r.status) + " " + r.url.replace(BASE.replace("/ai-lawyer.html", ""), "")) if r.status >= 400 else None)
    await p.goto(BASE, wait_until="domcontentloaded")
    await p.wait_for_timeout(1500)
    await p.click("[data-ail-consent-open]")
    await p.check("[data-ail-consent-check]")
    await p.click("[data-ail-consent-accept]")
    await p.wait_for_timeout(300)

    # layout overflow
    res["checks"]["no_horizontal_overflow"] = await p.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")
    res["checks"]["scrollWidth"] = await p.evaluate("document.documentElement.scrollWidth")

    # adversarial: paste JSON, expand all, adverse visible even when collapsed
    await p.evaluate("document.querySelector('.ail-adv-json').open = true")
    await p.fill("#ailAdvJson", json.dumps(DEBATE, ensure_ascii=False))
    await p.click("#ailAdvJsonLoad")
    await p.click("[data-expand-all]")
    res["checks"]["rounds_total"] = await p.locator("details.ail-round").count()
    res["checks"]["rounds_open"] = await p.locator("details.ail-round[open]").count()
    names = await p.eval_on_selector_all("details.ail-round > summary strong", "els => els.map(e => e.textContent)")
    res["checks"]["round_names_ok"] = names == ROUNDS
    await p.click("[data-collapse-all]")
    res["checks"]["rounds_open_after_collapse"] = await p.locator("details.ail-round[open]").count()
    vis = await p.eval_on_selector_all("[data-adverse-block]", "els => els.filter(e => e.offsetParent !== null && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().height > 0).length")
    res["checks"]["adverse_blocks_visible_when_collapsed"] = vis
    res["checks"]["adverse_summary_visible"] = await p.locator("[data-adverse-summary]").is_visible()
    await p.click("[data-expand-all]")
    for f in ["input", "output", "data_citations", "revision_reason"]:
        res["checks"]["field_" + f] = await p.locator('details.ail-round [data-field="' + f + '"]').count()

    # citation chip -> drawer
    await p.locator("details.ail-round .ail-cite-chip").first.click()
    await p.wait_for_timeout(300)
    res["checks"]["drawer_open"] = await p.locator("#ailCitationDrawer").is_visible()
    res["checks"]["drawer_field_rows"] = await p.locator("#ailCitationDrawer tr[data-field]").count()
    res["checks"]["drawer_interval"] = await p.locator("#ailDrawerInterval").inner_text()
    res["checks"]["drawer_status"] = await p.locator(".ail-drawer-status .ail-vbadge").inner_text()
    box = await p.locator(".ail-drawer").bounding_box()
    res["checks"]["drawer_fits_viewport"] = box is not None and box["width"] <= vp["width"] + 1
    await p.keyboard.press("Escape")
    await p.wait_for_timeout(200)
    res["checks"]["drawer_closed_by_escape"] = not await p.locator("#ailCitationDrawer").is_visible()

    # chat/citation list chips
    await p.evaluate("window.__AIVAULT_AI_LAWYER__.renderCitations([" + json.dumps(CITE) + "])")
    await p.locator("#ailCitationList .ail-cite-chip").first.click()
    res["checks"]["citation_list_chip_opens_drawer"] = await p.locator("#ailCitationDrawer").is_visible()
    await p.keyboard.press("Escape")

    # timeline
    await p.fill("#ailTlDate", "2026-03-05"); await p.fill("#ailTlTitle", "收到存證信函"); await p.click("#ailTimelineForm button[type=submit]")
    await p.fill("#ailTlDate", "2025-12-01"); await p.fill("#ailTlTitle", "簽約"); await p.click("#ailTimelineForm button[type=submit]")
    res["checks"]["timeline_sorted"] = await p.eval_on_selector_all("#ailTimeline .ail-tl-date", "els => els.map(e => e.textContent)")

    # documents: 5 types + exports
    types = await p.eval_on_selector_all(".ail-doc-type", "els => els.map(e => e.textContent)")
    res["checks"]["doc_types"] = types
    exports = {}
    for t in types:
        await p.click('.ail-doc-type:text-is("' + t + '")')
        title = await p.locator("#ailDocPreview h4").inner_text()
        for fmt, btn in [("txt", "#ailExportTxt"), ("md", "#ailExportMd")]:
            async with p.expect_download() as dl:
                await p.click(btn)
            d = await dl.value
            path = os.path.join(tempfile.gettempdir(), d.suggested_filename)
            await d.save_as(path)
            txt = open(path, encoding="utf-8").read()
            exports[t + "." + fmt] = {"title_ok": t in title, "disclaimer": "非持牌律師" in txt and "人工覆核" in txt,
                "model_state": "模型執行狀態：" in txt and "離線結構流程不等於真實 AI 推理" in txt, "citation_summary": "引用查證狀態摘要：共 6 筆" in txt}
    res["checks"]["exports"] = exports
    res["checks"]["exports_all_ok"] = all(all(v.values()) for v in exports.values())
    await p.evaluate("window.print = () => { window.__printed = document.getElementById('ailPrintArea').innerText; }")
    await p.click("#ailExportPrint")
    printed = await p.evaluate("window.__printed || ''")
    res["checks"]["print_contains_notices"] = "非持牌律師" in printed and "模型執行狀態：" in printed and "引用查證狀態摘要" in printed
    await p.emulate_media(media="print")
    res["checks"]["print_area_visible_in_print"] = await p.locator("#ailPrintArea").is_visible()
    await p.emulate_media(media="screen")

    # evidence 3 tiers
    if PDF:
        await p.set_input_files("#ailFileInput", [PDF])
        for i in range(90):
            await p.wait_for_timeout(1000)
            if await p.evaluate("window.__AIVAULT_AI_LAWYER__.docs.documents.length>0 && window.__AIVAULT_AI_LAWYER__.docs.documents.every(d=>d.status!=='processing')"): break
        res["checks"]["tier_after_ocr"] = await p.evaluate("window.__AIVAULT_AI_LAWYER__.docs.documents.map(d=>d.evidenceTier)")
        res["checks"]["ledger_tier_after_ocr"] = await p.eval_on_selector_all("#ailEvidenceLedger tr[data-tier]", "els => els.map(e => e.dataset.tier)")
        res["checks"]["submit_disabled_before_confirm"] = await p.evaluate("document.getElementById('ailSubmitEvidence').disabled")
        await p.click("[data-confirm]")
        await p.wait_for_timeout(200)
        res["checks"]["confirm_dialog_shown"] = await p.locator("#ailConfirmEvidenceDialog").is_visible()
        res["checks"]["confirm_ok_disabled_until_checked"] = await p.evaluate("document.getElementById('ailCfmOk').disabled")
        await p.check("#ailCfmCheck")
        await p.click("#ailCfmOk")
        await p.wait_for_timeout(200)
        res["checks"]["tier_after_confirm"] = await p.evaluate("window.__AIVAULT_AI_LAWYER__.docs.documents.map(d=>d.evidenceTier)")
        res["checks"]["ledger_tier_after_confirm"] = await p.eval_on_selector_all("#ailEvidenceLedger tr[data-tier]", "els => els.map(e => e.dataset.tier)")
        res["checks"]["submit_enabled_after_confirm"] = not await p.evaluate("document.getElementById('ailSubmitEvidence').disabled")
        await p.click("#ailEvidenceLedger [data-ledger-undo]")
        await p.wait_for_timeout(200)
        res["checks"]["tier_after_undo"] = await p.evaluate("window.__AIVAULT_AI_LAWYER__.docs.documents.map(d=>d.evidenceTier)")

    # ---------------- Wave 3 ----------------
    w3 = {}
    w3["default_jurisdiction"] = await p.input_value("#ailJurisdiction")
    w3["banner_hidden_for_tw"] = await p.locator("#ailJurisdictionBanner").is_hidden()
    w3["tw_rule_only_badge"] = await p.locator("#ailTwPeriodCard [data-rule-only]").count()
    await p.select_option("#ailTwRule", "civil_appeal_20d")
    await p.fill('#ailTwDates input[data-start-key="service_date"]', "2025-01-10")
    w3["tw_candidate"] = await p.locator("#ailTwPeriodCard [data-candidates]").inner_text()
    w3["tw_basis"] = "起算" in await p.locator("#ailTwPeriodCard [data-calc-basis]").inner_text()
    w3["tw_statute"] = "民事訴訟法第 440 條" in await p.locator("#ailTwPeriodCard [data-statute-ref]").inner_text()
    w3["tw_conditions"] = await p.locator("#ailTwPeriodCard [data-pending-conditions] li").count()
    w3["tw_non_final_disclaimer"] = "非最終法律期限聲明" in await p.locator("#ailTwPeriodCard [data-non-final-disclaimer]").inner_text()
    jur = {}
    for j in ["US", "JP", "EU", "SG"]:
        await p.select_option("#ailJurisdiction", j)
        jur[j] = {"banner": await p.locator("#ailJurisdictionBanner").inner_text(),
                  "banner_visible": await p.locator("#ailJurisdictionBanner").is_visible(),
                  "rule_disabled": await p.evaluate("document.getElementById('ailTwRule').disabled"),
                  "date_disabled": await p.evaluate("[...document.querySelectorAll('#ailTwDates input')].every(i => i.disabled)"),
                  "locked_msg": await p.locator("#ailTwPeriodCard [data-tw-locked]").count()}
    w3["non_tw"] = jur
    w3["non_tw_all_ok"] = all(v["banner_visible"] and v["banner"] == "非臺灣法域：停用臺灣時效公式，須由當地執業律師查證" and v["rule_disabled"] and v["date_disabled"] and v["locked_msg"] == 1 for v in jur.values())
    await p.select_option("#ailJurisdiction", "TW")
    w3["banner_hidden_back_to_tw"] = await p.locator("#ailJurisdictionBanner").is_hidden()
    w3["tw_unlocked_back"] = not await p.evaluate("document.getElementById('ailTwRule').disabled")

    # adverse / reasoning origin badges
    w3["adverse_origin_badges"] = await p.locator("#ailAdversarialView li[data-adverse-id] .ail-origin-badge").count()
    w3["adverse_items"] = await p.locator("#ailAdversarialView li[data-adverse-id]").count()
    w3["adverse_auto_confirmed"] = await p.locator('#ailAdversarialView li[data-adverse-id] .ail-origin-badge[data-origin="AI_INFERENCE"] ~ .ail-vbadge[data-status="CONFIRMED"], #ailAdversarialView li[data-adverse-id] .ail-origin-badge[data-origin="CLIENT_STATEMENT"] ~ .ail-vbadge[data-status="CONFIRMED"]').count()
    w3["origin_note_visible"] = await p.locator("[data-origin-note]").is_visible()

    # intake: walk stages
    w3["intake_stages"] = await p.eval_on_selector_all("#ailIntakeProgress li", "els => els.map(e => e.dataset.stage)")
    tl_before = await p.locator("#ailTimeline li[data-tl]").count()
    visited = []
    max_q = 0
    for i in range(20):
        st = await p.evaluate("window.__AIVAULT_AI_LAWYER__.wave3.getSession().stage")
        if st not in visited: visited.append(st)
        qs = await p.locator("#ailIntakeForm fieldset[data-qid]").count()
        max_q = max(max_q, qs)
        if qs == 0: break
        qids = await p.eval_on_selector_all("#ailIntakeForm fieldset[data-qid]", "els => els.map(e => e.dataset.qid)")
        for qid in qids:
            await p.fill('[data-answer="' + qid + '"]', "民事契約" if qid == "in-category" else "E2E 回答 " + qid + " 王小明 0912-345-678")
            if i % 2 == 0:
                await p.fill('[data-date="' + qid + '"]', "2025-0" + str((i % 9) + 1) + "-15")
        await p.click("#ailIntakeSubmit")
        await p.wait_for_timeout(100)
    w3["intake_visited"] = visited
    w3["intake_max_questions_per_turn"] = max_q
    w3["intake_ready"] = await p.locator("[data-ready-for-reasoning]").count()
    w3["facts_count"] = await p.locator("#ailFactsList li[data-fact-index]").count()
    w3["facts_client_badges"] = await p.locator('#ailFactsList .ail-origin-badge[data-origin="CLIENT_STATEMENT"]').count()
    w3["facts_confirmed_badges"] = await p.locator('#ailFactsList .ail-vbadge[data-status="CONFIRMED"]').count()
    w3["timeline_added"] = await p.locator("#ailTimeline li[data-tl]").count() - tl_before
    w3["timeline_client_badges"] = await p.locator('#ailTimeline .ail-origin-badge[data-origin="CLIENT_STATEMENT"]').count()
    w3["sync_message"] = await p.locator("#ailIntakeSync").inner_text()

    # audit + export
    await p.fill("#ailMaskPartyNames", "王小明")
    await p.click("#ailAuditRefresh")
    await p.wait_for_function("document.getElementById('ailSnapshotSha').textContent.length === 64", timeout=10000)
    w3["snapshot_sha256_len"] = len(await p.locator("#ailSnapshotSha").inner_text())
    w3["manifest_sha256_len"] = len(await p.locator("#ailManifestSha").inner_text())
    w3["qm_rows"] = await p.eval_on_selector_all("#ailQualityMetrics tr[data-qm]", "els => els.map(e => e.dataset.qm)")
    w3["qm05"] = await p.locator('#ailQualityMetrics tr[data-qm="QM-05"] [data-qm-value]').inner_text()
    w3["qm08"] = await p.locator('#ailQualityMetrics tr[data-qm="QM-08"] [data-qm-value]').inner_text()
    w3["manifest_rows"] = await p.locator("#ailManifestTable tbody tr").count()
    reports = {}
    for fmt, btn in [("json", "#ailExportReportJson"), ("md", "#ailExportReportMd")]:
        async with p.expect_download(timeout=10000) as dl:
            await p.click(btn)
        d = await dl.value
        path = os.path.join(tempfile.gettempdir(), "w3-" + vp["name"] + "-" + d.suggested_filename)
        await d.save_as(path)
        txt = open(path, encoding="utf-8").read()
        reports[fmt] = {"filename": d.suggested_filename, "masked_phone": "0912-345-678" not in txt, "masked_name": "王小明" not in txt,
                        "mask_token": ("[遮蔽:" in txt) if fmt == "json" else True, "disclaimer": "非持牌律師" in txt, "model_state": "STRUCTURAL_OFFLINE" in txt or "RULE_ONLY" in txt,
                        "citation_summary": ("citation_verification_summary" in txt) if fmt == "json" else ("引用查證摘要" in txt), "snapshot": "snapshot_sha256" in txt, "manifest": "manifest" in txt}
    w3["reports"] = reports
    w3["reports_all_ok"] = all(all(v for k, v in r.items() if k != "filename") for r in reports.values())
    w3["overflow_after_wave3"] = await p.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")
    res["checks"]["wave3"] = w3

    # ---------------- Wave 4 ----------------
    w4 = {}
    w4["preview_transport"] = await p.evaluate("window.__AIVAULT_AI_LAWYER__.previewTransport")
    w4["backend_label"] = await p.locator("#ailBackendLabel").inner_text()
    w4["model_state"] = await p.get_attribute("#ailModelState", "data-state")
    # red flags: document is OCR_RESULT after undo
    w4["redflag_rule_count"] = await p.locator("#ailRedflagRules li").count()
    tiers = await p.evaluate("window.__AIVAULT_AI_LAWYER__.docs.documents.map(d=>d.evidenceTier)") if PDF else []
    if PDF and tiers:
        doc_id = await p.evaluate("window.__AIVAULT_AI_LAWYER__.docs.documents[0].id")
        await p.evaluate("window.__AIVAULT_AI_LAWYER__.wave4.renderDocOptions()")
        await p.select_option("#ailRedflagDoc", doc_id)
        await p.click("#ailRedflagScan")
        w4["ocr_tier"] = tiers
        w4["ocr_downgrade_visible"] = await p.locator("[data-unconfirmed-downgrade]").is_visible()
        # inject known clause text into the OCR page for deterministic rule hits (test fixture only)
        await p.evaluate("(id) => { const d = window.__AIVAULT_AI_LAWYER__.docs.documents.find(x => x.id === id); d.pages = [{ pageNumber: 1, text: '乙方逾期每日按日計付違約金百分之五。甲方概不負責。乙方放棄一切抗辯。' }]; }", doc_id)
        await p.click("#ailRedflagScan")
        w4["ocr_hits"] = await p.eval_on_selector_all("#ailRedflagResult li[data-rule-id]", "els => els.map(e => e.dataset.ruleId)")
        w4["ocr_downgrade_after_inject"] = await p.locator("[data-unconfirmed-downgrade]").is_visible()
        await p.click("[data-confirm]")
        await p.check("#ailCfmCheck")
        await p.click("#ailCfmOk")
        await p.wait_for_timeout(200)
        await p.evaluate("window.__AIVAULT_AI_LAWYER__.wave4.renderDocOptions()")
        await p.select_option("#ailRedflagDoc", doc_id)
        await p.click("#ailRedflagScan")
        w4["confirmed_tier"] = await p.evaluate("window.__AIVAULT_AI_LAWYER__.docs.documents.map(d=>d.evidenceTier)")
        w4["confirmed_downgrade_count"] = await p.locator("[data-unconfirmed-downgrade]").count()
        w4["confirmed_hits"] = await p.eval_on_selector_all("#ailRedflagResult li[data-rule-id]", "els => els.map(e => e.dataset.ruleId)")
    await p.select_option("#ailRedflagDoc", "__manual__")
    await p.fill("#ailRedflagManual", "契約期滿自動續約。")
    await p.click("#ailRedflagScan")
    w4["manual_downgrade_visible"] = await p.locator("[data-unconfirmed-downgrade]").is_visible()
    w4["manual_hits"] = await p.eval_on_selector_all("#ailRedflagResult li[data-rule-id]", "els => els.map(e => e.dataset.ruleId)")
    badges = await p.evaluate("""(() => { const r = document.getElementById('ailRedflagResult'); return { rule: r.querySelectorAll('[data-rule-only]').length, ai: r.querySelectorAll('.ail-origin-badge[data-origin="AI_INFERENCE"]').length, rr: r.querySelectorAll('.ail-vbadge[data-status="REQUIRES REVIEW"]').length, confirmed: r.querySelectorAll('.ail-vbadge[data-status="CONFIRMED"]').length, items: r.querySelectorAll('li[data-rule-id]').length }; })()""")
    w4["manual_badges"] = badges
    w4["badges_ok"] = badges["rule"] >= 1 and badges["ai"] >= 1 and badges["rr"] >= 1 and badges["confirmed"] == 0
    w4["excerpt_and_revision"] = await p.locator("#ailRedflagResult [data-excerpt]").count() > 0 and await p.locator("#ailRedflagResult [data-revision]").count() > 0

    # timeline alerts
    w4["alert_bar_position_ok"] = await p.evaluate("""(() => { const h = [...document.querySelectorAll('h3')].find(x => x.textContent.trim() === '案件時間軸'); const bar = document.getElementById('ailTimelineAlerts'); const form = document.getElementById('ailTimelineForm'); return !!(h && bar && form) && (h.compareDocumentPosition(bar) & 4) !== 0 && (bar.compareDocumentPosition(form) & 4) !== 0; })()""")
    await p.fill("#ailTlDate", "2025-01-10"); await p.fill("#ailTlTitle", "對方付款"); await p.click("#ailTimelineForm button[type=submit]")
    await p.fill("#ailTlDate", "2025-01-10"); await p.fill("#ailTlTitle", "對方未付款"); await p.click("#ailTimelineForm button[type=submit]")
    await p.wait_for_timeout(200)
    # urgent period via TW card: appeal 20 days from service, baseline today
    await p.select_option("#ailTwRule", "civil_appeal_20d")
    import datetime
    svc = (datetime.date.today() - datetime.timedelta(days=5)).isoformat()
    await p.fill('#ailTwDates input[data-start-key="service_date"]', svc)
    await p.evaluate("window.__AIVAULT_AI_LAWYER__.wave4.refreshAlerts()")
    await p.wait_for_timeout(200)
    w4["alert_kinds"] = await p.eval_on_selector_all("#ailTimelineAlerts li[data-issue-kind]", "els => els.map(e => e.dataset.issueKind)")
    w4["urgent_count"] = await p.locator("#ailTimelineAlerts li[data-urgent]").count()
    w4["same_day_detected"] = "same_day_factual_contradiction" in w4["alert_kinds"]
    await p.evaluate("document.querySelectorAll('details.ail-round').forEach(d => d.open = false)")
    await p.click("#ailJumpRound4")
    await p.wait_for_timeout(600)
    w4["round4_open_after_jump"] = await p.locator("details.ail-round[data-round='4']").evaluate("el => el.open")
    w4["jump_label"] = await p.locator("#ailJumpRound4").inner_text()

    # drill
    roles = {}
    for rid in ["judge", "prosecutor", "mediator", "opposing_counsel"]:
        await p.click('[data-drill-role="' + rid + '"]')
        roles[rid] = {"label": await p.locator('[data-drill-role="' + rid + '"]').inner_text(), "questions": await p.locator("#ailDrillQuestions fieldset[data-drill-q]").count(), "active": await p.get_attribute('[data-drill-role="' + rid + '"]', "aria-pressed")}
    w4["drill_roles"] = roles
    w4["drill_roles_ok"] = [v["label"] for v in roles.values()] == ["法官", "檢察官", "調解委員", "對造律師"] and all(v["questions"] >= 1 and v["active"] == "true" for v in roles.values())
    w4["perjury_warning"] = "不得作偽證" in await p.locator("[data-perjury-warning]").inner_text()
    w4["admission_warning"] = "訴訟上自認風險" in await p.locator("[data-admission-warning]").inner_text()
    await p.fill('[data-drill-answer]', "演練回答")
    await p.click("#ailDrillSave")
    w4["drill_saved"] = "已儲存" in await p.locator("#ailDrillStatus").inner_text()

    # court fee
    await p.select_option("#ailJurisdiction", "TW")
    await p.select_option("#ailFeeType", "civil_first_property")
    await p.fill("#ailFeeAmount", "150000")
    w4["fee_150000"] = await p.locator("[data-fee-result]").inner_text()
    w4["fee_breakdown_rows"] = await p.locator("[data-fee-breakdown] li").count()
    await p.select_option("#ailFeeType", "appeal_property")
    w4["fee_appeal_150000"] = await p.locator("[data-fee-result]").inner_text()
    w4["fee_disclaimer"] = "僅供參考，實際金額以司法院最新標準與法院裁定為準" in await p.locator("[data-fee-disclaimer]").inner_text()
    fee_lock = {}
    for j in ["US", "JP", "EU", "SG"]:
        await p.select_option("#ailJurisdiction", j)
        fee_lock[j] = {"locked_msg": await p.locator("[data-fee-locked]").count(), "type_disabled": await p.evaluate("document.getElementById('ailFeeType').disabled"), "amount_disabled": await p.evaluate("document.getElementById('ailFeeAmount').disabled"), "disclaimer": await p.locator("[data-fee-disclaimer]").count()}
    w4["fee_lock"] = fee_lock
    w4["fee_lock_ok"] = all(v["locked_msg"] == 1 and v["type_disabled"] and v["amount_disabled"] and v["disclaimer"] == 1 for v in fee_lock.values())
    await p.select_option("#ailJurisdiction", "TW")
    w4["fee_unlocked_back"] = await p.locator("[data-fee-result]").count() == 1 and not await p.evaluate("document.getElementById('ailFeeType').disabled")
    w4["overflow_after_wave4"] = await p.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")
    res["checks"]["wave4"] = w4
    w4["console_errors"] = len([e for e in res["errors"] if e.startswith("console:")])
    w4["page_errors"] = len([e for e in res["errors"] if e.startswith("pageerror:")])
    w4["zero_console_and_page_errors"] = w4["console_errors"] == 0 and w4["page_errors"] == 0

    # ---------------- Wave 5 ----------------
    w5 = {}
    await p.select_option("#ailJurisdiction", "TW")
    # exports for 5 document types
    exp5 = {}
    types5 = await p.eval_on_selector_all(".ail-doc-type", "els => els.map(e => e.textContent)")
    for t in types5:
        await p.click('.ail-doc-type:text-is("' + t + '")')
        for fmt, btn in [("txt", "#ailExportTxt"), ("md", "#ailExportMd")]:
            async with p.expect_download(timeout=10000) as dl:
                await p.click(btn)
            d = await dl.value
            path = os.path.join(tempfile.gettempdir(), "w5-" + d.suggested_filename)
            await d.save_as(path)
            txt = open(path, encoding="utf-8").read()
            exp5[t + "." + fmt] = ("引用查證附錄" in txt and "citation_id | 引用 | origin_type | verification_status | 標示" in txt
                                   and "待補填欄位清單" in txt and "[待補填] ph-" in txt and "非持牌律師" in txt and "模型執行狀態：" in txt and "法域：TW" in txt)
    w5["exports"] = exp5
    w5["exports_all_ok"] = len(exp5) == 10 and all(exp5.values())
    await p.evaluate("window.print = () => { window.__printed5 = document.getElementById('ailPrintArea').innerHTML; }")
    await p.click("#ailExportPrint")
    pr = await p.evaluate("window.__printed5 || ''")
    w5["print_appendix"] = "引用查證附錄" in pr and "待補填欄位清單" in pr and "data-jurisdiction-disclaimer" in pr
    w5["preview_appendix"] = await p.locator("#ailDocPreview [data-export-appendix]").count() == 1
    w5["preview_checklist_items"] = await p.locator("#ailDocPreview [data-placeholder-checklist] li").count()

    # jurisdiction disclaimers
    jur5 = {}
    snippets = {"TW": "本內容為 AI 輔助之法律分析草稿", "US": "not legal advice from a licensed attorney", "JP": "弁護士による法律意見ではなく", "EU": "Laws differ between EU Member States", "SG": "advocate and solicitor admitted in Singapore"}
    for j, snip in snippets.items():
        await p.select_option("#ailJurisdiction", j)
        await p.wait_for_timeout(150)
        jur5[j] = {
            "badge": await p.get_attribute("#ailHeaderJurisdictionBadge", "data-jurisdiction-badge"),
            "header": snip in await p.locator("#ailHeaderJurisdictionDisclaimer").inner_text(),
            "documents": snip in await p.locator("#ailDocJurisdictionDisclaimer").inner_text(),
            "preview": ('data-jurisdiction-disclaimer="' + j + '"') in await p.locator("#ailDocPreview").inner_html(),
            "hearing": snip in await p.locator("#ailDrillJurisdictionDisclaimer").inner_text(),
            "hearing_non_tw_warning": await p.locator("[data-drill-non-tw-warning]").count(),
            "tw_period_locked": await p.evaluate("document.getElementById('ailTwRule').disabled"),
            "fee_locked": await p.evaluate("document.getElementById('ailFeeType').disabled"),
        }
    w5["jurisdictions"] = jur5
    w5["jurisdictions_ok"] = all(v["badge"] == j and v["header"] and v["documents"] and v["preview"] and v["hearing"]
                                 and (v["hearing_non_tw_warning"] == (0 if j == "TW" else 1))
                                 and v["tw_period_locked"] == (j != "TW") and v["fee_locked"] == (j != "TW") for j, v in jur5.items())
    await p.select_option("#ailJurisdiction", "SG")
    async with p.expect_download(timeout=10000) as dl:
        await p.click("#ailExportMd")
    d = await dl.value
    path = os.path.join(tempfile.gettempdir(), "w5-sg-" + d.suggested_filename)
    await d.save_as(path)
    sg = open(path, encoding="utf-8").read()
    w5["sg_export_disclaimer"] = "法域：SG（新加坡）" in sg and "advocate and solicitor admitted in Singapore" in sg
    await p.select_option("#ailJurisdiction", "TW")

    # privacy export
    async with p.expect_download(timeout=10000) as dl:
        await p.click("#ailPrivacyExport")
    d = await dl.value
    path = os.path.join(tempfile.gettempdir(), "w5-" + vp["name"] + "-" + d.suggested_filename)
    await d.save_as(path)
    arc = json.load(open(path, encoding="utf-8"))
    w5["archive"] = {"keys_ok": all(k in arc for k in ["case_metadata", "intake", "facts", "timeline", "evidence_records", "citations", "adversarial_rounds", "provenance_manifest", "manifest_sha256", "exported_at"]),
                     "manifest_version": arc["provenance_manifest"]["manifest_version"], "manifest_sha_len": len(arc["manifest_sha256"]),
                     "timeline_items": len(arc["timeline"]), "rounds": len(arc["adversarial_rounds"]), "local_only": arc["online_database_writes"] == 0 and "沒有寫入任何線上資料庫" in arc["local_archive_notice"]}
    w5["archive_ok"] = w5["archive"]["keys_ok"] and w5["archive"]["manifest_version"] == "provenance-manifest-v1" and w5["archive"]["manifest_sha_len"] == 64 and w5["archive"]["timeline_items"] > 0 and w5["archive"]["local_only"]
    w5["privacy_status"] = "manifest_sha256" in await p.locator("#ailPrivacyStatus").inner_text()

    # ---------------- Wave 6 ----------------
    w6 = {}
    await p.select_option("#ailJurisdiction", "TW")
    brief6 = "被告否認於2024年1月2日收到存證信函。\n原告依民法第184條請求新臺幣50萬元。\n臺灣臺北地方法院113年度訴字第123號判決可參。"
    await p.select_option("#ailOppSource", "pasted")
    await p.select_option("#ailOppType", "answer")
    await p.fill("#ailOppText", brief6)
    await p.click("#ailOppAnalyze")
    await p.wait_for_timeout(200)
    w6["pasted_origin"] = await p.get_attribute("#ailOppResult [data-opp-origin]", "data-opp-origin")
    w6["pasted_downgrade_notice"] = await p.locator("[data-opp-downgrade]").is_visible()
    w6["claims"] = await p.locator("[data-opp-claims] li").count()
    w6["claims_all_client_statement"] = await p.locator('[data-opp-claims] li[data-origin="CLIENT_STATEMENT"]').count() == w6["claims"]
    auths = await p.eval_on_selector_all("[data-opp-authorities] li", "els => els.map(e => ({kind: e.dataset.kind, text: e.innerText, status: e.querySelector('[data-status]').dataset.status, tone: e.querySelector('[data-status]').dataset.tone}))")
    w6["authorities"] = auths
    w6["authorities_ok"] = len(auths) >= 2 and all(a["status"] == "NOT VERIFIED" for a in auths) and any(a["kind"] == "statute" and a["tone"] == "red" for a in auths) and any(a["kind"] == "court_case_number" and a["tone"] == "yellow" for a in auths)
    w6["confirmed_badges_in_result"] = await p.locator('#ailOppResult [data-status="CONFIRMED"]').count()
    w6["conflict_kinds"] = await p.eval_on_selector_all("[data-opp-conflicts] li", "els => els.map(e => e.dataset.conflictKind)")
    w6["conflicts_ok"] = "date_not_in_our_timeline" in w6["conflict_kinds"]
    reb = await p.eval_on_selector_all("[data-opp-rebuttals] li, [data-opp-supplemental] li", "els => els.map(e => [...e.querySelectorAll('[data-badge]')].map(b => b.dataset.badge))")
    w6["rebuttal_and_checklist_items"] = len(reb)
    w6["rebuttal_tags_ok"] = len(reb) > 0 and all(all(t in b for t in ["RULE_ONLY", "AI_INFERENCE", "REQUIRES REVIEW"]) for b in reb)
    res_text = await p.locator("#ailOppResult").inner_text()
    w6["no_win_rate"] = await p.locator("[data-no-win-rate]").is_visible() and "無勝訴率" in res_text and not re.search(r"\d+(\.\d+)?\s*%", res_text)
    # document import: OCR_RESULT -> downgraded; confirmed -> DOCUMENT_RECORD
    if PDF:
        await p.select_option("#ailOppSource", "document")
        opts = await p.eval_on_selector_all("#ailOppDoc option", "els => els.filter(o => o.value && !o.disabled).map(o => o.value)")
        w6["doc_options"] = len(opts)
        if opts:
            await p.select_option("#ailOppDoc", opts[0])
            tier = await p.evaluate("window.__AIVAULT_AI_LAWYER__.docs.documents[0].evidenceTier")
            if tier == "CONFIRMED_EVIDENCE":
                await p.click("#ailEvidenceLedger [data-ledger-undo]")
                await p.wait_for_timeout(200)
                tier = await p.evaluate("window.__AIVAULT_AI_LAWYER__.docs.documents[0].evidenceTier")
            await p.select_option("#ailOppDoc", opts[0])
            await p.click("#ailOppAnalyze")
            await p.wait_for_timeout(200)
            w6["doc_tier_before"] = tier
            w6["doc_unconfirmed_origin"] = await p.get_attribute("#ailOppResult [data-opp-origin]", "data-opp-origin")
            w6["doc_unconfirmed_downgrade"] = await p.locator("[data-opp-downgrade]").is_visible()
            await p.click("[data-confirm]")
            await p.wait_for_timeout(200)
            await p.check("#ailCfmCheck")
            await p.click("#ailCfmOk")
            await p.wait_for_timeout(200)
            w6["doc_tier_confirmed"] = await p.evaluate("window.__AIVAULT_AI_LAWYER__.docs.documents[0].evidenceTier")
            await p.select_option("#ailOppDoc", opts[0])
            await p.click("#ailOppAnalyze")
            await p.wait_for_timeout(200)
            w6["doc_confirmed_origin"] = await p.get_attribute("#ailOppResult [data-opp-origin]", "data-opp-origin")
            w6["doc_confirmed_no_downgrade"] = await p.locator("[data-opp-downgrade]").count() == 0
            await p.click("#ailEvidenceLedger [data-ledger-undo]")
            await p.wait_for_timeout(200)
    await p.select_option("#ailOppSource", "pasted")

    # fee card: compulsory execution + provenance
    fee6 = {}
    await p.select_option("#ailFeeType", "compulsory_execution")
    for amt, expect in [("4999", "0"), ("5000", "35"), ("100000", "700")]:  # Wave 8: Bot 03 Wave 19 ceil-to-100 x 0.7
        await p.fill("#ailFeeAmount", amt)
        await p.wait_for_timeout(100)
        fee6["exec_" + amt] = await p.locator("[data-fee-result]").inner_text()
        fee6["exec_" + amt + "_ok"] = (await p.locator("[data-fee-result] strong").inner_text()).replace(",", "") == expect
    prov = await p.locator("#ailFeeProvenance").inner_text()
    fee6["exec_provenance"] = "強制執行法第 28-2 條" in prov and "7de9385aa6c22eaee6eb42d472cb9ee8b69e7eaa01006d22d0771de841ee75d1" in prov and "RULE_ONLY" in prov and "NOT VERIFIED（待公報人工複核）" in prov
    provs = {}
    for t, h in [("civil_first_property", "582a07f3"), ("appeal_property", "fcbceafc"), ("payment_order", "a1944440"), ("mediation_property", "9f6a0ca8"), ("civil_first_non_property", None)]:
        await p.select_option("#ailFeeType", t)
        await p.wait_for_timeout(100)
        txt = await p.locator("#ailFeeProvenance").inner_text()
        provs[t] = (h in txt) if h else ("77-14" in txt)
        provs[t + "_markers"] = "RULE_ONLY" in txt and "NOT VERIFIED（待公報人工複核）" in txt
    fee6["provenance_by_type"] = provs
    fee6["provenance_ok"] = all(provs.values()) and fee6["exec_provenance"]
    await p.select_option("#ailJurisdiction", "JP")
    await p.wait_for_timeout(150)
    fee6["locked_non_tw"] = await p.evaluate("document.getElementById('ailFeeType').disabled") and await p.locator("[data-fee-locked]").count() == 1
    fee6["provenance_hidden_non_tw"] = await p.locator("#ailFeeProvenance").is_hidden()
    await p.select_option("#ailJurisdiction", "TW")
    await p.wait_for_timeout(150)
    fee6["unlocked_back"] = not await p.evaluate("document.getElementById('ailFeeType').disabled")
    w6["fee"] = fee6

    # issue taxonomy
    cats = await p.eval_on_selector_all("#ailIssueCategory option", "els => els.filter(o => o.value).map(o => o.value + '|' + o.textContent)")
    w6["issue_categories"] = cats
    w6["issue_categories_ok"] = len(cats) == 9 and cats[8].startswith("commercial_contract_breach|#9 商事契約／買賣承攬／合資違約")
    await p.select_option("#ailIssueCategory", "commercial_contract_breach")
    tree = await p.locator("#ailIssueTree").inner_text()
    w6["issue_tree_nodes"] = await p.locator("[data-issue-tree] > li").count()
    w6["issue_evidence_items"] = await p.locator("[data-issue-evidence] li").count()
    w6["issue_tree_ok"] = w6["issue_tree_nodes"] == 7 and w6["issue_evidence_items"] == 5 and "違約金過高酌減檢核點" in tree and "RULE_ONLY" in tree
    await p.fill("#ailCaseSummary", "供應商遲延交貨，採購單約定違約金")
    await p.click("#ailIssueSuggest")
    w6["issue_suggest"] = await p.locator("#ailIssueSuggestStatus").inner_text()

    w6["overflow_after_wave6"] = await p.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")
    w6["console_errors"] = len([e for e in res["errors"] if e.startswith("console:")])
    w6["page_errors"] = len([e for e in res["errors"] if e.startswith("pageerror:")])
    res["checks"]["wave6"] = w6

    # ---------------- Wave 7 ----------------
    w7 = {}
    await p.select_option("#ailJurisdiction", "TW")
    per7 = {}
    for rule, key in [("civil_general_15y", "c7861e08"), ("civil_periodic_5y", "8aff67f8"), ("civil_short_2y", "e09c0077"), ("civil_tort_2y_10y", "8aeb25a5"), ("civil_appeal_20d", "a3fde28f"), ("payment_order_objection_20d", "e94a7898"), ("criminal_complaint_6m", "3c97d78e"), ("criminal_appeal_20d", "53440837"), ("admin_appeal_30d", "d01e2d57"), ("admin_litigation_2m", "4089587e")]:
        await p.select_option("#ailTwRule", rule)
        await p.wait_for_timeout(80)
        txt = await p.locator("#ailTwPeriodProvenance").inner_text()
        full = await p.eval_on_selector_all("#ailTwPeriodProvenance [data-sha256]", "els => els.map(e => e.dataset.sha256)")
        per7[rule] = len(full) == 1 and full[0].startswith(key) and len(full[0]) == 64 and "RULE_ONLY" in txt and "NOT VERIFIED（待公報人工複核）" in txt
    await p.select_option("#ailTwRule", "interlocutory_appeal_10d")
    await p.wait_for_timeout(80)
    ptxt = await p.locator("#ailTwPeriodProvenance").inner_text()
    itxt_shas = await p.eval_on_selector_all("#ailTwPeriodProvenance [data-sha256]", "els => els.map(e => e.dataset.sha256)")
    per7["interlocutory_12_of_12"] = "PENDING" not in ptxt and "民事訴訟法第 487 條" in ptxt and "刑事訴訟法第 406 條" in ptxt and itxt_shas == ["a6e672811e90223611154e4d1103ec34e54a6d065992430310ebdda22f41f050", "eb9424e5217ad22acf4af39bb6188821bed08ae46c8fc098b26b320501deaf48"] and "NOT VERIFIED（待公報人工複核）" in ptxt and "e4f197d8c5241a39d0f958e65541774e3c0618009b2c07516b1a912a00d01ef2" in ptxt
    w7["period_provenance"] = per7
    w7["period_provenance_ok"] = all(per7.values())
    w7["period_copy_buttons"] = await p.locator("#ailTwPeriodProvenance [data-copy-sha]").count()
    await p.select_option("#ailJurisdiction", "JP")
    await p.wait_for_timeout(150)
    w7["period_provenance_locked_non_tw"] = await p.get_attribute("#ailTwPeriodProvenance", "data-locked") == "true" and await p.locator("#ailTwPeriodProvenance [data-sha256]").count() == 0
    await p.select_option("#ailJurisdiction", "TW")
    await p.wait_for_timeout(150)
    w7["period_provenance_unlocked_back"] = await p.get_attribute("#ailTwPeriodProvenance", "data-locked") == "false"

    # demo bar
    w7["demo_bar_visible"] = await p.locator("#ailDemoBar").is_visible()
    w7["demo_label"] = "範例資料（虛構，非真實判例）" in await p.locator("#ailDemoBar").inner_text()
    w7["demo_buttons"] = await p.locator("[data-demo-case]").count()
    w7["demo_button_min_height"] = await p.eval_on_selector_all("[data-demo-case], #ailDemoReset", "els => Math.min(...els.map(e => e.getBoundingClientRect().height))")
    demos = {}
    for did, cat in [("labor_unpaid_wages", "labor_severance_overtime"), ("lease_deposit", "lease_deposit_repair"), ("commercial_contract_breach", "commercial_contract_breach")]:
        await p.click('[data-demo-case="' + did + '"]')
        await p.wait_for_timeout(300)
        d = {}
        d["summary_labelled"] = "範例資料（虛構，非真實判例）" in await p.input_value("#ailCaseSummary")
        d["facts_labelled"] = await p.locator("#ailDemoFacts [data-demo-label]").count() == 1
        d["facts"] = await p.locator("[data-demo-facts] li").count()
        d["timeline"] = await p.locator("#ailTimeline li[data-tl]").count()
        d["alert_count"] = int(await p.get_attribute("#ailTimelineAlerts", "data-alert-count") or "0")
        d["urgent"] = await p.locator("#ailTimelineAlerts li[data-urgent]").count()
        d["redflag_hits"] = await p.locator("#ailRedflagResult li[data-rule-id]").count()
        d["redflag_downgraded"] = await p.locator("#ailRedflagResult [data-unconfirmed-downgrade]").count() == 1
        d["opp_claims"] = await p.locator("[data-opp-claims] li").count()
        d["opp_origin"] = await p.get_attribute("#ailOppResult [data-opp-origin]", "data-opp-origin")
        d["opp_conflicts"] = await p.locator("[data-opp-conflicts] li").count()
        d["opp_no_win_rate"] = await p.locator("[data-no-win-rate]").count() == 1
        d["category"] = await p.input_value("#ailIssueCategory")
        d["category_ok"] = d["category"] == cat
        d["tw_rule"] = await p.input_value("#ailTwRule")
        d["tw_dates"] = await p.eval_on_selector_all("#ailTwDates input", "els => els.map(e => e.value)")
        d["fee_type"] = await p.input_value("#ailFeeType")
        d["fee_amount"] = await p.input_value("#ailFeeAmount")
        d["fee_result"] = await p.locator("[data-fee-result]").count() == 1
        d["doc_preview_has_summary"] = "範例資料（虛構，非真實判例）" in await p.locator("#ailDocPreview").inner_text()
        confirmed = await p.locator('#ailDemoFacts [data-status="CONFIRMED"], #ailOppResult [data-status="CONFIRMED"], #ailRedflagResult [data-status="CONFIRMED"], #ailTimeline .ail-vbadge[data-status="CONFIRMED"]').count()
        d["confirmed_badges"] = confirmed
        d["ok"] = d["summary_labelled"] and d["facts_labelled"] and d["facts"] >= 3 and d["timeline"] >= 4 and d["alert_count"] >= 1 and d["urgent"] >= 1 and d["redflag_hits"] >= 1 and d["redflag_downgraded"] and d["opp_claims"] >= 1 and d["opp_origin"] == "CLIENT_STATEMENT" and d["opp_conflicts"] >= 1 and d["opp_no_win_rate"] and d["category_ok"] and all(d["tw_dates"]) and d["fee_result"] and confirmed == 0
        demos[did] = d
    w7["demos"] = demos
    w7["demos_ok"] = all(d["ok"] for d in demos.values())
    w7["overflow_after_demo"] = await p.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")
    disc_before = await p.locator("#ailHeaderJurisdictionDisclaimer").inner_text()
    await p.click("#ailDemoReset")
    await p.wait_for_timeout(300)
    rs = {}
    rs["summary_empty"] = await p.input_value("#ailCaseSummary") == ""
    rs["timeline_empty"] = await p.locator("#ailTimeline li[data-tl]").count() == 0
    rs["facts_hidden"] = await p.locator("#ailDemoFacts").is_hidden()
    rs["opp_text_empty"] = await p.input_value("#ailOppText") == ""
    rs["opp_result_hidden"] = await p.locator("#ailOppResult").is_hidden()
    rs["redflag_manual_empty"] = await p.input_value("#ailRedflagManual") == ""
    rs["redflag_reset"] = "尚未掃描" in await p.locator("#ailRedflagResult").inner_text()
    rs["category_empty"] = await p.input_value("#ailIssueCategory") == ""
    rs["fee_amount_empty"] = await p.input_value("#ailFeeAmount") == ""
    rs["active_banner_hidden"] = await p.locator("#ailDemoActive").is_hidden()
    rs["status"] = await p.locator("#ailDemoStatus").inner_text()
    rs["disclaimer_kept"] = (await p.locator("#ailHeaderJurisdictionDisclaimer").inner_text()) == disc_before and len(disc_before) > 0
    rs["disclosure_kept"] = len(await p.locator("#ailDisclosureBanner").inner_text()) > 0
    w7["reset"] = rs
    w7["reset_ok"] = all(v for k, v in rs.items() if k != "status") and "已清空重來" in rs["status"]
    w7["overflow_after_wave7"] = await p.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")
    w7["console_errors"] = len([e for e in res["errors"] if e.startswith("console:")])
    w7["page_errors"] = len([e for e in res["errors"] if e.startswith("pageerror:")])
    res["checks"]["wave7"] = w7

    # ---------------- Wave 8 ----------------
    w8 = {}
    fees8 = {}
    for ftype in ["compulsory_execution", "civil_first_property", "appeal_property"]:
        await p.select_option("#ailFeeType", ftype)
        for amt in ["4999", "5000", "5001", "5050", "5100", "100001", "1000000"]:
            await p.fill("#ailFeeAmount", amt)
            await p.wait_for_timeout(80)
            fees8[ftype + "_" + amt] = (await p.locator("[data-fee-result] strong").inner_text()).replace(",", "")
    expected8 = {"compulsory_execution": ["0", "35", "35.7", "35.7", "35.7", "700.7", "7000"],
                 "civil_first_property": ["1000", "1000", "1000", "1000", "1000", "1100", "10000"],
                 "appeal_property": ["1500", "1500", "1500", "1500", "1500", "1650", "15000"]}
    for ftype, vals in expected8.items():
        for amt, exp in zip(["4999", "5000", "5001", "5050", "5100", "100001", "1000000"], vals):
            w8["fee_" + ftype + "_" + amt] = fees8[ftype + "_" + amt] == exp
    w8["fees_shown"] = fees8
    w8["fees_ok"] = all(v for k, v in w8.items() if k.startswith("fee_") and k != "fees_shown")
    await p.select_option("#ailTwRule", "interlocutory_appeal_10d")
    await p.wait_for_timeout(100)
    p8 = await p.locator("#ailTwPeriodProvenance").inner_text()
    w8["period_12_of_12"] = await p.locator("#ailTwPeriodProvenance [data-sha256]").count() == 2 and "PENDING" not in p8 and "NOT VERIFIED（待公報人工複核）" in p8
    demo_dates = {}
    for did in ["labor_unpaid_wages", "lease_deposit", "commercial_contract_breach"]:
        await p.click('[data-demo-case="' + did + '"]')
        await p.wait_for_timeout(300)
        demo_dates[did] = {"dates": await p.eval_on_selector_all("#ailTwDates input", "els => els.map(e => e.value)"), "urgent": await p.locator("#ailTimelineAlerts li[data-urgent]").count()}
    w8["demo_dates"] = demo_dates
    w8["demo_urgent_ok"] = all(v["urgent"] >= 1 and all(v["dates"]) for v in demo_dates.values())
    await p.click("#ailDemoReset")
    await p.wait_for_timeout(200)
    w8["overflow_after_wave8"] = await p.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")
    w8["console_errors"] = len([e for e in res["errors"] if e.startswith("console:")])
    w8["page_errors"] = len([e for e in res["errors"] if e.startswith("pageerror:")])
    res["checks"]["wave8"] = w8

    # 2-step purge
    tl_before = await p.locator("#ailTimeline li[data-tl]").count()
    w5["purge_panel_hidden_initially"] = await p.locator("#ailPurgePanel").is_hidden()
    await p.click("#ailPurgeStart")
    w5["purge_panel_open"] = await p.locator("#ailPurgePanel").is_visible()
    w5["final_disabled_initially"] = await p.evaluate("document.getElementById('ailPurgeFinal').disabled")
    await p.check("#ailPurgeCheck")
    w5["final_disabled_checkbox_only"] = await p.evaluate("document.getElementById('ailPurgeFinal').disabled")
    await p.fill("#ailPurgePhrase", "清除")
    w5["final_disabled_wrong_phrase"] = await p.evaluate("document.getElementById('ailPurgeFinal').disabled")
    await p.fill("#ailPurgePhrase", "清除本案本機暫存")
    w5["final_enabled_after_step2"] = not await p.evaluate("document.getElementById('ailPurgeFinal').disabled")
    await p.evaluate("sessionStorage.setItem('aivault.aiLawyer.consent', sessionStorage.getItem('aivault.aiLawyer.consent') || '')")
    async with p.expect_navigation(wait_until="domcontentloaded", timeout=15000):
        await p.click("#ailPurgeFinal")
    await p.wait_for_timeout(1500)
    w5["timeline_before_purge"] = tl_before
    w5["timeline_after_purge"] = await p.locator("#ailTimeline li[data-tl]").count()
    w5["timeline_storage_cleared"] = await p.evaluate("sessionStorage.getItem('aivault.ai-lawyer.timeline.v1') === null || sessionStorage.getItem('aivault.ai-lawyer.timeline.v1') === '[]'")
    w5["facts_storage_cleared"] = await p.evaluate("sessionStorage.getItem('aivault.ai-lawyer.wave3.facts.v1') === null")
    w5["purge_audit_notice"] = await p.locator("#ailPurgeAudit").inner_text()
    w5["purge_audit_ok"] = "已清除本案本機暫存" in w5["purge_audit_notice"] and "沒有寫入或刪除任何線上資料庫" in w5["purge_audit_notice"]
    w5["overflow_after_wave5"] = await p.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")
    w5["console_errors"] = len([e for e in res["errors"] if e.startswith("console:")])
    w5["page_errors"] = len([e for e in res["errors"] if e.startswith("pageerror:")])
    res["checks"]["wave5"] = w5

    res["checks"]["overflow_after_interactions"] = await p.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")
    await p.screenshot(path="/workspace/bot04-check/wave2-" + vp["name"] + ".png", full_page=True)
    await ctx.close()

    # permission denied (separate context with mocked getUserMedia rejections)
    perm = {}
    for err in ["NotAllowedError", "NotFoundError", "NotReadableError", "OverconstrainedError"]:
        c2 = await b.new_context(viewport={"width": vp["width"], "height": vp["height"]})
        c2.set_default_timeout(15000)
        await c2.add_init_script("""
          const mk = () => { const e = new Error('mock'); e.name = '%s'; return Promise.reject(e); };
          if (navigator.mediaDevices) { navigator.mediaDevices.getUserMedia = mk; }
        """ % err)
        pg = await c2.new_page()
        pg.on("dialog", lambda d: d.accept())
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        await pg.goto(BASE, wait_until="domcontentloaded")
        await pg.wait_for_timeout(1200)
        await pg.click("[data-ail-consent-open]")
        await pg.check("[data-ail-consent-check]")
        await pg.click("[data-ail-consent-accept]")
        await pg.wait_for_timeout(300)
        await pg.click("#ailStartVoice")
        await pg.wait_for_timeout(3000)  # audio unlock is bounded to 1.5s before mic request
        mic = await pg.evaluate("(() => { const e = document.getElementById('ailMicNotice'); return { hidden: e.hidden, kind: e.dataset.kind, text: e.innerText }; })()")
        await pg.click("#ailOpenCamera")
        await pg.wait_for_timeout(800)
        cam = await pg.evaluate("(() => { const e = document.getElementById('ailCameraNotice'); return { hidden: e.hidden, kind: e.dataset.kind, text: e.innerText, cameraBoxHidden: document.getElementById('ailCameraBox').hidden }; })()")
        perm[err] = {"mic_notice": (not mic["hidden"]) and "文字輸入" in mic["text"], "mic_kind": mic["kind"],
                     "camera_notice": (not cam["hidden"]) and "上傳" in cam["text"], "camera_kind": cam["kind"], "camera_box_hidden": cam["cameraBoxHidden"], "pageerrors": errs}
        await c2.close()
    res["checks"]["permission_denied"] = perm
    res["checks"]["permission_all_ok"] = all(v["mic_notice"] and v["camera_notice"] and not v["pageerrors"] for v in perm.values())
    await b.close()
    return res

async def main():
    out = []
    async with async_playwright() as pw:
        for vp in VIEWPORTS:
            out.append(await run(pw, vp))
    # Explicit live transports must keep probing (multiplexer / direct unchanged).
    probe = {}
    async with async_playwright() as pw2:
        b = await pw2.chromium.launch(timeout=30000)
        for mode in ["multiplexer", "direct"]:
            c = await b.new_context(viewport={"width": 1280, "height": 800})
            c.set_default_timeout(15000)
            pg = await c.new_page()
            reqs = []
            pg.on("request", lambda rq: reqs.append(rq.url))
            await pg.goto(BASE + "?transport=" + mode, wait_until="domcontentloaded")
            await pg.wait_for_timeout(2500)
            info = await pg.evaluate("window.__AIVAULT_AI_LAWYER__.previewTransport")
            probe[mode] = {"preview": info, "health_probe_requests": len([u for u in reqs if "/functions/v1/legal-research" in u or "/api/legal/health" in u])}
            await c.close()
        await b.close()
    # Wave 8: *.github.io host without ?transport= defaults to offline (host mapped to local server).
    gh = {}
    async with async_playwright() as pw3:
        b = await pw3.chromium.launch(timeout=30000, args=["--host-resolver-rules=MAP m9wmtcb782-arch.github.io 127.0.0.1"])
        for label, qs in [("no_param", ""), ("explicit_multiplexer", "?transport=multiplexer")]:
            c = await b.new_context(viewport={"width": 390, "height": 844})
            pg = await c.new_page()
            errs = []
            reqs = []
            pg.on("pageerror", lambda e: errs.append("pageerror: " + str(e)))
            pg.on("console", lambda m: errs.append("console: " + m.text) if m.type == "error" else None)
            pg.on("request", lambda rq: reqs.append(rq.url))
            pg.on("response", lambda rr: errs.append("http " + str(rr.status) + " " + rr.url) if rr.status >= 400 else None)
            pg.on("requestfailed", lambda rq: errs.append("requestfailed: " + rq.url))
            # Wave 9: explicit multiplexer on *.github.io targets the Supabase Edge Function; stub it locally (never call live Supabase).
            async def stub_ok(route):
                await route.fulfill(status=200, content_type="application/json", headers={"access-control-allow-origin": "*"}, body=json.dumps({"ok": True}))
            await pg.route("https://*.supabase.co/**", stub_ok)
            await pg.goto("http://m9wmtcb782-arch.github.io:${PORT}/ai-lawyer.html" + qs, wait_until="domcontentloaded")
            await pg.wait_for_timeout(2500)
            info = await pg.evaluate("window.__AIVAULT_AI_LAWYER__.previewTransport")
            gh[label] = {"hostname": await pg.evaluate("location.hostname"), "preview": info, "errors": errs,
                         "backend_requests": len([u for u in reqs if "/functions/v1/" in u or "/api/legal/" in u]),
                         "backend_urls": [u for u in reqs if "/functions/v1/" in u or "/api/legal/" in u],
                         "mux": await pg.evaluate("window.__AIVAULT_AI_LAWYER__.muxResolution"),
                         "overflow": not await pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")}
            await c.close()
        await b.close()
    gh["ok"] = gh["no_param"]["preview"]["offline"] and not gh["no_param"]["errors"] and gh["no_param"]["backend_requests"] == 0 and not gh["no_param"]["overflow"] and not gh["explicit_multiplexer"]["preview"]["offline"]
    # Wave 9: explicit multiplexer on github.io resolves to Supabase (no github.io/functions 404); default stays offline with 0 calls.
    SUPA = "https://clcddygkaaqqtsbswgdf.supabase.co/functions/v1/legal-research"
    gh["ok"] = gh["ok"] and gh["explicit_multiplexer"]["mux"]["multiplexerEndpoint"] == SUPA and not gh["explicit_multiplexer"]["errors"] \
        and all(u.startswith(SUPA) for u in gh["explicit_multiplexer"]["backend_urls"]) and gh["no_param"]["mux"]["multiplexerEndpoint"] == "/functions/v1/legal-research"
    w9 = {}
    async with async_playwright() as pw4:
        b = await pw4.chromium.launch(timeout=30000, args=["--host-resolver-rules=MAP m9wmtcb782-arch.github.io 127.0.0.1"])
        for vp in VIEWPORTS:
            c = await b.new_context(viewport={"width": vp["width"], "height": vp["height"]})
            c.set_default_timeout(15000)
            pg = await c.new_page()
            errs = []
            sent = []
            pg.on("pageerror", lambda e: errs.append("pageerror: " + str(e)))
            pg.on("console", lambda m: errs.append("console: " + m.text) if m.type == "error" else None)
            async def stub(route):
                rq = route.request
                h = {"access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET, POST, OPTIONS"}
                if rq.method == "OPTIONS":
                    await route.fulfill(status=204, headers=h)
                    return
                if rq.method == "GET":
                    await route.fulfill(status=200, content_type="application/json", headers=h, body=json.dumps({"ok": True}))
                    return
                body = json.loads(rq.post_data or "{}")
                sent.append({"url": rq.url, "headers": rq.headers, "body": body})
                if "opponent-analysis" in rq.url:
                    await route.fulfill(status=401, content_type="application/json", headers=h, body=json.dumps({"ok": False, "error": "UNAUTHORIZED"}))
                else:
                    await route.fulfill(status=429, content_type="application/json", headers=h, body=json.dumps({"ok": False, "error": {"code": "FREE_QUOTA_EXHAUSTED", "message": "免費額度已用完"}, "execution_status": "MODEL_UNAVAILABLE", "fallback_execution_status": "RULE_ONLY"}))
            await pg.route("https://*.supabase.co/**", stub)
            await pg.add_init_script("window.__AIVAULT_AI_LAWYER_AUTH__ = { access_token: 'e2e-runtime-session', anonKey: 'e2e-anon' };")
            await pg.goto("http://m9wmtcb782-arch.github.io:${PORT}/ai-lawyer.html?transport=multiplexer", wait_until="domcontentloaded")
            await pg.wait_for_timeout(1500)
            d = {}
            await pg.fill("#ailCaseSummary", "Wave 9 測試案情")
            await pg.click("#ailAdvLoadStrategy")
            await pg.wait_for_timeout(1200)
            d["adv_status"] = await pg.locator("#ailAdvStatus").inner_text()
            d["adv_quota_notice"] = "免費 AI 額度已用完" in d["adv_status"] and "RULE_ONLY" in d["adv_status"] and "非持牌律師聲明" in d["adv_status"]
            d["adv_error_code"] = await pg.get_attribute("#ailAdvStatus", "data-error-code")
            d["adv_fallback"] = await pg.get_attribute("#ailAdvStatus", "data-fallback-execution-status")
            d["model_state"] = await pg.get_attribute("#ailModelState", "data-state")
            await pg.click("#ailAdvLoadOpponent")
            await pg.wait_for_timeout(1200)
            opp = await pg.locator("#ailAdvStatus").inner_text()
            d["opp_signin_notice"] = "需要登入" in opp
            await pg.click("#ailDocFromBackend")
            await pg.wait_for_timeout(1200)
            doc = await pg.locator("#ailDocStatus").inner_text()
            d["doc_quota_notice"] = "免費 AI 額度已用完" in doc and "結構範本" in doc
            posts = [x for x in sent if x["body"]]
            d["posts"] = len(posts)
            d["case_summary_sent"] = bool(posts) and all((x["body"].get("case") or {}).get("case_summary") == "Wave 9 測試案情" and (x["body"].get("case") or {}).get("summary") == "Wave 9 測試案情" for x in posts)
            d["auth_sent"] = bool(posts) and all(x["headers"].get("authorization") == "Bearer e2e-runtime-session" and x["headers"].get("apikey") == "e2e-anon" for x in posts)
            d["supabase_target"] = bool(posts) and all(x["url"].startswith(SUPA) for x in posts)
            d["disclaimer_visible"] = await pg.locator("#ailDisclosureBanner").is_visible()
            d["overflow_ok"] = await pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")
            # Chromium logs one "Failed to load resource" console line per non-2xx response; those are the stubbed 429/401 under test.
            d["expected_non2xx_resource_logs"] = [e for e in errs if e.startswith("console: Failed to load resource") and ("429" in e or "401" in e)]
            d["errors"] = [e for e in errs if e not in d["expected_non2xx_resource_logs"]]
            errs = d["errors"]
            d["ok"] = d["adv_quota_notice"] and d["adv_error_code"] == "FREE_QUOTA_EXHAUSTED" and d["adv_fallback"] == "RULE_ONLY" and d["model_state"] == "RULE_ONLY" and d["opp_signin_notice"] and d["doc_quota_notice"] and d["case_summary_sent"] and d["auth_sent"] and d["supabase_target"] and d["disclaimer_visible"] and d["overflow_ok"] and not errs
            w9[vp["name"]] = d
            await c.close()
        await b.close()
    w9["ok"] = all(v["ok"] for k, v in w9.items() if k != "ok")
    print(json.dumps({"runs": out, "explicit_transport_probe": probe, "github_io_default": gh, "wave9": w9}, ensure_ascii=False, indent=1))
asyncio.run(main())
`;

const fixture = ["/workspace/bot04-check/mixed.pdf"].find(() => true);
const r = spawnSync("timeout", ["--kill-after=10s", "420s", "python3", "-", fixture], { input: py, encoding: "utf-8", maxBuffer: 50 * 1024 * 1024 });
server.kill();
process.stdout.write(r.stdout || "");
process.stderr.write(r.stderr || "");
process.exit(r.status ?? 1);
