#!/usr/bin/env python3
"""天衡 公司風險評估 v1/v2 + 時點回測（無前視）。只用公開資料；輸出 JSON 供 repo 與後端。"""
import json,glob,re,math,os,hashlib,statistics as st,datetime
R='/workspace/risk-data'; REPO='/workspace/AIVAULT-risk'
num=lambda s: (lambda t: float(t) if re.fullmatch(r'-?[0-9.]+',t) else None)(str(s).replace(',','').strip())
# ---------- prices (month-end) ----------
px={}; names={}; mkt={}; taiex={}; srcm=[]
for m in ('twse','tpex'):
  for l in open(f'{R}/raw/{m}-month-manifest.jsonl'):
    e=json.loads(l); srcm.append(dict(e,market=m)); j=json.load(open(f"{R}/raw/{m}/{e['date'].replace('-','')}.json")); ym=e['month']
    if m=='twse':
      for t in j['tables']:
        tt=t.get('title') or ''
        if '價格指數' in tt and '臺灣證券交易所' in tt:
          for row in t['data']:
            if row[0]=='發行量加權股價指數': taiex[ym]=num(row[1])
        if '每日收盤行情' in tt:
          f=t['fields']; ic,iv,inm,icode=f.index('收盤價'),f.index('成交股數'),f.index('證券名稱'),f.index('證券代號')
          for row in t['data']:
            c=row[icode].strip(); p=num(row[ic])
            if p: px.setdefault(c,{})[ym]=(p,num(row[iv]) or 0); names[c]=row[inm].strip(); mkt[c]='上市'
    else:
      t=j['tables'][0]; f=t['fields']; ic,iv=f.index('收盤'),f.index('成交股數')
      for row in t['data']:
        c=row[0].strip(); p=num(row[ic])
        if p: px.setdefault(c,{})[ym]=(p,num(row[iv]) or 0); names[c]=row[1].strip(); mkt[c]='上櫃'
months=sorted({e['month'] for e in srcm})
keep=lambda c: re.fullmatch(r'\d{4}',c) or c in ('0050','0056','006208')
px={c:v for c,v in px.items() if keep(c)}
# ---------- disposal / delist ----------
disp={}  # code -> list of announce dates
for f in sorted(glob.glob(f'{R}/raw/lists/*.json')):
  b=open(f,'rb').read()
  if not b: continue
  j=json.loads(b)
  if 'punish' in f: fields,data=j['fields'],j['data']
  elif 'disposal' in f: fields,data=j['tables'][0]['fields'],j['tables'][0]['data']
  else: continue
  idd,ic=fields.index('公布日期'),fields.index('證券代號')
  for row in data:
    y,mo,d=[int(x) for x in re.findall(r'\d+',row[idd])[:3]]; disp.setdefault(row[ic].strip(),[]).append(f'{y+1911}-{mo:02d}-{d:02d}')
delist={}
for row in json.load(open(f'{R}/raw/lists/twse-delist.json'))['data']:
  y,mo,d=[int(x) for x in row[0].split('/')]; delist[row[2]]=f'{y+1911}-{mo:02d}-{d:02d}'
# ---------- financials ----------
fin=json.load(open(f'{REPO}/data/national-audit/company-tax-110-115/company-financials.json'))
rows=[dict(zip(fin['cols'],a)) for a in fin['rows']]
byc={}
for r in rows: byc.setdefault(r['code'],{})[(r['y'],r['q'])]=r
ar=json.load(open(f'{R}/ar.json'))
def opinion(code,Y):
  a=ar.get(f'{code}|{Y}')
  if not a: return None
  x=a['ar']; Y_=[k for k,v in x.items() if v=='Y']
  mod=any(('Qualified' in k and 'Unqualified' not in k) or 'Adverse' in k or 'Disclaim' in k for k in Y_)
  gc=any('GoingConcern' in k for k in Y_)
  kinds=[k for k in Y_ if 'Opinion' in k or 'GoingConcern' in k]
  return dict(modified=mod, kinds=kinds, gc=gc, file=a['file'], zip=a['zip'], zip_sha256=a['zip_sha256'], vals=a['vals'])
