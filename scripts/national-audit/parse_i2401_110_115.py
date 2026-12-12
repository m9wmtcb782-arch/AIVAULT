#!/usr/bin/env python3
"""財政部 i2401 整體實徵淨額－按稅目別分（會計年度別，按月）110/01–115/最新 → 逐月逐格（含總計/小計/細項/「－」）解析。
不連資料庫；只輸出 parsed JSON、匯入 SQL 與解析紀錄。任何無法解析的格子會讓程式失敗（不靜默略過）。"""
import csv, io, json, hashlib, re, sys, os, datetime
HERE = os.path.dirname(os.path.abspath(__file__))
BASE = os.path.join(HERE, '..', '..', 'data', 'national-audit', 'tax-monthly-110-115') if len(sys.argv) < 2 else sys.argv[1]
RAW = os.path.join(BASE, 'raw', 'i2401_11001_11512.csv')
SRC_URL = 'https://web02.mof.gov.tw/njswww/webMain.aspx?sys=220&ym=11001&ymt=11512&kind=21&type=3&funid=i2401&cycle=1&outmode=12&compmode=00&outkind=3&fldlst=111111111111111111111111111111111111111111111111111111&utf=1'
HTML_URL = SRC_URL.replace('type=3', 'type=1').replace('outmode=12', 'outmode=0')
DATASET_ID = 'MOF-I2401-ACCT-MONTHLY-110-115'
SOURCE_NAME = '財政部統計資料庫 i2401《整體實徵淨額－按稅目別分（會計年度別，按月）》'
IMPORTED_BY = '9c0083b1-6783-45c2-a2af-d598d97165c1'
L1 = ['關稅','所得稅小計','遺產及贈與稅','貨物稅','證券交易稅','期貨交易稅','菸酒稅','特種貨物及勞務稅','營業稅','礦區稅','土地稅小計','房屋稅','使用牌照稅','契稅','印花稅','娛樂稅','特別及臨時稅課','商港建設費','屠宰稅','筵席稅','教育捐','鹽稅','防衛捐及臨時稅','戶稅','公賣利益-應繳庫數','健康福利捐']
KIDS = {'所得稅小計':['營利事業所得稅','綜合所得稅'],'遺產及贈與稅':['遺產稅','贈與稅'],'遺產稅':['遺產稅(未指定用途)','遺產稅(撥入長照基金)'],'贈與稅':['贈與稅(未指定用途)','贈與稅(撥入長照基金)'],'菸酒稅':['菸稅','酒稅'],'菸稅':['菸稅(未指定用途)','菸稅(撥入長照基金)'],'營業稅':['營業稅(未指定用途)','金融業營業稅(撥入金融業特別準備金)'],'土地稅小計':['田賦','地價稅','土地增值稅'],'房地合一稅':['房地合一稅合計'],'房地合一稅合計':['房地合一稅(營利事業)','房地合一稅(個人)'],'房地合一稅(營利事業)':['房地合一稅(營利事業)/未指定用途','房地合一稅(營利事業)/撥入長照基金','房地合一稅(營利事業)/撥入住宅基金'],'房地合一稅(個人)':['房地合一稅(個人)/未指定用途','房地合一稅(個人)/撥入長照基金','房地合一稅(個人)/撥入住宅基金']}
MEMO_ROOT = '房地合一稅'
RECON = [('總計', L1)] + [(p, k) for p, k in KIDS.items() if p != '房地合一稅']
def parent_of(item):
    if item == '總計': return None
    if item in L1: return '總計'
    if item == MEMO_ROOT: return None
    for p, ks in KIDS.items():
        if item in ks: return p
    raise SystemExit('未知稅目（未定義層級）: ' + item)
def level(item):
    return path(item).count(' > ') + (1 if memo(item) else 0)
def path(item):
    out = [item]; p = parent_of(item)
    while p: out.insert(0, p); p = parent_of(p)
    return ' > '.join(out)
def memo(item):
    return path(item).startswith(MEMO_ROOT)
