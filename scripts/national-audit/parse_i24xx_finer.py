#!/usr/bin/env python3
"""財政部 i2403（按機關別及稅目別）／i2404（按地區別及稅目別）整體實徵淨額，110/01–115/11，逐月×稅目×機關(地區) 逐格解析。
輸出 parsed JSON（含「－」格的完整清單）與匯入 SQL（只含有數值的格；「－」格只計數，不補 0，可由原始檔重建）。
無法解析即失敗。用法: parse_i24xx_finer.py <i2403|i2404> <base_dir>"""
import csv, io, json, hashlib, re, sys, os, datetime
fid, BASE = sys.argv[1], sys.argv[2]
DASH = len(sys.argv) > 3 and sys.argv[3] == '--dash'  # 只輸出官方「－」無數值格（collected_amount = NULL，絕不寫 0）
CFG = {
 'i2403': dict(dataset='MOF-I2403-AGENCY-ITEM-MONTHLY-110-115', name='財政部統計資料庫 i2403《整體實徵淨額－按機關別及稅目別分》', dim='機關別', nf=43),
 'i2404': dict(dataset='MOF-I2404-REGION-ITEM-MONTHLY-110-115', name='財政部統計資料庫 i2404《整體實徵淨額－按地區別及稅目別分》', dim='地區別', nf=30)}[fid]
RAW = os.path.join(BASE, 'raw', f'{fid}_11001_11511.csv')
URL = f"https://web02.mof.gov.tw/njswww/webMain.aspx?sys=220&ym=11001&ymt=11511&kind=21&type=3&funid={fid}&cycle=1&outmode=12&compmode=00&outkind=3&fldlst={'1'*CFG['nf']}&codlst0={'1'*46}&utf=1"
IMPORTED_BY = '9c0083b1-6783-45c2-a2af-d598d97165c1'
raw = open(RAW, 'rb').read(); sha = hashlib.sha256(raw).hexdigest()
lines = raw.decode('utf-8-sig').splitlines()
rows = list(csv.reader(lines))
header = rows[0]; cols = header[1:]
assert header[0] == CFG['dim'] and len(cols) == CFG['nf'], (header[0], len(cols))
def uid(*p):
    h = hashlib.sha256('|'.join(map(str, p)).encode()).hexdigest(); return f'{h[:8]}-{h[8:12]}-5{h[13:16]}-a{h[17:20]}-{h[20:32]}'
recs, blank, months, items = [], 0, set(), []
for ln, r in enumerate(rows, start=1):
    if ln == 1: continue
    if not r or not ''.join(r).strip(): blank += 1; continue
    m = re.fullmatch(r'(\d{3})年\s*(\d{1,2})月/\s*(.+)', r[0].strip())
    if not m: raise SystemExit(f'第{ln}列標籤無法解析: {r[0]!r}')
    if len(r) != len(header): raise SystemExit(f'第{ln}列欄數不符')
    roc, mon, item = int(m.group(1)), int(m.group(2)), m.group(3).strip(); ad = roc + 1911
    months.add((roc, mon)); 
    if (roc, mon) == (110, 1): items.append(item)
    end = (datetime.date(ad + (mon == 12), mon % 12 + 1, 1) - datetime.timedelta(days=1)).isoformat()
    for ci, col in enumerate(cols, start=2):
        s = r[ci-1].strip()
        if s in ('－', '-', ''): v = None
        elif re.fullmatch(r'-?\d+', s): v = int(s)
        else: raise SystemExit(f'第{ln}列第{ci}欄無法解析 {s!r}')
        recs.append(dict(id=uid(CFG['dataset'], roc, mon, item, col), roc=roc, ad=ad, mon=mon, item=item, col=col, v=v, orig=s, ln=ln, ci=ci, start=f'{ad}-{mon:02d}-01', end=end))