flags_all=json.load(open(f'{REPO}/data/national-audit/company-tax-110-115/flags-all.json'))
FL=[{'code':a[0],'y':a[1],'q':a[2],'rule':a[3],'id':f'{a[0]}-{a[1]}Q{a[2]}-{a[3]}'} for a in flags_all]
# ---------- features at cutoff Y-12-31 (point in time) ----------
def published_quarters(Y):  # 截至 Y/12/31 已公告：Y 年 Q1–Q3、Y-1 年 Q4（年報 3/31 前）
  return {(Y,1),(Y,2),(Y,3),(Y-1,4),(Y-1,3),(Y-1,2),(Y-1,1)}
def mlist(Y):  # 12 month-ends ending Y-12
  return [f'{Y-1 if mm>12 else Y}-{(mm-1)%12+1:02d}' for mm in range(1,13)]
def price_feats(c,Y):
  p=px.get(c,{}); ms=[f'{Y-1}-12']+[f'{Y}-{i:02d}' for i in range(1,13)]
  cl=[p[m][0] for m in ms if m in p]
  if len(cl)<10: return None
  rets=[math.log(cl[i]/cl[i-1]) for i in range(1,len(cl))]
  peak=cl[0]; dd=0
  for v in cl: peak=max(peak,v); dd=min(dd,v/peak-1)
  vols=[p[m][1] for m in ms if m in p]; medv=st.median(vols[:-3]) if len(vols)>4 else 0
  spike=(max(vols[-3:])/medv) if medv>0 else None
  tx=[taiex.get(m) for m in (ms[0],ms[-1])]
  rel=(cl[-1]/cl[0])-(tx[1]/tx[0]) if all(tx) else None
  return dict(vol=st.pstdev(rets)*math.sqrt(12), dd=dd, spike=spike, rel=rel, close=cl[-1], ym=ms[-1])
def fin_feats(c,Y):
  q=byc.get(c,{}); pub=published_quarters(Y)
  r3=q.get((Y,3)); a4=q.get((Y-1,4))
  f={}
  f['loss_ytd']= bool(r3 and r3['pbt_ytd'] is not None and r3['pbt_ytd']<0)
  f['loss_prev_year']= bool(a4 and a4['net_ytd'] is not None and a4['net_ytd']<0)
  f['tax_refund']= bool(r3 and r3['taxpaid_ytd'] is not None and r3['taxpaid_ytd']>=50000)
  fl=[x for x in FL if x['code']==c and (x['y'],x['q']) in pub and x['rule']!='ETR_NEG_BASE']
  f['tax_flags']=len(fl); f['tax_flag_ids']=[x['id'] for x in fl][:6]
  o=opinion(c,Y-1)
  if o:
    v=o['vals']; f['modified_opinion']=o['modified']; f['opinion_kinds']=o['kinds']; f['going_concern']=o['gc']
    f['liab_ratio']=(v['liab']/v['assets']) if v.get('liab') is not None and v.get('assets') else None
    f['neg_equity']= v.get('equity') is not None and v['equity']<0
    f['ocf_neg']= v.get('ocf') is not None and v['ocf']<0
    f['audit_src']={'file':o['file'],'zip':o['zip'],'sha256':o['zip_sha256']}
  f['has_fin']= bool(q)
  return f
