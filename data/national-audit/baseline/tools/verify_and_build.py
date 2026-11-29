#!/usr/bin/env python3
"""Cross-check every extracted finding against the official PDF text, then write findings.json."""
import json, re, subprocess, os
BASE = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../../..'))
RAW = os.path.join(BASE, 'data/national-audit/baseline/raw')
WS = re.compile(r'[\s\u3000]+')
f = json.load(open(os.path.join(BASE, 'work/findings_raw.json')))
cache = {}
def pages(pdf):
    if pdf not in cache:
        out = subprocess.run(['pdftotext', '-layout', os.path.join(RAW, pdf), '-'], capture_output=True, text=True).stdout
        cache[pdf] = [WS.sub('', p) for p in out.split('\f')]
    return cache[pdf]
def norm(s):
    return WS.sub('', s).replace('\u3000', '')
for x in f:
    lo = (x['pdf_page_heading'] or x['pdf_page_recommendation']) - 1
    hi = x['pdf_page_recommendation'] + 1
    blob = ''
    for mode in (['-layout'], [], ['-raw']):
        blob += WS.sub('', subprocess.run(['pdftotext', *mode, '-f', str(max(1, lo)), '-l', str(hi), os.path.join(RAW, x['source_pdf']), '-'], capture_output=True, text=True).stdout) + '|'
    ex = norm(x['excerpt_verbatim'])
    wins = [ex[i:i + 12] for i in range(0, max(1, len(ex) - 11), 6)]
    found = sum(1 for w in wins if w in blob)
    x['pdf_crosscheck_12char_window_match_ratio'] = round(found / len(wins), 3) if wins else None
    recs_ok = all(norm(r)[:14] in blob or norm(r)[-14:] in blob for r in x['nao_recommendation_verbatim'])
    x['pdf_crosscheck_recommendation_found'] = recs_ok
# links between vol.1 summary items and their detailed findings (NAO's own 【詳…】 cross references)
by_title = {x['finding_id']: x for x in f}
links = {
    '甲、壹': None,
}
def fid(pred):
    r = [x['finding_id'] for x in f if pred(x)]
    return r
for x in f:
    if x['source_pdf'].endswith('第1冊.pdf'):
        ref = x.get('cross_reference_verbatim') or ''
        tgt = []
        if '行政院主管項下重要審核意見（二十三）' in ref:
            tgt = fid(lambda y: y['report_section'].endswith('（二十三）'))
        elif '財政部主管項下重要審核意見（一）' in ref:
            tgt = fid(lambda y: '財政部主管' in y['report_section'] and y['finding_title_verbatim'].startswith('（一）'))
        elif '直轄市及縣市一般性補助款項下重要審核意見（一）1.' in ref:
            tgt = fid(lambda y: '直轄市及縣市政府' in y['report_section'] and y['finding_title_verbatim'].startswith('1.'))
        elif '前瞻基礎建設計畫第5期特別決算審核報告甲、參、一、整體性意見項下重要審核意見（二）' in ref:
            tgt = fid(lambda y: '前瞻' in y['source_pdf'] and '整體性意見' in y['report_section'] and y['finding_title_verbatim'].startswith('（二）'))
        x['summary_of_finding_ids'] = tgt
        x['is_volume1_summary'] = True
    else:
        x['is_volume1_summary'] = False
out = os.path.join(BASE, 'data/national-audit/baseline/findings.json')
from collections import Counter
DIR = {'pandemic_recovery_special_budget': 'post_covid_special_budget',
       'forward_looking_infrastructure': 'forward_infrastructure',
       'central_fiscal_structure': 'central_fiscal_structure'}
URLS = {}
man = os.path.join(BASE, 'data/national-audit/baseline/manifest.json')
if os.path.exists(man):
    for e in json.load(open(man))['files']:
        URLS[e['filename']] = (e['source_page'], e['source_url'], e['original_download_filename'], e['title'])
def to_case(x):
    c = {
        'subject_key': x['finding_id'],
        'fiscal_year': x['report_year_label'],
        'agency': x['agency'],
        'title': x['finding_title_verbatim'],
        'finding_text': x['excerpt_verbatim'],
        'anomaly': True,
        'direction': DIR[x['focus_area']],
        'page': x['pdf_page_recommendation'],
        'source_sha256': x['source_pdf_sha256'],
        'official_url': URLS.get(x['source_pdf'], (None,))[0],
        'original_filename': x['source_pdf'],
    }
    c.update({k: v for k, v in x.items() if k not in ('finding_id',)})
    return c
