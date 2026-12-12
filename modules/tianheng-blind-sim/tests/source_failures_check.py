
import asyncio, sys, json, re, subprocess, time
from playwright.async_api import async_playwright
URL=sys.argv[1]; OUT=sys.argv[2]
srv=None
if '127.0.0.1' in URL:
    srv=subprocess.Popen([sys.executable,'-m','http.server','18942','--bind','127.0.0.1','--directory',__import__('os').path.join(__import__('os').path.dirname(__import__('os').path.abspath(__file__)),'../../..')],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); time.sleep(1.5)
VIEWS=['home','dash','sandbox','monthly','official','history','issues','g1','g2','g3','g4','g5','g6','g7','g8','console']
async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
        ctx=await b.new_context(**p.devices['iPhone 13']); pg=await ctx.new_page()
        bad=[]; fail=[]; cons=[]
        pg.on('response',lambda r: bad.append([r.status,r.url,r.request.resource_type]) if r.status>=400 else None)
        pg.on('requestfailed',lambda r: fail.append([r.url,str(r.failure)]))
        pg.on('console',lambda m: cons.append([m.type,m.text[:160],(m.location or {}).get('url','')]) if m.type=='error' else None)
        pg.on('pageerror',lambda e: cons.append(['pageerror',str(e)[:200],'']))
        await pg.goto(URL,wait_until='load'); await pg.wait_for_timeout(9000)
        FIND="""(()=>[...document.querySelectorAll('.thbs-fail,[class*=fail],[data-status=BLOCKED],#thbs-failed-sources > *')].filter(e=>e.offsetParent!==null||true).map(e=>({id:e.id||'',cls:e.className.toString().slice(0,40),t:e.innerText.replace(/\\s+/g,' ').slice(0,200)})).filter(x=>x.t))()"""
        out={}
        async def snap(label):
            out[label]=await pg.evaluate(FIND)
            print('==',label,len(out[label]),'個失敗元素'); [print('   ',x['id'],x['cls'][:20],x['t'][:150]) for x in out[label][:8]]
        await snap('載入後')
        await pg.evaluate("window.__siaficShow('console')"); await pg.wait_for_timeout(500)
        await pg.locator('#thbs-btn-import').tap(); await pg.wait_for_timeout(20000); await snap('匯入後')
        await pg.locator('#thbs-btn-run').tap(); await pg.wait_for_function("!!window.__thbsLastReport",timeout=120000); await pg.wait_for_timeout(2000); await snap('執行後')
        for v in VIEWS:
            await pg.evaluate("window.__siaficShow('%s')"%v); await pg.wait_for_timeout(1200)
        await pg.evaluate("document.getElementById('thtm-panel').scrollIntoView()"); await pg.wait_for_timeout(6000); await snap('稅收面板')
        await pg.evaluate("window.__siaficShow('console')"); await pg.locator('#thbs-btn-export-pdf').tap()
        try: await pg.wait_for_selector('#thbs-pdf-status .thbs-pdf-share',timeout=120000)
        except Exception as e: print('pdf not ready')
        await pg.wait_for_timeout(1500); await snap('匯出PDF後')
        print('\nHTTP>=400 (去重):'); seen=set()
        for s,u,t in bad:
            if u in seen: continue
            seen.add(u); print('  ',s,u,t)
        print('requestfailed:'); [print('  ',u,f) for u,f in fail]
        print('console errors:'); [print('  ',c) for c in cons[:20]]
        json.dump({'bad':bad,'fail':fail,'cons':cons,'out':out},open(OUT,'w'),ensure_ascii=False)
        await b.close()
asyncio.run(main())
if srv: srv.terminate()
