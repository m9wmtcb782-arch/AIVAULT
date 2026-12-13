import re,sys,json,zipfile,hashlib,os
out={}
for Y in range(2020,2026):
  zp=f'/workspace/aivault-company-data/raw/tifrs-{Y}Q4.zip'
  if not os.path.exists(zp): continue
  sha=hashlib.sha256(open(zp,'rb').read()).hexdigest()
  z=zipfile.ZipFile(zp)
  for info in z.infolist():
    fm=re.match(r'tifrs-fr\d-m\d-([a-z]+)-([a-z]+)-([0-9A-Z]+)-\d{4}Q\d\.html',info.filename)
    if not fm: continue
    rep,code=fm[2],fm[3]
    k=f'{code}|{Y}'
    if k in out and out[k]['report']=='cr': continue
    if rep not in ('cr','ir'): continue
    doc=z.read(info).decode('utf-8','replace')
    ar={}
    for m in re.finditer(r'<ix:nonNumeric\b[^>]*name="tifrs-ar:([A-Za-z0-9]+)"[^>]*>(.*?)</ix:nonNumeric>',doc,re.S):
      if m.group(1) in ('AccountantsReportBody',): 
        body=re.sub(r'\s+','',re.sub(r'<[^>]+>','',m.group(2)))
        ar['gc']= ('繼續經營' in body and ('重大不確定性' in body.split('管理階層與治理單位')[0]))
        ar['body_head']=body[:160]
        continue
      v=re.sub(r'\s+',' ',re.sub(r'<[^>]+>','',m.group(2))).strip()
      if len(v)<300: ar[m.group(1)]=v
    vals={}
    for nm,key,ctx in [('ifrs-full:Liabilities','liab',f'AsOf{Y}1231'),('ifrs-full:Assets','assets',f'AsOf{Y}1231'),('ifrs-full:Equity','equity',f'AsOf{Y}1231'),('ifrs-full:CashFlowsFromUsedInOperatingActivities','ocf',f'From{Y}0101To{Y}1231')]:
      m=re.search(r'<ix:nonFraction\b[^>]*name="'+nm+r'"[^>]*contextRef="'+ctx+r'"[^>]*>([^<]*)<',doc) or re.search(r'<ix:nonFraction\b[^>]*contextRef="'+ctx+r'"[^>]*name="'+nm+r'"[^>]*>([^<]*)<',doc)
      if m:
        tag=m.group(0); s=m.group(1).strip().replace(',','')
        if re.match(r'^[0-9.]+$',s):
          sc=re.search(r'scale="(-?\d+)"',tag); v=float(s)*10**(int(sc.group(1) if sc else 0)-3)
          if 'sign="-"' in tag: v=-v
          vals[key]=round(v)
    out[k]=dict(code=code,y=Y,report=rep,file=info.filename,zip=os.path.basename(zip_:=zp),zip_sha256=sha,ar=ar,vals=vals)
  print(Y,len(out),flush=True)
json.dump(out,open('/workspace/risk-data/ar.json','w'),ensure_ascii=False)
print('done')
