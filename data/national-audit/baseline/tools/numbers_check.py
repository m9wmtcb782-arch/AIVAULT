#!/usr/bin/env python3
"""Check GPT preliminary figures against verbatim report text; record page of each quote."""
import json, re, subprocess, os, hashlib
BASE = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../../..'))
RAW = os.path.join(BASE, 'data/national-audit/baseline/raw')
WS = re.compile(r'[\s\u3000]+')
def sha(p): return hashlib.sha256(open(p, 'rb').read()).hexdigest()
cache = {}
def find(pdf, quote):
    if pdf not in cache:
        cache[pdf] = [WS.sub('', p) for p in subprocess.run(['pdftotext', '-layout', os.path.join(RAW, pdf), '-'], capture_output=True, text=True).stdout.split('\f')]
    q = WS.sub('', quote)
    hits = [i + 1 for i, t in enumerate(cache[pdf]) if q in t]
    return hits
C = 'NAO-112-114-疫後強化經濟與社會韌性特別決算審核報告.pdf'
F = 'NAO-114-前瞻基礎建設計畫第5期特別決算審核報告.pdf'
V1 = 'NAO-114-中央政府總決算審核報告-第1冊.pdf'
V2 = 'NAO-114-中央政府總決算審核報告-第2冊.pdf'
items = [
 # area, label, gpt_claim, pdf, verbatim quote, value_yuan_floor, verdict, note
 ('pandemic_recovery_special_budget', '歲出（決算審定數）', '約3,663億元', C, '合計決算審定數為 3,663 億 8,945 萬餘元', 366389450000, 'CONFIRMED',
  '3,663億元為112至114年度3年合計之歲出決算審定數（審定實現數3,585億5,580萬餘元＋應付保留數78億3,364萬餘元），非單一114年度；乙表元數為366,389,452,897元。'),
 ('pandemic_recovery_special_budget', '歲出審定實現數', None, C, '審定實現數 3,585 億 5,580 萬餘元', 358555800000, 'CONFIRMED', '不含應付保留。'),
 ('pandemic_recovery_special_budget', '應付保留數', None, C, '應付保留數 78 億 3,364 萬餘元', 7833640000, 'CONFIRMED', ''),
 ('pandemic_recovery_special_budget', '歲出預算數', None, C, '歲出預算數 3,798 億 8,000 萬元', 379880000000, 'CONFIRMED', ''),
 ('pandemic_recovery_special_budget', '歲入（審定實現數）', '約8,177萬元', C, '審定歲入實現數 8,177 萬餘元', 81770000, 'CONFIRMED',
  '歲入預算無列數；乙表元數為81,773,326元，主要係補助款專戶孳息收入。'),
 ('pandemic_recovery_special_budget', '歲入歲出差短', None, C, '歲入歲出差短 3,663 億 767 萬餘元', 366307670000, 'CONFIRMED', '全數以移用以前年度歲計賸餘因應（前言原文）。'),
 ('forward_looking_infrastructure', '歲出（決算審定數）', '約666億元', F, '合計決算審定數為 666 億 4,383 萬餘元', 66643830000, 'CONFIRMED',
  '前瞻基礎建設計畫第5期（114年度）特別決算；666億元含應付保留數314億6,333萬餘元，審定實現數僅351億8,049萬餘元；乙表元數為66,643,833,608元。'),
 ('forward_looking_infrastructure', '歲出審定實現數', None, F, '審定實現數 351 億 8,049 萬餘元', 35180490000, 'CONFIRMED', ''),
 ('forward_looking_infrastructure', '應付保留數', None, F, '應付保留數 314 億 6,333 萬餘元', 31463330000, 'CONFIRMED', ''),
 ('forward_looking_infrastructure', '歲出預算數', None, F, '出預算數 701 億 4,775 萬元', 70147750000, 'CONFIRMED', ''),
 ('forward_looking_infrastructure', '歲入歲出差短', '約665億元', F, '歲入歲出差短 665 億 5,772', 66557720000, 'CONFIRMED',
  '原文「歲入歲出差短 665 億 5,772 萬餘元」（PDF斷行），乙表元數為66,557,721,468元；如數保留債務之舉借預算。'),
 ('forward_looking_infrastructure', '第1至5期合計預算數與累計實現數', None, V1, '合計 8,398 億 3,566 萬餘元', 839835660000, 'CONFIRMED', '第1冊甲、壹、審核意見四。'),
 ('forward_looking_infrastructure', '轉入115年度繼續執行數', None, V1, '517 億 9,298 萬', 51792980000, 'CONFIRMED', '第2至4期未結清數加計第5期應付保留數（第1冊原文）。'),
 ('central_fiscal_structure', '114年度總決算歲入審定數', None, V1, '審定為 3 兆 1,796 億餘元', 3179600000000, 'CONFIRMED', ''),
 ('central_fiscal_structure', '114年度總決算歲出審定數', None, V1, '審定為 2 兆 9,332 億餘元', 2933200000000, 'CONFIRMED', ''),
 ('central_fiscal_structure', '114年度歲入歲出相抵賸餘', None, V1, '歲入歲出相抵賸餘 2,463 億餘元', 246300000000, 'CONFIRMED', ''),
 ('central_fiscal_structure', '累計歲計賸餘（114年底）', None, V2, '至 114 年底降為 5,450 億餘元', 545000000000, 'CONFIRMED', '113年底為8,393億餘元，減少約35.06％；推估116年底僅餘856億餘元（第2冊丙、拾、財政部主管（一））。'),
 ('central_fiscal_structure', '長期債務實際數（114年底）', None, V2, '增至 114 年底之 5 兆 8,379 億餘元', 5837900000000, 'CONFIRMED', ''),
 ('central_fiscal_structure', '執行中特別預算待舉借數', None, V2, '截至 114 年底尚有待舉借數共 8,696 億餘', 869600000000, 'CONFIRMED', ''),
 ('central_fiscal_structure', '1年以上債務餘額決算審定數', None, V1, '中央政府 1 年以上債務餘額決算審定數為 6 兆 710 億餘元', 6071000000000, 'CONFIRMED', '含實際結欠數5兆8,379億餘元及審定賒借收入保留數2,331億餘元，約占前3年度GDP平均數25.24％。'),
 ('central_fiscal_structure', '各級政府未來或有給付責任', None, V1, '約為 21 兆 282 億元', 21028200000000, 'CONFIRMED', '中央政府18兆2,314億元、地方政府2兆7,968億元（第1冊甲、參、三）；非公共債務法所稱債務。'),
 ('central_fiscal_structure', '以前年度歲出保留轉入未結清數', None, V1, '未結清數共 701 億 9,446 萬餘元', 70194460000, 'CONFIRMED', '其中保留已屆滿4年者12億9,491萬餘元。'),
]
out = []
for a, label, gpt, pdf, q, val, verdict, note in items:
    hits = find(pdf, q)
    out.append({'focus_area': a, 'metric': label, 'gpt_preliminary': gpt, 'source_pdf': pdf,
                'source_pdf_sha256': sha(os.path.join(RAW, pdf)), 'verbatim_quote': q,
                'pdf_pages_found': hits, 'value_yuan_floor': val,
                'status': (verdict if hits else 'NOT VERIFIED'), 'note': (note if gpt else ('Reference figure quoted from report (no GPT preliminary number). ' + note).strip())})
doc = {'generated_at': __import__('datetime').datetime.now().astimezone().isoformat(timespec='seconds'),
       'method': 'verbatim quote searched (whitespace-insensitive) in pdftotext -layout output of the official PDF',
       'checks': out}
json.dump(doc, open(os.path.join(BASE, 'data/national-audit/baseline/numbers_check.json'), 'w'), ensure_ascii=False, indent=1)
for o in out: print(o['status'], o['metric'], o['gpt_preliminary'], o['pdf_pages_found'])
