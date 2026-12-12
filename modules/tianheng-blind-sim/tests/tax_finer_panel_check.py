import asyncio, json, subprocess, sys, time, os
from playwright.async_api import async_playwright
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../..')
srv = subprocess.Popen([sys.executable, '-m', 'http.server', '18932', '--bind', '127.0.0.1'], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1.5)
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox']) if os.path.exists('/usr/bin/google-chrome') else await p.chromium.launch()
        pg = await b.new_page(viewport={'width': 1366, 'height': 900}); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('http://127.0.0.1:18932/ai-tax-jarvis-command.html', wait_until='domcontentloaded')
        await pg.wait_for_selector('#thtf-status', timeout=90000)
        out = {'status1': await pg.text_content('#thtf-status'), 'recon1': await pg.text_content('#thtf-recon'), 'first1': (await pg.text_content('#thtf-list li'))[:160]}
        await pg.select_option('#thtf-ds', 'i2404'); await pg.wait_for_function("(document.querySelector('#thtf-status')||{textContent:''}).textContent.includes('97980')", timeout=90000)
        out['status2'] = (await pg.text_content('#thtf-status'))[:200]; out['first2'] = (await pg.text_content('#thtf-list li'))[:160]
        out['old_panel'] = await pg.evaluate("!!document.querySelector('#thtm-panel') && !!document.querySelector('#th-blind-sim')"); out['errors'] = errs[:3]
        print(json.dumps(out, ensure_ascii=False)); await b.close()
asyncio.run(main()); srv.terminate()
