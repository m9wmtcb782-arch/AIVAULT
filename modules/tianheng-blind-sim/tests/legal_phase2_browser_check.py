#!/usr/bin/env python3
"""天衡第二階段瀏覽器檢查（測試 I 列印／J 舊功能回歸）。
用法：python3 modules/tianheng-blind-sim/tests/legal_phase2_browser_check.py  （於 repo 根目錄）
本機啟動 http.server，以 Playwright Chromium 開啟 ai-tax-jarvis-command.html。只讀取，不寫資料庫。"""
import json, os, subprocess, sys, time, socket
from playwright.sync_api import sync_playwright

root = os.getcwd()
s = socket.socket(); s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]; s.close()
srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1'], cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1.0)
results = []
def check(name, ok, detail=''):
    results.append({'check': name, 'result': 'PASS' if ok else 'FAIL', 'detail': detail})
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=os.environ.get('CHROME', '/usr/bin/google-chrome'), args=['--no-sandbox'])
        for label, vp in [('desktop', {'width': 1366, 'height': 900}), ('mobile390', {'width': 390, 'height': 844})]:
            pg = b.new_page(viewport=vp)
            errors = []
            pg.on('pageerror', lambda e: errors.append(str(e)))
            pg.on('console', lambda m: errors.append('console:' + m.text) if m.type == 'error' and 'legal' in m.text.lower() else None)
            pg.goto('http://127.0.0.1:%d/ai-tax-jarvis-command.html' % port, wait_until='load')
            pg.wait_for_function("window.__thleAcceptance && window.__thleAcceptance.length === 9", timeout=60000)
            acc = pg.evaluate("window.__thleAcceptance.map(x => [x.id, x.pass])")
            check(label + ' 九項自動檢查全部 PASS', all(x[1] for x in acc), json.dumps(acc, ensure_ascii=False))
            for sel in ['#siafic-dash', '#th-legal-acceptance', '#thbs-btn-export-pdf', '#thbs-btn-run', '#thbs-btn-import', '#th-legal-engine']:
                check(label + ' 元素存在 ' + sel, pg.locator(sel).count() == 1)
            check(label + ' 既有人工九項勾選清單仍為 9 個 checkbox', pg.locator('#th-legal-acceptance input[type=checkbox]').count() == 9)
            checked_before = pg.evaluate("[...document.querySelectorAll('#th-legal-acceptance input')].filter(i=>i.checked).length")
            badges = pg.locator('#th-legal-acceptance .thla-auto').count()
            check(label + ' 人工清單旁顯示自動檢查標記（不改勾選狀態）', badges == 9 and checked_before == 0, 'badges=%d checked=%d' % (badges, checked_before))
            pg.select_option('#thle-art', '41'); pg.click('#thle-run')
            t41 = pg.inner_text('#thle-out')
            check(label + ' 第41條分析顯示原文與版本比較', '應評核其相關內部控制建立及執行之有效程度' in t41 and '2015-12-09' in t41 and '歷史解釋' in t41)
            pg.click('#thle-a10'); ta = pg.inner_text('#thle-out')
            check(label + ' 第10條兩情境', '測試情境一' in ta and '測試情境二' in ta and '非正式' in ta or '不是依法作成之審計判斷' in ta)
            pg.click('#thle-report')
            fr = pg.frame_locator('#thle-report-frame')
            txt = fr.locator('body').inner_text(timeout=20000)
            heads = ['十八、異常事實與法律問題整理', '十九、適用法規及法條沿革', '二十、法律解釋與學說見解', '二十一、法律演繹及構成要件涵攝', '二十二、司法裁判及相關解釋', '二十三、審計職權與程序合法性', '二十四、AI 分析錯誤及責任歸屬', '二十五、法律意見、證據缺口及人工覆核']
            check(label + ' 報告預覽含第18–25章', all(h in txt for h in heads))
            if label == 'mobile390':
                sw = pg.evaluate("document.getElementById('th-legal-engine').scrollWidth <= document.getElementById('th-legal-engine').clientWidth + 2")
                check('mobile390 法律引擎區不橫向溢出', sw)
            if label == 'desktop':
                frame = pg.frame(name=None, url='about:srcdoc')
                pdf_path = '/tmp/th-legal-preview.pdf'
                p2 = b.new_page(); p2.set_content(pg.eval_on_selector('#thle-report-frame', 'f => f.srcdoc')); p2.pdf(path=pdf_path, format='A4'); p2.close()
                out = subprocess.run(['pdftotext', pdf_path, '-'], capture_output=True, text=True).stdout.replace(' ', '').replace('\n', '')
                check('desktop 預覽報告列印 PDF 含第18–25章', all(h.replace(' ', '') in out for h in heads), pdf_path)
            check(label + ' 無頁面 JS 例外（法律模組相關）', not [e for e in errors if 'legal' in e.lower() or 'thle' in e.lower()], '; '.join(errors)[:300])
            pg.close()
        b.close()
finally:
    srv.terminate()
for r in results: print(r['result'], r['check'], r['detail'][:200])
print('SUMMARY', sum(r['result'] == 'PASS' for r in results), '/', len(results))
sys.exit(0 if all(r['result'] == 'PASS' for r in results) else 1)