def disp_count(c,a,b): return sum(1 for d in disp.get(c,[]) if a<d<=b)
FACTORS=['modified_opinion','going_concern','neg_equity','loss_ytd','loss_prev_year','high_leverage','ocf_neg','tax_flags','high_vol','deep_drawdown','underperform','volume_spike','prior_disposal']
LABELS={'modified_opinion':'會計師非無保留意見（前一年報）','going_concern':'查核報告提及繼續經營重大不確定性','neg_equity':'權益為負','loss_ytd':'當年前三季稅前虧損','loss_prev_year':'前一年度淨損','high_leverage':'負債比 ≥ 70%','ocf_neg':'營業現金流為負（前一年度）','tax_flags':'稅務／財報異常旗標（已公告季別）','high_vol':'股價年化波動 ≥ 60%','deep_drawdown':'近 12 月最大回落 ≥ 40%','underperform':'近 12 月落後加權指數 ≥ 30 個百分點','volume_spike':'近 3 月月底成交量 ≥ 前期中位數 5 倍','prior_disposal':'近 12 月曾被列處置股'}
def binarize(f,p,dc):
  x={}
  x['modified_opinion']=1 if f.get('modified_opinion') else 0
  x['going_concern']=1 if f.get('going_concern') else 0
  x['neg_equity']=1 if f.get('neg_equity') else 0
  x['loss_ytd']=1 if f.get('loss_ytd') else 0
  x['loss_prev_year']=1 if f.get('loss_prev_year') else 0
  x['high_leverage']=1 if (f.get('liab_ratio') or 0)>=0.7 else 0
  x['ocf_neg']=1 if f.get('ocf_neg') else 0
  x['tax_flags']=min(f.get('tax_flags',0),3)/3
  x['high_vol']=1 if p and p['vol']>=0.6 else 0
  x['deep_drawdown']=1 if p and p['dd']<=-0.4 else 0
  x['underperform']=1 if p and p['rel'] is not None and p['rel']<=-0.3 else 0
  x['volume_spike']=1 if p and p['spike'] and p['spike']>=5 else 0
  x['prior_disposal']=1 if dc>0 else 0
  return x
V1={'version':'risk-v1-prior-2026-12-13','weights':{'modified_opinion':20,'going_concern':20,'neg_equity':15,'loss_ytd':10,'loss_prev_year':10,'high_leverage':8,'ocf_neg':6,'tax_flags':9,'high_vol':10,'deep_drawdown':10,'underperform':6,'volume_spike':6,'prior_disposal':10},'high':40,'mid':20,'note':'先驗權重（回測前設定，未看結果）'}
def score(x,P):
  contrib={k:round(P['weights'][k]*x[k],2) for k in FACTORS if x[k]}
  s=min(100,round(sum(contrib.values()),1)); b='高' if s>=P['high'] else '中' if s>=P['mid'] else '低'
  return s,b,contrib
# ---------- outcomes in (Y-12-31, Y+1-12-31] ----------
def outcome(c,Y):
  p=px.get(c,{}); base=p.get(f'{Y}-12')
  o={}
  fut=[p[f'{Y+1}-{i:02d}'][0] for i in range(1,13) if f'{Y+1}-{i:02d}' in p]
  o['drawdown50']= bool(base and fut and min(fut)/base[0]-1<=-0.5)
  o['disposal']= disp_count(c,f'{Y}-12-31',f'{Y+1}-12-31')>0
  d=delist.get(c); o['delisted']= bool(d and f'{Y}-12-31'<d<=f'{Y+1}-12-31')
  last=[m for m in months if m in p]; o['vanished']= bool(base and last and last[-1]<=f'{Y+1}-09' and not o['delisted'])
  op=opinion(c,Y); o['modified_opinion_next']= bool(op and (op['modified'] or op['gc']))
  o['any']=any(o.values())
  return o
def auc(sc,y):
  pos=[s for s,t in zip(sc,y) if t]; neg=[s for s,t in zip(sc,y) if not t]
  if not pos or not neg: return None
  # rank-based
  allv=sorted([(s,1) for s in pos]+[(s,0) for s in neg]); ranks={}; i=0
  while i<len(allv):
    j=i
    while j<len(allv) and allv[j][0]==allv[i][0]: j+=1
    for k in range(i,j): ranks.setdefault(allv[k][0],(i+j+1)/2)
    i=j
  rp=sum(ranks[s] for s in pos); return round((rp-len(pos)*(len(pos)+1)/2)/(len(pos)*len(neg)),4)
CUTS=[2021,2022,2023,2024]
universe=lambda: sorted(c for c in px if re.fullmatch(r'\d{4}',c))
data={}
for Y in CUTS+[2025]:
  rs=[]
  for c in universe():
    p=price_feats(c,Y)
    if not p: continue
    f=fin_feats(c,Y); dc=disp_count(c,f'{Y-1}-12-31',f'{Y}-12-31'); x=binarize(f,p,dc)
    rs.append(dict(code=c,name=names.get(c),market=mkt.get(c),Y=Y,x=x,f={k:v for k,v in f.items()},p=p,dc=dc,o=outcome(c,Y) if Y<=2024 else None))
  data[Y]=rs
