# 產生 public.tax_audit_datasets 的冪等 upsert SQL（每列 = 一家公司一季；旗標與佐證另列）。ID 為 uuid5 決定性。
import json, uuid, sys, os
D = sys.argv[1] if len(sys.argv) > 1 else '/workspace/aivault-company-data'
R = 'data/national-audit/company-tax-110-115'
UID = '9c0083b1-6783-45c2-a2af-d598d97165c1'
NS = uuid.UUID('6f1c2c55-7d1a-4b44-9a43-aivault00001'.replace('aivault00001', '0000000a1001'))
rows = json.load(open(D + '/rows.json')); log = json.load(open(D + '/build-log.json'))
sha = {f['zip']: f['sha256'] for f in log['files']}
END = {1: '03-31', 2: '06-30', 3: '09-30', 4: '12-31'}
def lit(s): return "'" + str(s).replace("'", "''") + "'"
def zipurl(y, q): return f'https://mopsov.twse.com.tw/server-java/FileDownLoad?step=9&fileName=tifrs-{y}Q{q}.zip&filePath=/home/html/nas/ifrs/{y}/'
vals = []
for r in rows:
  i = uuid.uuid5(NS, f"MOPS-COMPANY-TAX|{r['code']}|{r['y']}|{r['q']}")
  acc = {k: r.get(k) for k in ('rev_ytd', 'rev_q', 'pbt_ytd', 'pbt_q', 'tax_ytd', 'tax_q', 'net_ytd', 'net_q', 'taxpaid_ytd')}
  md = {'dataset_id': 'MOPS-COMPANY-TAX-QUARTERLY-110-115', 'code': r['code'], 'name': r['name'], 'market': r['market'], 'industry': r['industry'], 'roc_year': r['y'] - 1911, 'quarter': r['q'], 'report': r['report'], 'source_file': r['zip'] + '!' + r['file'], 'original_unit': '千元', 'accounts': acc, 'elements': r['el'], 'note': 'ytd=當年累計；_q=XBRL 單季 context；taxpaid_ytd 為現金流量表「支付（−）／退還（+）之所得稅」累計', 'label': '公開財報資料；異常僅為待查核線索／非違法判定'}
  vals.append(f"({lit(i)},{r['y']},{lit(r['name'] + '（' + r['code'] + '）')},{lit('上市櫃公司財報所得稅科目')},{lit(str(r['y']) + '-' + ('01-01'))},{lit(str(r['y']) + '-' + END[r['q']])},{lit('公開資訊觀測站 XBRL 財報全檔 ' + r['zip'])},{lit(zipurl(r['y'], r['q']))},{lit(sha[r['zip']])},'validated',{lit(json.dumps(md, ensure_ascii=False))}::jsonb,{lit(UID)})")
fl = json.load(open(R + '/flags-top.json'))
fvals = []
for rank, f in enumerate(fl['top'], 1):
  i = uuid.uuid5(NS, 'MOPS-COMPANY-TAX-FLAG|' + f['id'])
  md = {'dataset_id': 'MOPS-COMPANY-TAX-FLAGS-TOP100', 'rank': rank, **f}
  fvals.append(f"({lit(i)},{f['y']},{lit(f['name'] + '（' + f['code'] + '）')},{lit('公司層級稅務異常旗標＋附註佐證')},{lit(str(f['y']) + '-01-01')},{lit(str(f['y']) + '-' + END[f['q']])},{lit('天衡公司層級稅務異常引擎（規則 ' + f['rule'] + '）＋財報所得稅附註原文')},{lit(f['source']['url'])},{lit(sha[f['source']['zip']])},'validated',{lit(json.dumps(md, ensure_ascii=False))}::jsonb,{lit(UID)})")
q = json.load(open(R + '/retry-queue.json'))
for it in q:
  i = uuid.uuid5(NS, 'MOPS-COMPANY-TAX-RETRY|' + it['id'])
  md = {'dataset_id': 'MOPS-COMPANY-TAX-RETRY-QUEUE', **it, 'label': '待查核線索／非違法判定；佇列＝已試路線與下一步'}
  fvals.append(f"({lit(i)},{it['y']},{lit(it['name'] + '（' + it['code'] + '）')},{lit('公司層級稅務異常重試佇列')},{lit(str(it['y']) + '-01-01')},{lit(str(it['y']) + '-' + END[it['q']])},{lit('天衡重試佇列（已試路線）')},{lit('https://doc.twse.com.tw/server-java/t57sb01')},{lit(sha[next(iter(sha))])},'validated',{lit(json.dumps(md, ensure_ascii=False))}::jsonb,{lit(UID)})")
HEAD = 'insert into public.tax_audit_datasets (id,fiscal_year,agency,tax_type,period_start,period_end,source_name,source_url,source_hash,data_quality,metadata,imported_by) values '
TAIL_N = ' on conflict (id) do nothing;'
TAIL_U = ' on conflict (id) do update set metadata=excluded.metadata, source_hash=excluded.source_hash, source_url=excluded.source_url where public.tax_audit_datasets.metadata is distinct from excluded.metadata;'
os.makedirs(D + '/sql', exist_ok=True)
for f in os.listdir(D + '/sql'): os.remove(D + '/sql/' + f)
n = 0; buf = []; size = 0
def flush(tail):
  global n, buf, size
  if buf: n += 1; open(f'{D}/sql/{n:03d}.sql', 'w').write(HEAD + ','.join(buf) + tail); buf = []; size = 0
for v in vals:
  buf.append(v); size += len(v.encode())
  if size > 1_500_000: flush(TAIL_N)
flush(TAIL_N)
for v in fvals: buf.append(v)
flush(TAIL_U)
print(n, 'files', len(vals), 'rows', len(fvals), 'flags')
