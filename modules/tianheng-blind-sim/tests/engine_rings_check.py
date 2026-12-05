"""12 推理引擎運算負載光圈：WebKit 實機檢查（由 engine-rings.test.mjs 呼叫；也可附輸出資料夾以存截圖）。
資料庫請求（只有 GET／RPC 讀取）由本機假回應取代，列內容取自倉庫已提交的
data/national-audit/parsed/AUDITREPORT-114-CENTRAL-SIMPLE-TABLES.json，所以不連網、不寫資料庫、不花錢。
按月資料與權重檔照常讀倉庫內靜態檔。引擎量測是頁面在真的「執行模擬」之後、用 performance.now() 實測。
用法：python3 engine_rings_check.py ROOT [OUTDIR]"""
import asyncio, functools, http.server, json, re, socketserver, sys, threading
from playwright.async_api import async_playwright
ROOT = sys.argv[1]; OUT = sys.argv[2] if len(sys.argv) > 2 else None
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), functools.partial(Q, directory=ROOT))
threading.Thread(target=srv.serve_forever, daemon=True).start()
PARSED = json.load(open(ROOT + "/data/national-audit/parsed/AUDITREPORT-114-CENTRAL-SIMPLE-TABLES.json", encoding="utf-8"))
DS_ID = "AUDITREPORT-114-CENTRAL-SIMPLE-TABLES"
ROWS = []
for i, r in enumerate(PARSED["records"]):
    ROWS.append({"id": i + 1, "dataset_id": DS_ID, "fiscal_year": r["fiscal_year"], "agency": r["agency"], "account": r["account"],
                 "budget": r.get("budget"), "final_realized": r.get("final_realized"), "audited": r.get("audited"),
                 "audit_adjustment": r.get("audit_adjustment"), "unit": r.get("unit"), "source_sha256": r["source_sha256"], "category": None,
                 "extra": {"doc_kind": PARSED["kind"], "record_index": i, "table_title": PARSED["table_name"], "official_page": PARSED["official_page"]}})
DATASET = {"id": DS_ID, "name": PARSED["table_name"], "fiscal_year": "114", "sha256": PARSED["source_sha256"], "official_url": PARSED["official_url"],
           "official_page": PARSED["official_page"], "downloaded_at": "2026-11-29T22:34:05+00:00", "filename": PARSED["original_filename"], "notes": PARSED["kind"], "agency": PARSED["agency"]}
writes = []
async def handle(route):
    req = route.request; url = req.url
    if req.method not in ("GET", "POST") or (req.method == "POST" and "/rpc/national_audit_fiscal_years" not in url):
        writes.append(req.method + " " + url[:80]); await route.fulfill(status=405, body="blocked by test"); return
    if "/rpc/national_audit_fiscal_years" in url: body = [{"fiscal_year": "114"}]
    elif "national_audit_parsed_rows" in url:
        m = re.match(r"(\d+)-(\d+)", req.headers.get("range", "0-999")); a, b = int(m.group(1)), int(m.group(2)); body = ROWS[a:b + 1]
    elif "national_audit_public_datasets" in url: body = [DATASET]
    else: body = []
    await route.fulfill(status=200, content_type="application/json", body=json.dumps(body))
RING_STATE = """()=>{
 const g=document.getElementById('siafic-engine-grid'); const rings=[...g.querySelectorAll('.eng-ring')];
 return rings.map(e=>({id:+e.dataset.engineId, level:e.dataset.level, load:e.dataset.load===''?null:+e.dataset.load, text:e.querySelector('.num').textContent.trim(), name:e.querySelector('.nm').textContent.trim()}))}"""