def evaluate(P,Ys,key='any'):
  sc=[];y=[];rows=[]
  for Y in Ys:
    for r in data[Y]:
      s,b,_=score(r['x'],P); sc.append(s); y.append(r['o'][key]); rows.append((r,s,b))
  n=len(y); pos=sum(y)
  res={'n':n,'positives':pos,'base_rate':round(pos/n,4) if n else None,'auc':auc(sc,y)}
  for bk in ('高','中','低'):
    sel=[t for (_,s,b),t in zip(rows,y) if b==bk]; res['bucket_'+bk]={'n':len(sel),'hit':sum(sel),'hit_rate':round(sum(sel)/len(sel),4) if sel else None}
  tp=res['bucket_高']['hit']; res['precision_high']=round(tp/res['bucket_高']['n'],4) if res['bucket_高']['n'] else None; res['recall_high']=round(tp/pos,4) if pos else None
  # calibration by score decile band
  bands=[(0,10),(10,20),(20,30),(30,40),(40,60),(60,101)]; cal=[]
  for a,b2 in bands:
    sel=[t for (_,s,_),t in zip(rows,y) if a<=s<b2]; cal.append({'band':f'{a}-{min(b2,100)}','n':len(sel),'event_rate':round(sum(sel)/len(sel),4) if sel else None})
  res['calibration']=cal
  fp=sorted([(s,r) for (r,s,b),t in zip(rows,y) if b=='高' and not t],key=lambda z:-z[0])[:5]
  fn=sorted([(s,r) for (r,s,b),t in zip(rows,y) if b=='低' and t],key=lambda z:z[0])[:5]
  ex=lambda s,r: {'code':r['code'],'name':r['name'],'cutoff':f"{r['Y']-1911}年底",'score':s,'outcome':[k for k,v in r['o'].items() if v and k!='any']}
  res['false_positive_examples']=[ex(s,r) for s,r in fp]; res['false_negative_examples']=[ex(s,r) for s,r in fn]
  return res
# ---------- calibration: logistic on train (110,111), choose thresholds on val (112), test 113 ----------
def fit(Ys,l2=1.0,it=600,lr=0.5):
  X=[[r['x'][k] for k in FACTORS] for Y in Ys for r in data[Y]]; y=[1 if r['o']['any'] else 0 for Y in Ys for r in data[Y]]
  w=[0.0]*len(FACTORS); b=math.log((sum(y)+1)/(len(y)-sum(y)+1)); n=len(y)
  for _ in range(it):
    gw=[0.0]*len(w); gb=0
    for xi,yi in zip(X,y):
      z=b+sum(a*c for a,c in zip(w,xi)); pr=1/(1+math.exp(-z)); d=pr-yi; gb+=d
      for k,v in enumerate(xi):
        if v: gw[k]+=d*v
    w=[wk-lr*(g/n+l2*wk/n) for wk,g in zip(w,gw)]; b-=lr*gb/n
  return w,b
w,b=fit([2021,2022])
coef={k:round(v,4) for k,v in zip(FACTORS,w)}
pos_w={k:max(0.0,v) for k,v in coef.items()}  # 只保留增加風險的方向（單調、可解釋）
tot=sum(pos_w.values()) or 1
W2={k:round(100*v/tot*1.6,1) for k,v in pos_w.items()}  # 縮放：一般最多累加到 100 封頂
best=None
for hi in range(20,81,5):
  for mid in range(15,hi,5):
    P={'weights':W2,'high':hi,'mid':mid}; e=evaluate(P,[2023])
    if e['bucket_高']['n']<20: continue
    # 目標：高風險精確率 × 召回率（F1）最大
    pr,rc=e['precision_high'] or 0,e['recall_high'] or 0; f1=2*pr*rc/(pr+rc) if pr+rc else 0
    if not best or f1>best[0]: best=(f1,hi,mid)