uniq = [x for x in f if not x['is_volume1_summary']]
summ = [x for x in f if x['is_volume1_summary']]
srcs = []
for fn in sorted({x['source_pdf'] for x in f}):
    pg, url, orig, title = URLS.get(fn, (None, None, None, None))
    yr = next(x['report_year_label'] for x in f if x['source_pdf'] == fn)
    srcs.append({'title': title, 'official_url': pg, 'download_url': url, 'original_filename': fn,
                 'original_download_filename': orig, 'source_sha256': next(x['source_pdf_sha256'] for x in f if x['source_pdf'] == fn),
                 'fiscal_year': yr})
doc = {
    'format': 'tianheng-official-audit-findings-baseline-v1',
    'origin': 'OFFICIAL_AUDIT_REPORT',
    'schema_contract': 'docs/tianheng-audit/findings-baseline.schema.json',
    'disclaimer': '審核意見係審計部對預算執行、計畫績效與財務管理之查核意見與改善建議，不代表任何違法或舞弊之認定。所有文字欄位為官方文件原文逐字摘錄，未改寫、未分級。本檔只有官方正例（anomaly: true），沒有官方明確負例，因此依契約誤判率仍應為 BLOCKED。天衡推理不得讀取本檔。',
    'scope': ['post_covid_special_budget', 'forward_infrastructure', 'central_fiscal_structure'],
    'generated_at': __import__('datetime').datetime.now().astimezone().isoformat(timespec='seconds'),
    'source_reports': srcs,
    'field_notes': {
        'page': 'PDF 實體頁序（1起算），為「經函請…」建議句（或第1冊摘述之「允宜」句）所在頁；另見 printed_page_recommendation（頁尾印刷頁碼）與 pdf_page_heading。',
        'finding_text / excerpt_verbatim': '取自官方 Word 版同一段落（僅去除段首全形空白），自意見標題後至「經函請…」句末；超過700字時自句界截斷開頭並標示 excerpt_truncated_start。',
        'risk_or_importance_verbatim': '審計部自訂之審核意見標題原文，本資料不另行分級。',
        'nao_recommendation_verbatim': '審計部「經函請／經本部函請／經依審計法…函請」原句（第1冊摘述為「…允宜…」原句）。',
        'agency': '由建議句（函請○○…）或意見標題擷取之原文機關名稱；可能為簡稱。',
        'amounts': '自標題與摘錄擷取之金額／比率原文；value_yuan_floor 依原文換算新臺幣元（「餘」表示尾數已捨去，為下限）。',
        'pdf_crosscheck_12char_window_match_ratio': '摘錄文字（去空白）每12字窗格在對應 PDF 頁範圍（三種 pdftotext 模式合併）中可找到之比例；未達1.0者經抽查為表格夾排、跨頁斷行造成之抽字順序差異。',
        'fiscal_year': '疫後特別決算為112至114年度三年合計之單一審核報告，以 "112-114" 表示。',
        'volume1_summaries': '第1冊甲、壹之審核意見摘述，與 cases 中的詳細意見重複（summary_of_finding_ids），為避免重複計算不列入 cases。',
    },
    'counts': {
        'cases': len(uniq),
        'cases_by_direction': dict(Counter(DIR[x['focus_area']] for x in uniq)),
        'volume1_summaries': len(summ),
        'official_negative_examples': 0,
    },
    'cases': [to_case(x) for x in uniq],
    'volume1_summaries': [to_case(x) for x in summ],
}
json.dump(doc, open(out, 'w'), ensure_ascii=False, indent=1)
print(json.dumps(doc['counts'], ensure_ascii=False))
low = [(x['finding_id'], x['pdf_crosscheck_12char_window_match_ratio']) for x in f if (x['pdf_crosscheck_12char_window_match_ratio'] or 0) < 0.9]
print('low match:', low)
print('rec not found:', [x['finding_id'] for x in f if not x['pdf_crosscheck_recommendation_found']])
print('v1 links:', [(x['finding_id'], x['summary_of_finding_ids']) for x in f if x['is_volume1_summary']])
