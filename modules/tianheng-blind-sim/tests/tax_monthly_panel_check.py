import asyncio, json, subprocess, time, sys
from playwright.async_api import async_playwright
srv = subprocess.Popen([sys.executable, '-m', 'http.server', '18931', '--bind', '127.0.0.1'], cwd=__import__('os').path.join(__import__('os').path.dirname(__import__('os').path.abspath(__file__)),'../../..'), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1.5)
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        pg = await b.new_page(viewport={'width': 1366, 'height': 900})
        errs = []
        pg.on('response', lambda resp: errs.append('404:'+resp.url) if resp.status>=400 else None); pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: errs.append('console:'+m.text) if m.type=='error' else None)
        await pg.goto('http://127.0.0.1:18931/ai-tax-jarvis-command.html', wait_until='domcontentloaded')
        await pg.wait_for_timeout(15000)
        if not await pg.query_selector('#thtm-status') or False:
            print('PANEL:', (await pg.text_content('#thtm-panel'))[:300], 'VIS:', await pg.is_visible('#thtm-panel'), 'ERR:', errs[:5])
        st = await pg.text_content('#thtm-status')
        ac = await pg.text_content('#thtm-acount')
        first = await pg.text_content('#thtm-anoms li')
        await pg.select_option('#thtm-y', '110'); await pg.select_option('#thtm-m', '5'); await pg.select_option('#thtm-i', '綜合所得稅')
        await pg.click('#thtm-q'); await pg.wait_for_timeout(500)
        res = await pg.text_content('#thtm-result')
        old = await pg.evaluate("document.querySelectorAll('#th-blind-sim').length")
        print(json.dumps({'status': st, 'anoms': ac, 'first': first[:200], 'query': res[:300], 'existing_blind_sim_sections': old, 'page_errors': errs[:5]}, ensure_ascii=False))
        await b.close()
asyncio.run(main())
srv.terminate()