V2={'version':'risk-v2-calibrated-2026-12-13','weights':W2,'high':best[1],'mid':best[2],'note':'權重：110、111 年底訓練（邏輯迴歸係數，負係數歸零）；門檻：112 年底驗證集 F1 最大；113 年底為保留測試年','logit_coef':coef,'logit_intercept':round(b,4),'train':[110,111],'validation':[112],'test':[113]}
report={'generated_at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'label':'風險評估非投資建議、非違法判定','outcome_definition':{'drawdown50':'截點後 12 個月內任一月底收盤較截點月底下跌 ≥ 50%（未還原除權息，見限制）','disposal':'截點後 12 個月內被證交所／櫃買中心公布為處置有價證券','delisted':'截點後 12 個月內終止上市（證交所終止上市公司名單）','vanished':'月底行情資料在截點後 9 個月內消失（上櫃終止上櫃之代理指標，未逐筆核對）','modified_opinion_next':'截點當年年報會計師非無保留意見或繼續經營重大不確定性（隔年 3 月公告）','any':'以上任一'},
 'cutoffs':[f'{Y-1911}年底' for Y in CUTS],'universe_size':{f'{Y-1911}':len(data[Y]) for Y in CUTS+[2025]},
 'v1':{'params':V1,'by_set':{'train_110_111':evaluate(V1,[2021,2022]),'validation_112':evaluate(V1,[2023]),'test_113':evaluate(V1,[2024]),'all':evaluate(V1,CUTS)}},
 'v2':{'params':V2,'by_set':{'train_110_111':evaluate(V2,[2021,2022]),'validation_112':evaluate(V2,[2023]),'test_113':evaluate(V2,[2024]),'all':evaluate(V2,CUTS)}},
 'per_outcome_auc_test_113':{k:{'v1':evaluate(V1,[2024],k)['auc'],'v2':evaluate(V2,[2024],k)['auc']} for k in ['drawdown50','disposal','delisted','vanished','modified_opinion_next']},
 'factor_hit_rates_all':{k:(lambda sel:{'n':len(sel),'event_rate':round(sum(sel)/len(sel),4) if sel else None})([r['o']['any'] for Y in CUTS for r in data[Y] if r['x'][k]>0]) for k in FACTORS},
 'limitations':['股價為月底收盤、未還原除權息與減資，回落與波動可能高估或低估','全額交割／變更交易方法、財報重編、遲延申報、證交所罰款未納入（尚未取得可批次下載之公開清單）—未實作','上櫃終止上櫃以資料消失代理，未逐筆核對','114Q3 財報缺漏沿用公司層級資料集之處理','公司層級財報資料集只含目前仍掛牌公司；已下市公司在回測中只有股價、處置、查核意見因子（財報因子為 0，偏向低估其風險）']}
# ---------- current scores (115 年底前最新：以 2025 年底截點 + 最新月底價格) ----------
def current_rows():
  Y=2026; out=[]
  for c in sorted(px):
    p=px[c]; ms=[m for m in months if m in p][-13:]
    if len(ms)<10: continue
    cl=[p[m][0] for m in ms]; rets=[math.log(cl[i]/cl[i-1]) for i in range(1,len(cl))]
    peak=cl[0]; dd=0
    for v in cl: peak=max(peak,v); dd=min(dd,v/peak-1)
    vols=[p[m][1] for m in ms]; medv=st.median(vols[:-3]); tx=[taiex.get(ms[0]),taiex.get(ms[-1])]
    pf=dict(vol=st.pstdev(rets)*math.sqrt(12),dd=dd,spike=(max(vols[-3:])/medv) if medv else None,rel=(cl[-1]/cl[0]-tx[1]/tx[0]) if all(tx) else None,close=cl[-1],ym=ms[-1])
    f=fin_feats(c,Y) if c in byc else {'has_fin':False}
    dc=disp_count(c,'2025-12-12','2026-12-12'); x=binarize(f,pf,dc)
    s,bk,ctb=score(x,V2)
    out.append({'code':c,'name':names.get(c),'market':mkt.get(c),'score':s,'bucket':bk,'contrib':ctb,'x':x,'price':{k:(round(v,4) if isinstance(v,float) else v) for k,v in pf.items()},'disposal_12m':dc,'has_fin':f.get('has_fin',False),'tax_flag_ids':f.get('tax_flag_ids',[]),'opinion_kinds':f.get('opinion_kinds'),'audit_src':f.get('audit_src'),'type':'ETF（無公司財報，只算股價與處置因子）' if c.startswith('00') else '股票'})
  return out