def uid(*parts):
    h = hashlib.sha256('|'.join(map(str, parts)).encode()).hexdigest()
    return f'{h[:8]}-{h[8:12]}-5{h[13:16]}-a{h[17:20]}-{h[20:32]}'
raw = open(RAW, 'rb').read()
sha = hashlib.sha256(raw).hexdigest()
html_path = os.path.join(BASE, 'raw', 'i2401_11001_11512.html')
html_raw = open(html_path, 'rb').read(); html_sha = hashlib.sha256(html_raw).hexdigest()
ht = html_raw.decode('utf-8', 'replace')
gen = re.search(r'產生時間:\s*([0-9/]+ [0-9:]+)', ht); unit = re.search(r'單位：\s*(\S+?)\s*<', ht)
if not unit or unit.group(1) != '千元': raise SystemExit('官方網頁單位不是千元或找不到單位，停止')
lines = raw.decode('utf-8-sig').splitlines()
rows = list(csv.reader(lines))
header = rows[0]
if header[0] != '稅目別': raise SystemExit('表頭不符')
items = header[1:]
for it in items: parent_of(it)
records, log, months = [], [], []
for ln, r in enumerate(rows[1:], start=2):
    if not r or not ''.join(r).strip():
        log.append({'line': ln, 'action': 'skip_blank_line', 'raw': lines[ln-1][:40]}); continue
    m = re.fullmatch(r'(\d{3})年\s*(\d{1,2})月', r[0].strip())
    if not m: raise SystemExit(f'第{ln}列期間無法解析: {r[0]!r}')
    if len(r) != len(header): raise SystemExit(f'第{ln}列欄數 {len(r)} ≠ {len(header)}')
    roc, mon = int(m.group(1)), int(m.group(2)); ad = roc + 1911
    months.append((roc, mon))
    vals = {}
    for ci, it in enumerate(items, start=1):
        s = r[ci].strip()
        if s in ('－', '-', ''):
            v, st, conv = None, 'SOURCE_DASH_NO_VALUE', '原始為「－」（官方表示無數值），保留 NULL，不補 0'
        elif re.fullmatch(r'-?\d+', s):
            v, st, conv = int(s), 'OK', f'原始 {s} 千元 × 1000 = {int(s)*1000} 元'
        else:
            raise SystemExit(f'第{ln}列第{ci+1}欄無法解析: {s!r}')
        vals[it] = v
        end = (datetime.date(ad + (mon == 12), mon % 12 + 1, 1) - datetime.timedelta(days=1)).isoformat()
        records.append({'id': uid(DATASET_ID, roc, mon, it), 'roc_year': roc, 'ad_year': ad, 'month': mon, 'tax_item': it,
            'level': level(it), 'parent': parent_of(it), 'path': path(it), 'is_memo_item': memo(it),
            'original_value': s, 'amount_thousand': v, 'normalized_amount_twd': None if v is None else v * 1000,
            'period_label': r[0].strip(), 'period_start': f'{ad}-{mon:02d}-01', 'period_end': end,
            'csv_line': ln, 'csv_column': ci + 1, 'column_header': it, 'quality_status': st, 'conversion': conv})
    # 勾稽
    for p, ks in RECON:
        if vals.get(p) is None or all(vals.get(k) is None for k in ks): continue
        d = vals[p] - sum(vals.get(k) or 0 for k in ks)
        if d:
            log.append({'line': ln, 'period': r[0].strip(), 'action': 'reconciliation_difference', 'parent': p, 'parent_value': vals[p], 'children_sum': vals[p]-d, 'difference_thousand': d})
by = {(x['roc_year'], x['month'], x['tax_item']): x for x in records}
for e in log:
    if e['action'] == 'reconciliation_difference':
        roc, mon = map(int, re.findall(r'\d+', e['period']))
        x = by[(roc, mon, e['parent'])]; x['quality_status'] = 'OK_RECON_DIFF'; x['recon_note'] = f"子項合計 {e['children_sum']} 千元，與本列相差 {e['difference_thousand']} 千元（官方原表即如此，未調整）"
