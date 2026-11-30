"""手機 390px：四個導覽鈕（首頁、審計部官方數據、天衡發現問題、模擬控制台）在各捲動位置都不得蓋住內容。
由 mobile-lists.test.mjs 呼叫；也可加 OUTDIR TAG 參數存截圖。只讀倉庫檔，不連資料庫。"""
import asyncio, functools, http.server, json, socketserver, sys, threading
from playwright.async_api import async_playwright
ROOT = sys.argv[1]; OUT = sys.argv[2] if len(sys.argv) > 2 else None; TAG = sys.argv[3] if len(sys.argv) > 3 else "x"
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), functools.partial(Q, directory=ROOT))
threading.Thread(target=srv.serve_forever, daemon=True).start()
IDS = ["thbs-home-link", "thbs-audit-data-jump", "thbs-tianheng-issues-jump", "thbs-sim-console-jump"]
CHECK = """(ids)=>{
 const btns=ids.map(i=>document.getElementById(i)).filter(Boolean);
 const R=btns.map(b=>b.getBoundingClientRect());
 const inBtn=e=>btns.some(b=>b===e||b.contains(e)||e.contains(b));
 const hits=[];
 for(const e of document.querySelectorAll('body *')){
  if(inBtn(e)||(e.closest&&e.closest('#thm-navbar')))continue;
  const own=[...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim());
  if(!own&&!/^(IMG|CANVAS|svg|INPUT|BUTTON|SELECT|TEXTAREA|VIDEO)$/i.test(e.tagName))continue;
  const r=e.getBoundingClientRect(); if(r.width<1||r.height<1||getComputedStyle(e).visibility==='hidden')continue;
  for(const b of R){ if(r.left<b.right-0.5&&r.right>b.left+0.5&&r.top<b.bottom-0.5&&r.bottom>b.top+0.5){hits.push((e.tagName+'#'+(e.id||'')+' '+(e.innerText||'').trim().slice(0,16)));break;} }
 }
 return {scrollY:Math.round(scrollY),buttons:R.map(r=>({x:Math.round(r.left),y:Math.round(r.top),w:Math.round(r.width),h:Math.round(r.height)})),hits:hits.slice(0,10),hitCount:hits.length,scrollW:document.documentElement.scrollWidth}}"""
async def main():
    async with async_playwright() as p:
        try: b = await p.webkit.launch(); engine = "webkit"
        except Exception: b = await p.chromium.launch(args=["--no-sandbox"]); engine = "chromium"
        base = f"http://127.0.0.1:{srv.server_address[1]}/ai-tax-jarvis-command.html"
        ctx = await b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, has_touch=True,
            user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1")
        pg = await ctx.new_page(); errs = []; pg.on("pageerror", lambda e: errs.append(str(e)[:200]))
        await pg.goto(base, wait_until="domcontentloaded")
        await pg.wait_for_selector("#thbs-official-table table tbody tr", timeout=120000)
        await pg.wait_for_timeout(800)
        H = await pg.evaluate("document.documentElement.scrollHeight")
        out = {"engine": engine, "positions": []}
        for name, y in [("top", 0), ("y800", 800), ("y3000", 3000), ("mid", H // 2), ("bottom", H)]:
            await pg.evaluate(f"window.scrollTo(0,{y})"); await pg.wait_for_timeout(250)
            r = await pg.evaluate(CHECK, IDS); r["name"] = name; out["positions"].append(r)
            if OUT and name in ("top", "y3000", "mid"): await pg.screenshot(path=f"{OUT}/{TAG}-390-{name}.png")
        # 每個鈕都還能用：首頁是連結；其餘三個跳到對應區塊
        await pg.evaluate("window.scrollTo(0,0)")
        out["home_href"] = await pg.get_attribute("#thbs-home-link", "href")
        jumps = {}
        for bid, target in [("thbs-audit-data-jump", "thbs-official-data"), ("thbs-tianheng-issues-jump", "thbs-tianheng-issues"), ("thbs-sim-console-jump", "thbs-sim-console")]:
            await pg.evaluate("window.scrollTo(0,0)"); await pg.wait_for_timeout(150)
            await pg.click("#" + bid); await pg.wait_for_timeout(500)
            jumps[bid] = await pg.evaluate(f"(()=>{{const r=document.getElementById('{target}').getBoundingClientRect();return r.top>-5&&r.top<innerHeight}})()")
        out["jumps"] = jumps
        out["errors"] = errs
        print(json.dumps(out, ensure_ascii=False)); await b.close()
asyncio.run(main())