cur=current_rows()
# ---------- case studies ----------
cases=['2603','2408','0050']
probs=[c for c,d in sorted(delist.items(),key=lambda z:z[1]) if '2022-01-01'<=d<='2026-12-31' and c in px][:0]
# 問題公司：回測期間曾被列處置且之後終止上市／資料消失者
cand=[]
for Y in CUTS:
  for r in data[Y]:
    if r['o']['delisted'] or r['o']['modified_opinion_next']: cand.append((r['code'],Y))
seen=[]
for c,Y in cand:
  if c not in seen and c not in cases: seen.append(c)
cases+=seen[:3]
case_out=[]
for c in cases:
  tl=[]
  for Y in CUTS+[2025]:
    r=next((r for r in data[Y] if r['code']==c),None)
    if r is None and c.startswith('00'):
      p=price_feats(c,Y)
      if p: x=binarize({},p,disp_count(c,f'{Y-1}-12-31',f'{Y}-12-31')); r={'x':x,'o':outcome(c,Y) if Y<=2024 else None,'p':p}
    if r is None: continue
    s1,b1,c1=score(r['x'],V1); s2,b2,c2=score(r['x'],V2)
    tl.append({'cutoff':f'{Y-1911}年底','close':r['p']['close'],'v1':s1,'v2':s2,'bucket_v2':b2,'factors':[LABELS[k] for k in c2],'outcome_next12m':[k for k,v in (r['o'] or {}).items() if v and k!='any'] if r['o'] else '（尚未到期）'})
  series=[{'ym':m,'close':px.get(c,{}).get(m,(None,))[0]} for m in months if m in px.get(c,{})]
  case_out.append({'code':c,'name':names.get(c),'market':mkt.get(c),'delisted':delist.get(c),'timeline':tl,'monthly_close':series})
report['case_studies']=case_out
os.makedirs(f'{REPO}/data/national-audit/risk-backtest',exist_ok=True)
json.dump(report,open(f'{REPO}/data/national-audit/risk-backtest/backtest.json','w'),ensure_ascii=False,indent=0)
json.dump({'label':'風險評估非投資建議、非違法判定','params':V2,'factor_labels':LABELS,'as_of_month':months[-1],'rows':cur},open(f'{REPO}/data/national-audit/risk-backtest/scores-current.json','w'),ensure_ascii=False)
json.dump({'v1':V1,'v2':V2},open(f'{REPO}/data/national-audit/risk-backtest/params.json','w'),ensure_ascii=False,indent=1)
json.dump({'price_sources':srcm,'list_sources':[{'file':os.path.basename(f),'sha256':hashlib.sha256(open(f,'rb').read()).hexdigest()} for f in sorted(glob.glob(f'{R}/raw/lists/*.json')) if os.path.getsize(f)>0]},open(f'{REPO}/data/national-audit/risk-backtest/sources.json','w'),ensure_ascii=False)
json.dump({c:{'name':names.get(c),'market':mkt.get(c),'m':{m:v for m,v in px[c].items()}} for c in px},open(f'{R}/prices.json','w'),ensure_ascii=False)
json.dump({'disp':disp,'delist':delist},open(f'{R}/events.json','w'),ensure_ascii=False)

btrows=[]
for Y in CUTS:
  for r in data[Y]:
    s1,b1,_=score(r['x'],V1); s2,b2,_=score(r['x'],V2)
    btrows.append({'code':r['code'],'name':r['name'],'cutoff_roc':Y-1911,'x':r['x'],'v1':s1,'b1':b1,'v2':s2,'b2':b2,'outcome':r['o']})
json.dump(btrows,open(f'{R}/bt-rows.json','w'),ensure_ascii=False)
for k in ('v1','v2'):
  for s,e in report[k]['by_set'].items(): print(k,s,'n',e['n'],'pos',e['positives'],'auc',e['auc'],'P@高',e['precision_high'],'R@高',e['recall_high'],{b:e['bucket_'+b] for b in '高中低'})
print('V2',V2['weights'],V2['high'],V2['mid']); print('cases',[ (c['code'],c['name'],len(c['timeline'])) for c in case_out]); print('cur',len(cur),sum(1 for r in cur if r['bucket']=='高'))
print('per-outcome',report['per_outcome_auc_test_113'])
