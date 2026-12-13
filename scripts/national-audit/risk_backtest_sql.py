import json,os,hashlib,glob
R='/workspace/risk-data'; REPO='/workspace/AIVAULT-risk/data/national-audit/risk-backtest'
os.makedirs(f'{R}/sql',exist_ok=True)
for f in glob.glob(f'{R}/sql/*.sql'): os.remove(f)
def lit(s): return 'null' if s is None else "'"+str(s).replace("'","''")+"'"
rows=[]  # (dataset, fy, agency, tax_type, url, sha, meta)
src=json.load(open(f'{REPO}/sources.json'))
for e in src['price_sources']:
  rows.append(('RISK-SOURCE-MANIFEST',int(e['month'][:4]),e['market'],'月底全市場行情原始檔',e['url'],e['sha256'],dict(e)))
for e in src['list_sources']:
  rows.append(('RISK-SOURCE-MANIFEST',None,'lists','處置／終止上市清單原始檔',None,e['sha256'],dict(e)))
px=json.load(open(f'{R}/prices.json'))
for c,v in px.items():
  rows.append(('RISK-PRICE-MONTHEND',None,f"{v['name']}（{c}）",'月底收盤價與成交股數','https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX' if v['market']=='上市' else 'https://www.tpex.org.tw/www/zh-tw/afterTrading/dailyQuotes',None,{'code':c,'name':v['name'],'market':v['market'],'m':v['m'],'note':'每月原始檔 URL／SHA-256 見 RISK-SOURCE-MANIFEST；[收盤價, 成交股數]'}))
ev=json.load(open(f'{R}/events.json'))
for c,d in ev['disp'].items():
  if len(c)==4 or c.startswith('00'): rows.append(('RISK-DISPOSAL-DELIST-EVENTS',None,c,'處置公告日期','https://www.twse.com.tw/rwd/zh/announcement/punish | https://www.tpex.org.tw/www/zh-tw/bulletin/disposal',None,{'code':c,'kind':'disposal','dates':sorted(d)}))
for c,d in ev['delist'].items(): rows.append(('RISK-DISPOSAL-DELIST-EVENTS',None,c,'終止上市','https://www.twse.com.tw/rwd/zh/company/suspendListing',None,{'code':c,'kind':'delist','date':d}))
ar=json.load(open(f'{R}/ar.json'))
for k,a in ar.items():
  x=a['ar']; rows.append(('RISK-AUDIT-OPINION-XBRL',a['y'],a['code'],'會計師查核報告類型（年報 XBRL tifrs-ar）',None,a['zip_sha256'],{'code':a['code'],'y':a['y'],'report':a['report'],'file':a['file'],'zip':a['zip'],'unqualified':x.get('UnqualifiedOpinionAbstract'),'opinion_flags':{kk:vv for kk,vv in x.items() if vv=='Y'},'going_concern_uncertainty':bool(x.get('gc')),'vals_thousand_twd':a['vals'],'accountant':x.get('AccountantName')}))
cur=json.load(open(f'{REPO}/scores-current.json'))
for r in cur['rows']: rows.append(('RISK-SCORES-CURRENT',2026,f"{r['name']}（{r['code']}）",'風險評估分數（'+cur['params']['version']+'）',None,None,dict(r,label=cur['label'],model=cur['params']['version'],as_of_month=cur['as_of_month'])))
for r in json.load(open(f'{R}/bt-rows.json')): rows.append(('RISK-BACKTEST-SCORES',r['cutoff_roc']+1911,f"{r['name']}（{r['code']}）",'時點回測分數與後 12 月結果',None,None,r))
bt=json.load(open(f'{REPO}/backtest.json'))
bts=dict(bt); bts['case_studies']=[{k:v for k,v in c.items() if k!='monthly_close'} for c in bt['case_studies']]
rows.append(('RISK-BACKTEST-RESULTS',2026,'天衡','回測指標與校正前後',None,hashlib.sha256(open(f'{REPO}/backtest.json','rb').read()).hexdigest(),bts))
p=json.load(open(f'{REPO}/params.json'))
for k in ('v1','v2'): rows.append(('RISK-MODEL-PARAMS',2026,'天衡',p[k]['version'],None,hashlib.sha256(open(f'{REPO}/params.json','rb').read()).hexdigest(),p[k]))
counts={}
for r in rows: counts[r[0]]=counts.get(r[0],0)+1
chunks=[]; cur_s=[]; size=0
H="insert into public.tax_audit_datasets (fiscal_year, agency, tax_type, source_name, source_url, source_hash, data_quality, metadata) values\n"
for ds,fy,ag,tt,url,sha,meta in rows:
  meta=dict(meta); meta['dataset_id']=ds; meta.setdefault('label','風險評估非投資建議、非違法判定')
  v="(%s,%s,%s,%s,%s,%s,'validated',%s::jsonb)"%('null' if fy is None else int(fy),lit(ag),lit(tt),lit('天衡風險評估：'+ds),lit(url),lit(sha),lit(json.dumps(meta,ensure_ascii=False,separators=(',',':'))))
  cur_s.append(v); size+=len(v.encode())
  if size>1_400_000: chunks.append(H+',\n'.join(cur_s)+';'); cur_s=[]; size=0
if cur_s: chunks.append(H+',\n'.join(cur_s)+';')
for i,c in enumerate(chunks): open(f'{R}/sql/{i:03d}.sql','w').write(c)
json.dump(counts,open(f'{R}/sql/expected.json','w'))
print(counts,len(chunks),sum(len(c) for c in chunks))
