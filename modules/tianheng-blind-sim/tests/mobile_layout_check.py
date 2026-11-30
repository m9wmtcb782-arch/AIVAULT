"""手機 390px 版面檢查（由 mobile-lists.test.mjs 呼叫）。只讀倉庫檔，不連資料庫。
注入「之後才渲染」的發現卡、研究卡與表格，確認 MutationObserver 會套用；
檢查：不橫向捲動、沒有被擠成一字一行的元素、表格欄寬 ≥ 3 字、清單都轉成卡片。"""
import asyncio, functools, http.server, json, socketserver, sys, threading
from playwright.async_api import async_playwright
ROOT = sys.argv[1]
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), functools.partial(Q, directory=ROOT))
threading.Thread(target=srv.serve_forever, daemon=True).start()
SHA = "ac80d0344d5843152ab66721919a1a14e6b02cc6262d8a7a5e68461a39398f95"
INJECT = """(sha)=>{
 const card='<article class="thbs-issue-card"><h4>114年 中央 歲出 審計調整數 -837,493,195 元</h4><p><span class="thbs-tag official">CONFIRMED</span> 風險：高</p><p>年度：114　機關／科目：中央／歲出</p><p>相關真實數字：決算實現數 2,934,049,435,157 元；審計調整數 -837,493,195 元。</p><p class="thbs-meta">證據來源 SHA-256：'+sha+'</p><div class="thbs-issue-narr">'+'問題所在：114年「中央」科目「歲出」的決算實現數為 2,934,049,435,157 元。'.repeat(6)+'</div></article>';
 document.getElementById('thbs-issues-list').innerHTML=card+card;
 document.getElementById('thbs-ch14-body').innerHTML=card;
 document.getElementById('thbs-research-cards').innerHTML='<div class="thbs-grid"><div class="thbs-card"><h4>研究卡 <span class="thbs-tag official">CONFIRMED</span></h4><p>https://auditreport.audit.gov.tw/Book/Chapter/6392089500041624743869834371a404e6aa6229934a0b601 SHA '+sha+'</p></div></div>';
 document.getElementById('thbs-history').innerHTML='<table class="thbs-table"><thead><tr><th>報告編號</th><th>資料版本</th><th>時間</th><th>SHA-256</th><th>類型</th><th>下載</th></tr></thead><tbody><tr><td>TH-BLIND-7AEAC049C5A6</td><td>db:110,111,112,113,114,115</td><td>2026-11-29T10:34:28.098Z</td><td>'+sha+'</td><td>報告 JSON</td><td><a href="#">下載</a></td></tr></tbody></table>';
}"""
AUDIT = """()=>{
 const W=innerWidth, vis=e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0};
 const out={W,scrollW:document.documentElement.scrollWidth,squeezed:[],narrowCells:[],notConverted:[]};
 for(const e of document.querySelectorAll('body *')){
  if(!vis(e)||/^(SCRIPT|STYLE|svg|path|CANVAS|IMG|INPUT|BR|OPTION)$/i.test(e.tagName))continue;
  const own=[...e.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent.trim()).join('');
  const r=e.getBoundingClientRect(), fs=parseFloat(getComputedStyle(e).fontSize)||12;
  if(own.length>=4&&r.width<fs*3&&r.height>fs*3)out.squeezed.push(e.tagName+'#'+(e.id||'')+' '+own.slice(0,12));
 }
 for(const c of document.querySelectorAll('table td,table th')){
  if(!vis(c))continue; const t=c.innerText.trim(); const fs=parseFloat(getComputedStyle(c).fontSize)||12;
  if(t.length>=4&&c.getBoundingClientRect().width<fs*3)out.narrowCells.push(t.slice(0,12));
 }
 for(const e of document.querySelectorAll('table,.thbs-issue-card,#th-blind-sim .thbs-card'))if(vis(e)&&!e.hasAttribute('data-thm'))out.notConverted.push(e.tagName+'.'+e.className);
 return out}"""
async def main():
    async with async_playwright() as p:
        try: b = await p.webkit.launch(); engine = "webkit"
        except Exception: b = await p.chromium.launch(args=["--no-sandbox"]); engine = "chromium"
        ctx = await b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, has_touch=True)
        pg = await ctx.new_page(); errs = []; pg.on("pageerror", lambda e: errs.append(str(e)[:200]))
        await pg.goto(f"http://127.0.0.1:{srv.server_address[1]}/ai-tax-jarvis-command.html", wait_until="domcontentloaded")
        await pg.evaluate("window.__siaficShow && window.__siaficShow('official')")
        await pg.wait_for_selector("#thbs-official-table table tbody tr", timeout=120000, state="visible")
        await pg.evaluate("window.__siaficShow && window.__siaficShow('monthly')")
        await pg.wait_for_selector("#thbs-monthly-table tbody tr", timeout=60000, state="visible")
        await pg.evaluate("window.__siaficShow && window.__siaficShow('issues')")
        await pg.evaluate(INJECT, SHA); await pg.wait_for_timeout(600)
        r = await pg.evaluate(AUDIT); r["engine"] = engine; r["errors"] = errs
        await pg.click("#thbs-issues-list .thm-toggle"); r["toggle_open"] = await pg.evaluate("document.querySelector('#thbs-issues-list .thbs-issue-card').classList.contains('thm-open')")
        r["sha_short_visible"] = await pg.evaluate("[...document.querySelectorAll('#thbs-issues-list details.thm-short summary')].some(s=>s.offsetWidth>0&&s.textContent.startsWith('ac80d034'))")
        for view in ("dash", "official", "monthly", "issues", "g1"):
            await pg.evaluate("(v)=>window.__siaficShow && window.__siaficShow(v)", view)
            await pg.wait_for_timeout(150)
            sw = await pg.evaluate("document.documentElement.scrollWidth")
            if sw > 390:
                r.setdefault("viewScroll", {})[view] = sw
                r["errors"].append(f"view {view} scrollW {sw}")
        dctx = await b.new_context(viewport={"width": 1366, "height": 900}); dp = await dctx.new_page()
        await dp.goto(f"http://127.0.0.1:{srv.server_address[1]}/ai-tax-jarvis-command.html", wait_until="domcontentloaded")
        await dp.evaluate("window.__siaficShow && window.__siaficShow('issues')")
        await dp.evaluate(INJECT, SHA); await dp.wait_for_timeout(600)
        r["desktop"] = await dp.evaluate("({fullShaVisible:[...document.querySelectorAll('#thbs-issues-list .thm-long')].some(s=>s.offsetWidth>0), shortHidden:[...document.querySelectorAll('.thm-short,.thm-toggle,.thm-morebtn')].every(s=>s.offsetWidth===0)})")
        await dp.evaluate("window.__siaficShow && window.__siaficShow('official')")
        await dp.wait_for_timeout(200)
        r["desktop"]["tableHeadVisible"] = await dp.evaluate("(()=>{const th=document.querySelector('#thbs-official-table thead'); return !!(th && th.offsetHeight>0);})()")
        print(json.dumps(r, ensure_ascii=False)); await b.close()
asyncio.run(main())
