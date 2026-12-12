
import asyncio, subprocess, sys, time, base64, json
from playwright.async_api import async_playwright
URL = sys.argv[1] if len(sys.argv)>1 else 'http://127.0.0.1:18941/ai-tax-jarvis-command.html'
OUT = sys.argv[2] if len(sys.argv)>2 else '/workspace/samples/e2e'
import os; os.makedirs(OUT, exist_ok=True)
srv=None
if '127.0.0.1' in URL:
    srv = subprocess.Popen([sys.executable,'-m','http.server','18941','--bind','127.0.0.1','--directory',__import__('os').path.join(__import__('os').path.dirname(__import__('os').path.abspath(__file__)),'../../..')],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); time.sleep(1.5)
INIT = """
window.__shareCalls=[];
navigator.canShare = function(d){ return !!(d && d.files && d.files.length); };
navigator.share = function(d){ const f=d.files[0]; const rec={name:f.name,size:f.size,active:navigator.userActivation.isActive}; window.__shareCalls.push(rec);
  return f.arrayBuffer().then(b=>{ let s=''; const u=new Uint8Array(b); for(let i=0;i<u.length;i+=8192) s+=String.fromCharCode.apply(null,u.subarray(i,i+8192)); rec.b64=btoa(s); }); };
"""
async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
        ctx=await b.new_context(**p.devices['iPhone 13'], accept_downloads=True); await ctx.add_init_script(INIT)
        pg=await ctx.new_page(); errs=[]; popups=[]
        pg.on('pageerror',lambda e:errs.append('PAGEERR '+str(e)[:200])); pg.on('console',lambda m: errs.append('CONSOLE '+m.text[:200]) if m.type=='error' else None)
        ctx.on('page',lambda q: popups.append(q.url))
        await pg.goto(URL,wait_until='load'); await pg.wait_for_timeout(9000)
        await pg.evaluate("window.__siaficShow('console')"); await pg.wait_for_timeout(500)
        # 1: before sim
        await pg.locator('#thbs-btn-export-pdf').tap(); await pg.wait_for_timeout(1500)
        print('BEFORE-SIM status:', (await pg.inner_text('#thbs-pdf-status'))[:120].replace('\n',' ') if await pg.locator('#thbs-pdf-status').count() else 'none')
        await pg.locator('#thbs-btn-import').tap(); await pg.wait_for_timeout(15000)
        await pg.locator('#thbs-btn-run').tap(); await pg.wait_for_function("!!window.__thbsLastReport",timeout=120000); await pg.wait_for_timeout(1500)
        print('sim done')
        async def run_export(label, sel, host_sel=None, want_name=None):
            t0=time.time()
            await pg.locator(sel).first.scroll_into_view_if_needed(); await pg.locator(sel).first.tap()
            try:
                await pg.wait_for_selector((host_sel+' ' if host_sel else '#thbs-pdf-status ')+'.thbs-pdf-share',timeout=240000)
            except Exception as e:
                print(label,'NO SHARE BUTTON', (await pg.inner_text(host_sel or '#thbs-pdf-status'))[:300]); return
            gen=time.time()-t0
            n0=await pg.evaluate("window.__shareCalls.length")
            await pg.locator((host_sel+' ' if host_sel else '#thbs-pdf-status ')+'.thbs-pdf-share').first.tap(); await pg.wait_for_timeout(2500)
            calls=await pg.evaluate("window.__shareCalls.map(c=>({name:c.name,size:c.size,active:c.active,has:!!c.b64}))")
            full=await pg.evaluate("window.__shareCalls[window.__shareCalls.length-1]&&window.__shareCalls[window.__shareCalls.length-1].b64")
            ok=len(calls)>n0
            fn=OUT+'/'+label+'.pdf'
            if ok and full: open(fn,'wb').write(base64.b64decode(full))
            st=await pg.evaluate('window.__thbsLastPdf.stream'); json.dump(st,open(OUT+'/'+label+'.stream.json','w'),ensure_ascii=False)
            link=await pg.evaluate("(()=>{const a=document.querySelector('.thbs-pdf-open'); return a?[a.getAttribute('target'),a.href.slice(0,20)]:null})()")
            print(label,'gen %.1fs'%gen,'share-called',ok,calls[-1] if calls else None,'link',link,'->',fn if ok else '-')
        await run_export('full','#thbs-btn-export-pdf')
        await pg.evaluate("window.__siaficShow('console')")
        await run_export('legal','#thbs-btn-pdf-legal')
        await run_export('tax-button','#thbs-btn-pdf-tax')
        await pg.evaluate("document.getElementById('thtm-panel').scrollIntoView()"); await pg.wait_for_timeout(500)
        await run_export('tax-national-panel','#thtm-pdf','#thtm-panel')
        await run_export('tax-finer-panel','#thtf-pdf','#thtf-panel')
        # backup print view still works
        await pg.evaluate("window.__siaficShow('console')"); await pg.locator('#thbs-btn-print-view').tap(); await pg.wait_for_timeout(2500)
        print('print-view popups:',popups, 'frame', await pg.locator('#thbs-report-frame').count())
        pl=await pg.evaluate('JSON.stringify(window.__thbsLastReport)'); open(OUT+'/payload.json','w').write(pl or '')
        print('ERRORS',errs[:10])
        await b.close()
asyncio.run(main())
if srv: srv.terminate()