LAYOUT = """()=>{
 const W=innerWidth, g=document.getElementById('siafic-engine-grid'), panel=document.getElementById('siafic-engines');
 const rings=[...g.querySelectorAll('.eng-ring')], R=rings.map(e=>e.getBoundingClientRect()), P=panel.getBoundingClientRect();
 const tops=[...new Set(R.map(r=>Math.round(r.top)))].sort((a,b)=>a-b);
 const perRow=tops.map(t=>R.filter(r=>Math.round(r.top)===t).length);
 let overlap=0; for(let i=0;i<R.length;i++)for(let j=i+1;j<R.length;j++){const a=R[i],b=R[j]; if(a.left<b.right-0.5&&b.left<a.right-0.5&&a.top<b.bottom-0.5&&b.top<a.bottom-0.5)overlap++;}
 const outside=R.filter(r=>r.left<P.left-0.5||r.right>P.right+0.5).length;
 const rowBottoms=tops.map(t=>Math.max(...R.filter(r=>Math.round(r.top)===t).map(r=>r.bottom)));
 const gaps=tops.slice(1).map((t,i)=>t-rowBottoms[i]);
 const legend=document.getElementById('siafic-engine-legend').getBoundingClientRect();
 const lastBottom=Math.max(...R.map(r=>r.bottom));
 const dock=document.getElementById('thbs-darkstar-dock').getBoundingClientRect();
 const hid=[...document.querySelectorAll('#siafic-engines *')].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.right>W+0.5}).length;
 return {W, scrollW:document.documentElement.scrollWidth, bodyScrollW:document.body.scrollWidth, count:rings.length, perRow, overlap, outside, maxGap:Math.max(0,...gaps), gridToLegend:legend.top-lastBottom, panelH:P.height, beyondRight:hid};
}"""
async def run(browser, W, H, tag, out):
    ctx = await browser.new_context(viewport={"width": W, "height": H}, device_scale_factor=2 if W < 600 else 1, has_touch=W < 600)
    pg = await ctx.new_page(); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)[:200]))
    await ctx.route("**/rest/v1/**", handle)
    await pg.goto(f"http://127.0.0.1:{srv.server_address[1]}/ai-tax-jarvis-command.html", wait_until="domcontentloaded")
    await pg.wait_for_selector("#siafic-engine-grid .eng-ring", timeout=30000)
    await pg.wait_for_function("document.querySelectorAll('#siafic-engine-defs li').length===12", timeout=30000)
    r = {"tag": tag, "errors": errs}
    r["before"] = await pg.evaluate(RING_STATE)
    r["before_sandbox"] = await pg.evaluate("[...document.querySelectorAll('#engineOrbs .eng-ring')].map(e=>e.dataset.level+'|'+e.querySelector('.num').textContent.trim())")
    r["before_status"] = await pg.inner_text("#siafic-engine-status")
    r["before_layout"] = await pg.evaluate(LAYOUT)
    r["legend"] = await pg.inner_text("#siafic-engine-legend"); r["definition"] = await pg.inner_text("#siafic-engine-def")
    r["before_global"] = await pg.evaluate("window.__thbsEngineLoad || null")
    if OUT:
        await pg.mouse.move(0, 0)
        await pg.locator("#siafic-engines").scroll_into_view_if_needed(); await pg.wait_for_timeout(300)
        await pg.add_style_tag(content="#thbs-darkstar-dock{visibility:hidden!important}")  # 只在擷取元素截圖時隱藏暗星浮動窗，避免蓋住截圖
        await pg.locator("#siafic-engines").screenshot(path=f"{OUT}/{tag}-before-run.png")
        await pg.evaluate("document.querySelectorAll('style').forEach(s=>{if(s.textContent.startsWith('#thbs-darkstar-dock{visibility'))s.remove()})")
        await pg.screenshot(path=f"{OUT}/{tag}-before-run-viewport.png")
    # 真的執行模擬（四種模式各一次）
    await pg.evaluate("window.__siaficShow('console')")
    await pg.wait_for_selector("#thbs-year-picks input", timeout=30000)
    await pg.click("#thbs-btn-import"); await pg.wait_for_function("document.getElementById('thbs-import-status').innerText.includes('已從後端資料庫載入')", timeout=60000)
    r["runs"] = []
    for mode in ["fixed", "mutable", "on_demand", "recall_priority"]:
        await pg.evaluate("window.__siaficShow('monthly')")
        await pg.wait_for_selector("#thbs-monthly-table tbody tr", timeout=60000, state="attached")
        await pg.evaluate("(m)=>{const el=document.querySelector('input[name=thbs-mode][value='+m+']'); el.checked=true; el.dispatchEvent(new Event('change',{bubbles:true}));}", mode)
        await pg.wait_for_function("(m)=>document.getElementById('thbs-mode-status').textContent.startsWith('目前：')", arg=mode, timeout=30000)
        await pg.evaluate("window.__siaficShow('console')")
        prev = await pg.evaluate("window.__thbsEngineLoad")
        await pg.evaluate("window.__thbsEngineLoad=null")
        await pg.click("#thbs-btn-run")
        await pg.wait_for_function("window.__thbsEngineLoad && window.__thbsEngineLoad.measured===true", timeout=60000)
        await pg.evaluate("window.__siaficShow('dash')"); await pg.wait_for_timeout(200)
        g = await pg.evaluate("window.__thbsEngineLoad")
        rings = await pg.evaluate(RING_STATE)
        status = await pg.inner_text("#siafic-engine-status")
        sandbox = await pg.evaluate("[...document.querySelectorAll('#engineOrbs .eng-ring')].map(e=>e.dataset.level+'|'+e.dataset.load)")
        r["runs"].append({"mode": mode, "global": g, "rings": rings, "status": status, "sandbox": sandbox, "layout": await pg.evaluate(LAYOUT)})
        if OUT and mode == "fixed":
            await pg.mouse.move(0, 0)
            await pg.locator("#siafic-engines").scroll_into_view_if_needed(); await pg.wait_for_timeout(300)
            await pg.add_style_tag(content="#thbs-darkstar-dock{visibility:hidden!important}")
            await pg.locator("#siafic-engines").screenshot(path=f"{OUT}/{tag}-after-run.png")
            await pg.evaluate("document.querySelectorAll('style').forEach(s=>{if(s.textContent.startsWith('#thbs-darkstar-dock{visibility'))s.remove()})")
            await pg.screenshot(path=f"{OUT}/{tag}-after-run-viewport.png")
    # 捲到最底：暗星浮動小窗不得蓋住光圈
    await pg.evaluate("window.scrollTo(0, document.body.scrollHeight)"); await pg.wait_for_timeout(200)
    r["dock_overlap"] = await pg.evaluate("""()=>{const d=document.getElementById('thbs-darkstar-dock').getBoundingClientRect();return [...document.querySelectorAll('#siafic-engine-grid .eng-ring,#siafic-engine-legend,#siafic-engine-def,#siafic-engine-status,#siafic-engines details')].filter(e=>{const a=e.getBoundingClientRect();return a.width>0&&a.left<d.right&&d.left<a.right&&a.top<d.bottom&&d.top<a.bottom}).length}""")
    # 失敗路徑：沒匯入就執行 → 舊量測必須被清掉並回到未量測
    await pg.reload(wait_until="domcontentloaded"); await pg.wait_for_selector("#siafic-engine-grid .eng-ring", timeout=30000)
    await pg.evaluate("window.__siaficShow('console')"); await pg.click("#thbs-btn-run"); await pg.wait_for_timeout(800)
    r["no_import_run"] = await pg.evaluate("[...document.querySelectorAll('#siafic-engine-grid .eng-ring')].map(e=>e.dataset.level)")
    r["blocked_writes"] = writes[:]
    await ctx.close(); return r
async def main():
    async with async_playwright() as p:
        b = await p.webkit.launch(); res = {"engine": "webkit"}
        res["desktop"] = await run(b, 1366, 900, "desktop-1366", OUT)
        res["mobile"] = await run(b, 390, 844, "mobile-390", OUT)
        await b.close()
    print(json.dumps(res, ensure_ascii=False))
asyncio.run(main())
