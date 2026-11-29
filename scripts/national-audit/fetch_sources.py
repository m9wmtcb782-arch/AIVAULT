#!/usr/bin/env python3
"""下載審計部官方原始檔（不繞過驗證碼）。

audit.gov.tw / auditreport.audit.gov.tw 前置 Imperva/Incapsula 會擋純 curl。
本腳本用一般 Chrome（Playwright）開啟官方首頁，於同網域頁面內以 fetch() 取檔，
等同一般使用者在瀏覽器點下載。若出現驗證碼或仍回傳 Incapsula 頁，記為 BLOCKED，不嘗試繞過。

用法：python3 fetch_sources.py [--year 114 113 ...] [--only ID ...]
輸出：data/national-audit/raw/<filename>，以及 data/national-audit/fetch-log.json
"""
import asyncio, base64, hashlib, json, os, re, sys, datetime
from urllib.parse import urlparse, unquote
from playwright.async_api import async_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
RAW = os.path.join(ROOT, "data/national-audit/raw")
OVERSIZE = os.environ.get("NAD_OVERSIZE_DIR", "/tmp/national-audit-oversize")
LIMIT = 50 * 1024 * 1024
TZ = datetime.timezone(datetime.timedelta(hours=8))
JS = """async (u) => { const r = await fetch(u, {credentials:'include'}); const b = new Uint8Array(await r.arrayBuffer());
 let s=''; const C=0x8000; for(let i=0;i<b.length;i+=C){ s+=String.fromCharCode.apply(null,b.subarray(i,i+C)); }
 return {status:r.status, url:r.url, ct:r.headers.get('content-type'), cd:r.headers.get('content-disposition'), b64:btoa(s)}; }"""

def magic(b):
    if b[:4] == b"%PDF": return "pdf"
    if b[:2] == b"PK":
        if b"mimetypeapplication/vnd.oasis.opendocument.spreadsheet" in b[:200]: return "ods"
        return "zip"
    if b[:4] == b"Rar!": return "rar"
    if b[:1] in (b"{", b"["): return "json"
    return "unknown"

def cli_flags():
    argv = sys.argv[1:]
    years, only = [], None
    i = 0
    while i < len(argv):
        if argv[i] in ("--year", "--years"):
            i += 1
            while i < len(argv) and not argv[i].startswith("--"):
                years.extend([y for y in argv[i].replace("，", ",").split(",") if y])
                i += 1
        elif argv[i] == "--only":
            only = []
            i += 1
            while i < len(argv) and not argv[i].startswith("--"):
                only.append(argv[i]); i += 1
        else:
            i += 1
    return years, only

def launch_chromium(p):
    chrome = os.environ.get("CHROME")
    if chrome and os.path.isfile(chrome):
        return p.chromium.launch(executable_path=chrome, headless=True)
    default = "/usr/bin/google-chrome"
    if os.path.isfile(default):
        return p.chromium.launch(executable_path=default, headless=True)
    return p.chromium.launch(headless=True)

async def main():
    years, only = cli_flags()
    sources = json.load(open(os.path.join(os.path.dirname(__file__), "sources.json")))
    if years:
        sources = [s for s in sources if str(s.get("year") or "") in set(years)]
        if not sources:
            raise SystemExit("沒有符合 --year 的來源：" + ",".join(years))
    logp = os.path.join(ROOT, "data/national-audit/fetch-log.json")
    log = json.load(open(logp)) if os.path.exists(logp) else {}
    os.makedirs(RAW, exist_ok=True)
    async with async_playwright() as p:
        b = await launch_chromium(p)
        ctx = await b.new_context(locale="zh-TW")
        pages = {}
        async def page_for(u):
            host = "{0.scheme}://{0.netloc}/".format(urlparse(u))
            if host not in pages:
                pg = await ctx.new_page()
                await pg.goto(host, wait_until="domcontentloaded", timeout=90000)
                await pg.wait_for_timeout(5000)
                pages[host] = pg
            return pages[host]
        for s in sources:
            if only and s["id"] not in only: continue
            ent = {"id": s["id"], "attempted_at": datetime.datetime.now(TZ).isoformat(timespec="seconds")}
            try:
                url = s.get("url")
                if url is None and "page_attachment" in s:
                    pg = await page_for(s["official_page"])
                    await pg.goto(s["official_page"], wait_until="domcontentloaded", timeout=90000)
                    await pg.wait_for_timeout(3000)
                    hrefs = await pg.eval_on_selector_all("a[href*='Action=downloadfile']", "els=>els.map(e=>[e.href, e.getAttribute('title')||e.innerText.trim()])")
                    url, ent["attachment_title"] = hrefs[s["page_attachment"]]
                pg = await page_for(url)
                op = s.get("official_page")
                if op and urlparse(op).netloc == urlparse(url).netloc and pg.url != op:
                    # 先開官方列表頁（一般使用者點下載的路徑），再於該頁取檔
                    await pg.goto(op, wait_until="domcontentloaded", timeout=90000)
                    await pg.wait_for_timeout(3000)
                r = await pg.evaluate(JS, url)
                body = base64.b64decode(r["b64"])
                ent.update(url=url, http_status=r["status"], content_type=r["ct"], content_disposition=r["cd"], size_bytes=len(body))
                if b"_Incapsula_Resource" in body[:3000] or "captcha" in body[:3000].decode("latin1").lower():
                    ent["status"] = "BLOCKED"; ent["reason"] = "Incapsula/驗證頁回應，未取得原始檔"
                elif r["status"] != 200:
                    ent["status"] = "BLOCKED"; ent["reason"] = f"HTTP {r['status']}"
                else:
                    ent["sha256"] = hashlib.sha256(body).hexdigest()
                    ent["detected_format"] = magic(body)
                    if len(body) > LIMIT:
                        os.makedirs(OVERSIZE, exist_ok=True); path = os.path.join(OVERSIZE, s["filename"]); ent["committed"] = False
                    else:
                        path = os.path.join(RAW, s["filename"]); ent["committed"] = True
                    open(path, "wb").write(body)
                    ent["status"] = "DOWNLOADED"; ent["downloaded_at"] = datetime.datetime.now(TZ).isoformat(timespec="seconds")
            except Exception as e:
                ent["status"] = "FAILED"; ent["reason"] = str(e)[:300]
            log[s["id"]] = ent
            print(json.dumps({k: ent.get(k) for k in ("id","status","http_status","size_bytes","sha256","detected_format","reason")}, ensure_ascii=False))
        await b.close()
    json.dump(log, open(logp, "w"), ensure_ascii=False, indent=1)

asyncio.run(main())