assert len(set(x['id'] for x in recs)) == len(recs)
numeric = [x for x in recs if x['v'] is not None]
os.makedirs(os.path.join(BASE, 'parsed'), exist_ok=True); os.makedirs(os.path.join(BASE, 'sql'), exist_ok=True)
summary = dict(dataset_id=CFG['dataset'], source_name=CFG['name'], url=URL, raw_file=f'raw/{fid}_11001_11511.csv', sha256=sha, bytes=len(raw), months=len(months), items=len(items), columns=len(cols), column_names=cols, item_names=items, cells=len(recs), numeric_cells=len(numeric), dash_cells=len(recs)-len(numeric), blank_lines=blank)
json.dump(dict(summary, rows=[[x['roc'], x['mon'], x['item'], x['col'], x['v'], x['ln'], x['ci']] for x in recs]), open(os.path.join(BASE, 'parsed', CFG['dataset'] + '.json'), 'w', encoding='utf-8'), ensure_ascii=False)
def q(s): return 'NULL' if s is None else "'" + str(s).replace("'", "''") + "'"
batches, cur, size = [], [], 0
dashrecs = [x for x in recs if x['v'] is None]
for x in (dashrecs if DASH else numeric):
    if DASH:
        meta = {'dataset_id': CFG['dataset'], 'table': fid, 'dimension': CFG['dim'], 'roc_year': x['roc'], 'month': x['mon'], 'tax_item': x['item'], 'column': x['col'], 'value_status': 'NO_VALUE_OFFICIAL_DASH', 'original_value': '－', 'amount_thousand': None, 'original_unit': '千元', 'source_file': f'{fid}_11001_11511.csv', 'source_sha256': sha, 'traceable_location': f"{fid}_11001_11511.csv 第{x['ln']}列第{x['ci']}欄（{x['item']} × {x['col']}）", 'conversion': '官方原表為「－」（無數值），保留 NULL，不補 0'}
    else:
        meta = {'dataset_id': CFG['dataset'], 'table': fid, 'dimension': CFG['dim'], 'roc_year': x['roc'], 'month': x['mon'], 'tax_item': x['item'], 'column': x['col'], 'original_value': x['orig'], 'amount_thousand': x['v'], 'original_unit': '千元', 'normalized_amount_twd': x['v'] * 1000, 'normalized_unit': '新臺幣元', 'collected_amount_unit': '千元（原始單位）', 'statistical_basis': '會計年度別，按月', 'source_file': f'{fid}_11001_11511.csv', 'source_sha256': sha, 'quality_status': 'OK', 'traceable_location': f"{fid}_11001_11511.csv 第{x['ln']}列第{x['ci']}欄（{x['item']} × {x['col']}）", 'conversion': f"原始 {x['orig']} 千元 × 1000 = {x['v']*1000} 元", 'retrieved_at': '2026-12-13T00:19+08:00'}
    row = '(' + ','.join([q(x['id']), str(x['ad']), q(x['col']), q(x['item']), 'NULL', 'NULL' if x['v'] is None else str(x['v']), q(x['start']), q(x['end']), q(CFG['name']), q(URL), q(sha), q('validated'), q(json.dumps(meta, ensure_ascii=False, separators=(',', ':'))) + '::jsonb', q(IMPORTED_BY)]) + ')'
    if size + len(row.encode()) > 1_500_000: batches.append(cur); cur, size = [], 0
    cur.append(row); size += len(row.encode()) + 2
if cur: batches.append(cur)
for n, b in enumerate(batches):
    open(os.path.join(BASE, 'sql', f'{fid}_{"dash_" if DASH else ""}{n:03d}.sql'), 'w', encoding='utf-8').write('insert into public.tax_audit_datasets (id, fiscal_year, agency, tax_type, region_code, collected_amount, period_start, period_end, source_name, source_url, source_hash, data_quality, metadata, imported_by) values\n' + ',\n'.join(b) + '\non conflict (id) do nothing returning id;\n')
print(json.dumps(dict(summary, column_names=None, item_names=None, batches=len(batches), expected_total=len(months)*len(items)*len(cols)), ensure_ascii=False))