assert len(set(x['id'] for x in records)) == len(records)
last = months[-1]
expected = [(y, mm) for y in range(110, 116) for mm in range(1, 13)]
missing = [f'{y}年{mm}月' for (y, mm) in expected if (y, mm) not in months]
doc = {'dataset_id': DATASET_ID, 'source_name': SOURCE_NAME, 'official_csv_url': SRC_URL, 'official_html_url': HTML_URL,
  'raw_file': 'raw/i2401_11001_11512.csv', 'raw_sha256': sha, 'raw_bytes': len(raw), 'html_file': 'raw/i2401_11001_11512.html', 'html_sha256': html_sha,
  'official_generated_at_roc': gen.group(1) if gen else None, 'original_unit': '千元', 'normalized_unit': '新臺幣元', 'statistical_basis': '會計年度別，按月（官方表名所載）',
  'columns': items, 'months_in_source': len(months), 'cells_in_source': len(months) * len(items), 'records': len(records),
  'missing_months_not_published': missing, 'parse_log': log, 'rows': records}
os.makedirs(os.path.join(BASE, 'parsed'), exist_ok=True)
json.dump(doc, open(os.path.join(BASE, 'parsed', DATASET_ID + '.json'), 'w', encoding='utf-8'), ensure_ascii=False)
# SQL (分批)
def q(s): return 'NULL' if s is None else "'" + str(s).replace("'", "''") + "'"
os.makedirs(os.path.join(BASE, 'sql'), exist_ok=True)
batches = []
for i in range(0, len(records), 400):
    vals_sql = []
    for x in records[i:i+400]:
        meta = {k: x[k] for k in ('roc_year','ad_year','month','tax_item','level','parent','path','is_memo_item','original_value','amount_thousand','normalized_amount_twd','period_label','csv_line','csv_column','column_header','quality_status','conversion')}
        if 'recon_note' in x: meta['recon_note'] = x['recon_note']
        meta.update({'dataset_id': DATASET_ID, 'table': 'i2401', 'measure': '整體實徵淨額', 'original_unit': '千元', 'collected_amount_unit': '千元（原始單位）', 'normalized_unit': '新臺幣元', 'statistical_basis': '會計年度別，按月', 'source_file': 'i2401_11001_11512.csv', 'source_sha256': sha, 'source_html_sha256': html_sha, 'official_generated_at_roc': doc['official_generated_at_roc'], 'repo_path': 'data/national-audit/tax-monthly-110-115/raw/i2401_11001_11512.csv', 'traceable_location': f"i2401_11001_11512.csv 第{x['csv_line']}列 第{x['csv_column']}欄（{x['period_label']} × {x['column_header']}）"})
        vals_sql.append('(' + ','.join([q(x['id']), str(x['ad_year']), q('全國'), q(x['tax_item']), 'NULL', 'NULL' if x['amount_thousand'] is None else str(x['amount_thousand']), q(x['period_start']), q(x['period_end']), q(SOURCE_NAME), q(SRC_URL), q(sha), q('validated'), q(json.dumps(meta, ensure_ascii=False)) + '::jsonb', q(IMPORTED_BY)]) + ')')
    batches.append('insert into public.tax_audit_datasets (id, fiscal_year, agency, tax_type, region_code, collected_amount, period_start, period_end, source_name, source_url, source_hash, data_quality, metadata, imported_by) values\n' + ',\n'.join(vals_sql) + '\non conflict (id) do nothing returning id;')
for n, b in enumerate(batches):
    open(os.path.join(BASE, 'sql', f'upsert_{n:02d}.sql'), 'w', encoding='utf-8').write(b + '\n')
print(json.dumps({'sha': sha, 'html_sha': html_sha, 'gen': doc['official_generated_at_roc'], 'months': len(months), 'items': len(items), 'records': len(records), 'batches': len(batches), 'missing': missing, 'recon_diffs': sum(1 for e in log if e['action']=='reconciliation_difference'), 'log_other': [e for e in log if e['action']!='reconciliation_difference'], 'max_batch_bytes': max(len(b.encode()) for b in batches)}, ensure_ascii=False))
